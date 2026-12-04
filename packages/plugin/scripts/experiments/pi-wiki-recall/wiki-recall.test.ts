import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as logger from "../../../src/shared/logger";
import {
    callPlanner,
    callPlannerWithRepair,
    createPathBudget,
    developmentProjectionDigest,
    executeGroup,
    FULL_ONTOLOGY_FILES,
    loadCorpus,
    loadFullOntology,
    loadPlannerSchema,
    main,
    mergeGroups,
    parseArgs,
    parseContext,
    parsePlan,
    parsePlannerPlan,
    PLANNER_CHAT_URL,
    PLANNER_MODEL,
    PLANNER_REPAIR_PATH,
    PLANNER_SCHEMA_PATH,
    PLANNER_URL,
    plannerRequest,
    resolvePlan,
    resolveScope,
    run,
    scoreShards,
    validatePlan,
    validatePlannerQuestions,
    verifyFff,
    type Finder,
    type Found,
    type FuzzyGroup,
    type FuzzyLineMatch,
    type GrepCursor,
    type LineMatch,
    type LiteralGroup,
    type PathGroup,
    type Paths,
    type PlannerCall,
    type PlannerRequest,
    type RunDeps,
    type RuntimeContext,
    type Shard,
    type StrataPlanner,
} from "./wiki-recall.ts";
import {
    extractQuestion,
    type CorpusFile,
    type Gold,
    type Question,
    type Segment,
} from "./single-layer-recall.ts";

const originalKey = process.env.STRATA_API_KEY;
const temporary: string[] = [];
afterEach(() => {
    for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
    if (originalKey === undefined) delete process.env.STRATA_API_KEY;
    else process.env.STRATA_API_KEY = originalKey;
});

function temp(): string {
    const path = mkdtempSync(join(tmpdir(), "wiki-recall-v2-test-"));
    temporary.push(path);
    return path;
}

function write(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
}

function sha(text: string): string {
    return createHash("sha256").update(text).digest("hex");
}

const DEFAULT_USAGE = {
    input_tokens: 10,
    output_tokens: 5,
    total_tokens: 15,
    input_tokens_details: { cached_tokens: 7, secret: "SHOULD-NOT-LEAK" },
    secret: "SHOULD-NOT-LEAK",
};

/** One Responses envelope; a reasoning item precedes the assistant message by default. */
function responsesEnvelope(
    model: string,
    text: string | null,
    options: { usage?: unknown; status?: string; output?: unknown[] } = {},
): Response {
    const output =
        options.output ??
        [
            { type: "reasoning", id: "rs_1", summary: [] },
            ...(text === null
                ? []
                : [
                      {
                          type: "message",
                          id: "msg_1",
                          role: "assistant",
                          content: [{ type: "output_text", text, annotations: [] }],
                      },
                  ]),
        ];
    return new Response(
        JSON.stringify({
            model,
            status: options.status ?? "completed",
            output,
            usage: options.usage ?? DEFAULT_USAGE,
        }),
        { status: 200 },
    );
}

const CHAT_USAGE = {
    prompt_tokens: 31,
    completion_tokens: 7,
    total_tokens: 38,
    prompt_tokens_details: { cached_tokens: 19, secret: "SHOULD-NOT-LEAK" },
    secret: "SHOULD-NOT-LEAK",
};

function chatEnvelope(
    content: string | null,
    session: unknown,
    options: { model?: string; role?: string; finishReason?: string; usage?: unknown } = {},
): Response {
    return Response.json({
        model: options.model ?? PLANNER_MODEL,
        choices: [{ message: { role: options.role ?? "assistant", content }, finish_reason: options.finishReason ?? "stop" }],
        session,
        usage: options.usage ?? CHAT_USAGE,
    });
}

function expectedChatBody(ontology: string, question: string, session: object): Record<string, unknown> {
    return {
        model: PLANNER_MODEL,
        messages: [
            { role: "system", content: "SYSTEM PROMPT" },
            { role: "user", content: ontology },
            { role: "user", content: question },
        ],
        max_tokens: 2048,
        temperature: 0.1,
        top_p: 0.8,
        chat_template_kwargs: { enable_thinking: false },
        response_format: {
            type: "json_schema",
            json_schema: { name: "wiki_recall_plan", schema: loadPlannerSchema(), strict: true },
        },
        strata_prefix: { messages: 2 },
        strata_session: session,
        stream: false,
    };
}

/** The full approved Responses body for the fixture prompt, minus the question. */
function expectedResponsesBody(ontology: string, question: string): Record<string, unknown> {
    return {
        model: PLANNER_MODEL,
        instructions: "SYSTEM PROMPT",
        input: [
            { type: "message", role: "user", content: ontology },
            { type: "message", role: "user", content: question },
        ],
        max_output_tokens: 2048,
        temperature: 0.1,
        top_p: 0.8,
        reasoning: { effort: "none" },
        text: {
            format: {
                type: "json_schema",
                name: "wiki_recall_plan",
                schema: loadPlannerSchema(),
                strict: true,
            },
        },
        strata_prefix: { messages: 2 },
        stream: false,
    };
}

function segments(texts: string[]): Segment[] {
    let offset = 0;
    return texts.map((text) => {
        const byte_start = offset;
        offset += Buffer.byteLength(text);
        return { byte_start, byte_end: offset, text };
    });
}

function jsonl(rows: Segment[]): string {
    return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}

function corpusFile(
    root: string,
    project: string,
    source: string,
    copy: string,
    rows: Segment[],
    commit = "a".repeat(40),
): CorpusFile {
    const text = jsonl(rows);
    write(join(root, copy), text);
    return {
        project,
        source_path: source,
        commit,
        original: join(root, copy),
        copy,
        sha256: sha(text),
        bytes: Buffer.byteLength(text),
        sections: rows.length,
    };
}

function gold(rows: Segment[], index: number, source: string): Gold {
    return { source_path: source, byte_start: rows[index]!.byte_start, byte_end: rows[index]!.byte_end };
}

/** A generator-legal synthetic projection: five ordered categories, the two approved relations. */
const context: RuntimeContext = {
    schemaVersion: 1,
    categories: [
        { id: "agents", label: "Agents", scope: "Agent and host behavior." },
        { id: "models", label: "Models", scope: "Portable model facts." },
        { id: "inference", label: "Inference", scope: "Serving backends and services." },
        { id: "services", label: "Services", scope: "Other system services." },
        { id: "extensions", label: "Extensions", scope: "Plugins and integrations." },
    ],
    category_relations: [
        { subject: "extensions", relation: "plugin_of", object: "agents" },
        { subject: "models", relation: "runs_on", object: "inference" },
    ],
    projects: [
        { id: "9router", name: "9router", category: "inference", summary: "Model router.", aliases: ["Router"] },
        { id: "pi", name: "Pi", category: "agents", summary: "Agent host." },
        { id: "pi-subagents", name: "pi-subagents", category: "extensions", summary: "Subagent plugin." },
        { id: "tool+cli", name: "tool+cli", category: "services", summary: "Generated identifier." },
    ],
    terms: [{ name: "finalizeResponse", project: "pi", aliases: ["finalize_response"] }],
};

const contextCounts = { categories: 5, categoryRelations: 2, projects: 4, terms: 1 };

/** The seven rebuilt ontology records, in the fixed B-arm read order. */
const ONTOLOGY_FIXTURE_NAMES = [
    "SCHEMA.md",
    "CATEGORIES.md",
    "PROJECT-CARDS.md",
    "PROJECT-RELATIONSHIPS.md",
    "COVERAGE.md",
    "ACCEPTANCE.md",
    "GENERATION-PLAN.md",
] as const;

function literalGroup(changes: Partial<LiteralGroup> = {}): LiteralGroup {
    return {
        mode: "multiGrep_literal",
        projects: [],
        categories: [],
        keywords: ["alpha"],
        core_keywords: [],
        must_keywords: [],
        ...changes,
    };
}

function fuzzyGroup(changes: Partial<FuzzyGroup> = {}): FuzzyGroup {
    return { mode: "grep_fuzzy", projects: [], categories: [], query: "finalizeResponse", ...changes };
}

function pathGroup(changes: Partial<PathGroup> = {}): PathGroup {
    return { mode: "fileSearch_path", projects: [], categories: [], query: "router docs", ...changes };
}

function planWith(groups: unknown[]): string {
    return JSON.stringify({ queries: groups, embedding_queries: ["Find the relevant documentation"] });
}

interface FakeConfig {
    pathResults?: string[];
    pathResultsByQuery?: Record<string, string[]>;
    pathPageSize?: number;
    grepResults?: FuzzyLineMatch[];
}

interface FakeFinder extends Finder {
    calls: {
        multiGrep: { patterns: string[]; constraints: string; smartCase: boolean | undefined; cursor: unknown }[];
        grep: { query: string; mode: string | undefined; smartCase: boolean | undefined; cursor: unknown }[];
        fileSearch: { query: string; pageIndex: number }[];
    };
    readonly destroyed: boolean;
}

function fakeFinder(root: string, files: CorpusFile[], config: FakeConfig = {}): FakeFinder {
    const calls: FakeFinder["calls"] = { multiGrep: [], grep: [], fileSearch: [] };
    let destroyed = false;
    const lines = (file: CorpusFile): string[] =>
        readFileSync(join(root, file.copy), "utf8").split("\n").filter(Boolean);
    const page = <T>(all: T[], cursor: unknown): { items: T[]; nextCursor: GrepCursor | null } => {
        const start = typeof cursor === "number" ? cursor : 0;
        return {
            items: all.slice(start, start + 1),
            nextCursor: (start + 1 < all.length ? start + 1 : null) as unknown as GrepCursor | null,
        };
    };
    return {
        calls,
        get destroyed() {
            return destroyed;
        },
        destroy() {
            destroyed = true;
        },
        async waitForScan() {
            return { ok: true as const, value: true };
        },
        async waitForIndexReady() {
            return { ok: true as const, value: true };
        },
        multiGrep(options) {
            const constraints = options.constraints ?? "*.jsonl";
            if (constraints !== "*.jsonl" && !/^\/[a-z0-9-]+\/$/.test(constraints)) {
                throw new Error(`unexpected constraint: ${constraints}`);
            }
            calls.multiGrep.push({
                patterns: [...options.patterns],
                constraints,
                smartCase: options.smartCase,
                cursor: options.cursor ?? null,
            });
            const selected =
                constraints === "*.jsonl" ? files : files.filter((file) => constraints === `/${file.project}/`);
            const all: LineMatch[] = selected.flatMap((file) =>
                lines(file).flatMap((line, index) =>
                    options.patterns.some((pattern) => line.includes(pattern))
                        ? [{ relativePath: file.copy, lineNumber: index + 1 }]
                        : [],
                ),
            );
            return { ok: true as const, value: page(all, options.cursor) };
        },
        grep(query, options) {
            calls.grep.push({
                query,
                mode: options.mode,
                smartCase: options.smartCase,
                cursor: options.cursor ?? null,
            });
            const all = config.grepResults ?? [];
            return { ok: true as const, value: page(all, options.cursor) };
        },
        fileSearch(query, options) {
            const pageIndex = options?.pageIndex ?? 0;
            calls.fileSearch.push({ query, pageIndex });
            const paths = config.pathResultsByQuery?.[query] ?? config.pathResults ?? [];
            const size = Math.min(options?.pageSize ?? 100, config.pathPageSize ?? 100);
            const start = pageIndex * size;
            return {
                ok: true as const,
                value: {
                    items: paths.slice(start, start + size).map((relativePath) => ({ relativePath })),
                    totalMatched: paths.length,
                },
            };
        },
    };
}

function found(source: string, start: number, text: string, fuzzyScore?: number): Found {
    const value: Found = {
        source_path: source,
        byte_start: start,
        byte_end: start + Buffer.byteLength(text),
        text,
    };
    if (fuzzyScore !== undefined) value.fuzzyScore = fuzzyScore;
    return value;
}

function shard(source: string, record: Segment, groups: number[], modes: Shard["modes"]): Shard {
    return { source_path: source, ...record, groups, modes };
}

interface Environment {
    paths: Paths;
    files: CorpusFile[];
    deps: RunDeps;
    fetchCalls: { url: string; init: RequestInit }[];
    opens: { count: number };
    runDir: string;
    readonly finder: FakeFinder | null;
}

function environment(config: FakeConfig = {}): Environment {
    const workspace = temp();
    const corpusRoot = join(workspace, "corpus");
    const piRows = segments(["alpha beta usage", "other"]);
    const routerRows = segments(["9router fallback finalizeResponse", "quota"]);
    const files = [
        corpusFile(corpusRoot, "pi", "agent/pi/a.md", "pi/a.md.jsonl", piRows),
        corpusFile(corpusRoot, "9router", "infra/9router/b.md", "9router/b.md.jsonl", routerRows),
    ];
    const questions: Question[] = [
        {
            id: "q1",
            split: "development",
            case: ["exact-identifier"],
            query: "alpha beta",
            noHit: false,
            gold: [gold(piRows, 0, "agent/pi/a.md")],
        },
        {
            id: "q2",
            split: "development",
            case: ["project-selection"],
            query: "9router fallback",
            noHit: false,
            gold: [gold(routerRows, 0, "infra/9router/b.md")],
        },
        {
            id: "holdout-sentinel",
            split: "holdout",
            case: [],
            query: "HOLDOUT_SENTINEL_9f3c",
            noHit: true,
            gold: [],
        },
    ];
    const manifestPath = join(workspace, "manifest.json");
    write(manifestPath, JSON.stringify({ schemaVersion: 1, files, questions }, null, 2));
    const contextPath = join(workspace, "context.json");
    write(contextPath, JSON.stringify(context, null, 2));
    const promptPath = join(workspace, "planner.txt");
    write(promptPath, JSON.stringify({ instructions: ["SYSTEM PROMPT"] }));
    const paths: Paths = {
        manifest: manifestPath,
        corpus: corpusRoot,
        context: contextPath,
        prompt: promptPath,
    };
    const opens = { count: 0 };
    const fetchCalls: { url: string; init: RequestInit }[] = [];
    const plans: Record<string, unknown> = {
        "alpha beta": {
            embedding_queries: ["Find alpha beta documentation"],
            queries: [
                {
                    mode: "multiGrep_literal",
                    projects: ["pi"],
                    categories: [],
                    keywords: ["alpha"],
                    core_keywords: [],
                    must_keywords: ["alpha"],
                },
                { mode: "grep_fuzzy", projects: [], categories: [], query: "finalizeResponse" },
            ],
        },
    };
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
        fetchCalls.push({ url: String(url), init: init ?? {} });
        const body = JSON.parse(String(init?.body)) as {
            model: string;
            input: { role: string; content: string }[];
        };
        const question = body.input[1]!.content;
        const plan = plans[question];
        const content = plan === undefined ? "not JSON" : JSON.stringify(plan);
        return responsesEnvelope(body.model, content);
    };
    let finder: FakeFinder | null = null;
    const deps: RunDeps = {
        fetch: fetchImpl,
        openFinder: async () => {
            opens.count += 1;
            const created = fakeFinder(corpusRoot, files, {
                grepResults: [{ relativePath: "9router/b.md.jsonl", lineNumber: 1, fuzzyScore: 40 }],
                ...config,
            });
            finder = created;
            return created;
        },
        preflight: () => {},
        approvedDevelopmentSha256: developmentProjectionDigest(questions),
        expectedContextCounts: contextCounts,
    };
    return {
        paths,
        files,
        deps,
        fetchCalls,
        opens,
        runDir: join(workspace, "run"),
        get finder() {
            return finder;
        },
    };
}

/** One-file frozen corpus for the native fuzzy/path probes. */
function probeFixture(rows: Segment[], grepResults: FuzzyLineMatch[]): { paths: Paths; finder: FakeFinder } {
    const workspace = temp();
    const corpusRoot = join(workspace, "corpus");
    const source = "agent/pi/responses-usage-zero-on-completed.md";
    const copy = "pi/responses-usage-zero-on-completed.md.jsonl";
    const file = corpusFile(corpusRoot, "pi", source, copy, rows);
    const manifestPath = join(workspace, "manifest.json");
    write(
        manifestPath,
        JSON.stringify({
            schemaVersion: 1,
            files: [file],
            questions: [
                {
                    id: "q",
                    split: "development",
                    case: [],
                    query: "finalizeResponse",
                    noHit: false,
                    gold: [gold(rows, 0, source)],
                },
            ],
        }),
    );
    const paths: Paths = {
        manifest: manifestPath,
        corpus: corpusRoot,
        context: join(workspace, "context.json"),
        prompt: join(workspace, "prompt.txt"),
    };
    write(paths.context, JSON.stringify(context, null, 2));
    write(paths.prompt, JSON.stringify({ instructions: ["SYSTEM"] }));
    return { paths, finder: fakeFinder(corpusRoot, [file], { grepResults, pathResults: [copy] }) };
}

describe("runtime context parsing", () => {
    it("accepts the generator contract and preserves nonempty aliases", () => {
        const parsed = parseContext(JSON.stringify(context), "fixture", contextCounts);
        expect(parsed.categories).toHaveLength(5);
        expect(parsed.projects[0]!.aliases).toEqual(["Router"]);
        expect(parsed.terms[0]!.aliases).toEqual(["finalize_response"]);
    });

    it("rejects fields, shapes and relations the generator would never produce", () => {
        const withEvidence = {
            ...context,
            categories: [{ ...context.categories[0]!, evidence: ["x"] }, ...context.categories.slice(1)],
        };
        expect(() => parseContext(JSON.stringify(withEvidence))).toThrow('unexpected field "evidence"');
        expect(() => parseContext(JSON.stringify({ ...context, schemaVersion: 2 }))).toThrow(
            "schemaVersion: expected 1",
        );
        expect(() =>
            parseContext(
                JSON.stringify({
                    ...context,
                    projects: [context.projects[0], { ...context.projects[1]!, category: "nope" }],
                }),
            ),
        ).toThrow("unknown category");
        expect(() =>
            parseContext(
                JSON.stringify({
                    ...context,
                    projects: [context.projects[0], { ...context.projects[1]!, id: "9router" }],
                }),
            ),
        ).toThrow("duplicate project id");
        expect(() =>
            parseContext(
                JSON.stringify({
                    ...context,
                    category_relations: [
                        { subject: "agents", relation: "plugin_of", object: "extensions" },
                        context.category_relations[1]!,
                    ],
                }),
            ),
        ).toThrow("is not the approved relation");
        expect(() =>
            parseContext(
                JSON.stringify({
                    ...context,
                    category_relations: [context.category_relations[0]!],
                }),
            ),
        ).toThrow("expected the 2 approved relations");
        expect(() =>
            parseContext(
                JSON.stringify({
                    ...context,
                    projects: [{ ...context.projects[0]!, aliases: [] }, ...context.projects.slice(1)],
                }),
            ),
        ).toThrow("omit the field");
        expect(() =>
            parseContext(
                JSON.stringify({
                    ...context,
                    terms: [{ project: "pi", name: "finalizeResponse", aliases: ["FINALIZE_RESPONSE"] }],
                }),
            ),
        ).not.toThrow();
        expect(() => parseContext("not json")).toThrow("not valid JSON");
    });

    it("rejects top-level fields the projection schema does not declare", () => {
        const withEvidence = { ...context, evidence: ["top-level"] };
        expect(() => parseContext(JSON.stringify(withEvidence))).toThrow("unknown field");
        const withNotes = { ...context, notes: "anything" };
        expect(() => parseContext(JSON.stringify(withNotes), "fixture")).toThrow("unknown field");
    });

    it("enforces the exact current counts only when the caller passes them", () => {
        expect(() => parseContext(JSON.stringify(context), "fixture", contextCounts)).not.toThrow();
        expect(() =>
            parseContext(JSON.stringify(context), "fixture", { ...contextCounts, projects: 50, terms: 28 }),
        ).toThrow("projects: expected 50, found 4");
        expect(() => parseContext(JSON.stringify(context))).not.toThrow();
    });
});

describe("full ontology input", () => {
    it("reads the seven records in fixed order and concatenates them verbatim with two LF bytes", () => {
        expect([...FULL_ONTOLOGY_FILES]).toEqual([...ONTOLOGY_FIXTURE_NAMES]);
        const root = temp();
        const bodies = [
            "# SCHEMA\n\nverbatim body 0\n",
            "  body 1 with edge spaces  ",
            "中文 body 2 with UTF-8",
            "body 3\r\n\r\nkeeps blank lines",
            "body 4",
            "body 5",
            "",
        ];
        ONTOLOGY_FIXTURE_NAMES.forEach((name, index) => write(join(root, name), bodies[index]!));
        const full = loadFullOntology(root);
        const expected = bodies.join("\n\n");
        expect(full.markdown).toBe(expected);
        expect(full.bytes).toBe(Buffer.byteLength(expected, "utf8"));
        expect(full.sha256).toBe(sha(expected));
        expect(full.files.map((file) => file.path)).toEqual(
            ONTOLOGY_FIXTURE_NAMES.map((name) => join(root, name)),
        );
        expect(full.files.map((file) => file.sha256)).toEqual(bodies.map((body) => sha(body)));
    });
});

describe("planner request payload", () => {
    it("pins the instructions and ontology input before the question for both ontology modes", () => {
        const markdown = "# SCHEMA\n\nverbatim body 0\n\n  body 1 with edge spaces  ";
        for (const ontology of [context, markdown]) {
            const ontologyContent = typeof ontology === "string" ? ontology : JSON.stringify(ontology);
            const first = plannerRequest("alpha beta", ontology, "SYSTEM");
            const second = plannerRequest("中文 question", ontology, "SYSTEM");
            expect(first.instructions).toBe("SYSTEM");
            expect(first.input).toEqual([
                { type: "message", role: "user", content: ontologyContent },
                { type: "message", role: "user", content: "alpha beta" },
            ]);
            expect(second.input[0]).toEqual(first.input[0]);
            expect(second.input[1]).toEqual({ type: "message", role: "user", content: "中文 question" });
            expect(first.strata_prefix).toEqual({ messages: 2 });
            expect(second.strata_prefix).toEqual(first.strata_prefix);
            expect(JSON.stringify(first.input.slice(0, 1))).toBe(JSON.stringify(second.input.slice(0, 1)));
        }
    });

    it("loads the adjacent JSON schema resource instead of an inline string", () => {
        const schema = loadPlannerSchema();
        expect(schema).toEqual(JSON.parse(readFileSync(PLANNER_SCHEMA_PATH, "utf8")));
        expect(schema.additionalProperties).toBe(false);
        expect(schema.required).toEqual(["queries", "embedding_queries"]);
        const properties = schema.properties as Record<string, Record<string, unknown>>;
        const embedding = properties.embedding_queries!;
        expect(embedding.minItems).toBe(1);
        expect(embedding.maxItems).toBe(2);
        expect(embedding.items).toEqual({ type: "string", minLength: 1, pattern: "^\\S(?:[\\s\\S]*\\S)?(?![\\s\\S])" });
        const queries = properties.queries!;
        expect(queries.minItems).toBe(1);
        expect(queries.maxItems).toBe(8);
        const items = queries.items as { oneOf: Record<string, unknown>[] };
        const modeOf = (branch: Record<string, unknown>): string =>
            (branch.properties as Record<string, { const: string }>).mode!.const;
        expect(items.oneOf.map(modeOf)).toEqual(["multiGrep_literal", "grep_fuzzy", "fileSearch_path"]);
        for (const branch of items.oneOf) {
            expect(branch.additionalProperties).toBe(false);
            expect(branch.required).toEqual(Object.keys(branch.properties as object));
        }
        const literal = items.oneOf[0]!.properties as Record<string, Record<string, unknown>>;
        expect(literal.keywords!.maxItems).toBe(24);
        expect(literal.keywords!.uniqueItems).toBe(true);
        expect(literal.must_keywords!.maxItems).toBe(24);
        expect(JSON.stringify(schema)).not.toContain("soft_keywords");
        const fuzzy = items.oneOf[1]!.properties as Record<string, Record<string, unknown>>;
        const path = items.oneOf[2]!.properties as Record<string, Record<string, unknown>>;
        expect(fuzzy.query!.maxLength).toBe(160);
        expect(path.query!.maxLength).toBe(160);
        expect(plannerRequest("q", context, "SYSTEM").text.format).toEqual({
            type: "json_schema",
            name: "wiki_recall_plan",
            schema,
            strict: true,
        });
    });

    it("aligns the schema with the parser on content groups and nonempty literal keywords", () => {
        const schema = loadPlannerSchema();
        const properties = schema.properties as Record<string, Record<string, unknown>>;
        const queries = properties.queries!;
        const allOf = queries.allOf as { contains: { required: string[]; properties: { mode: { enum: string[] } } } }[];
        expect(allOf).toHaveLength(1);
        expect(allOf[0]!.contains.required).toEqual(["mode"]);
        expect([...allOf[0]!.contains.properties.mode.enum].sort()).toEqual(["grep_fuzzy", "multiGrep_literal"]);
        const items = queries.items as { oneOf: Record<string, unknown>[] };
        const literal = items.oneOf[0]!.properties as Record<string, { minItems?: number }>;
        expect(literal.keywords!.minItems).toBe(1);
    });

    it("rejects a schema resource that weakens the content-group or literal constraints", () => {
        const base = JSON.parse(readFileSync(PLANNER_SCHEMA_PATH, "utf8")) as {
            properties: { queries: { allOf?: unknown; items: { oneOf: Record<string, unknown>[] } } };
        };
        const clone = (): typeof base => JSON.parse(JSON.stringify(base)) as typeof base;
        const path = join(temp(), "schema.json");
        const noContent = clone();
        noContent.properties.queries.allOf = undefined;
        write(path, JSON.stringify(noContent));
        expect(() => loadPlannerSchema(path)).toThrow("content group");
        const noLiteral = clone();
        ((noLiteral.properties.queries.items.oneOf[0]!.properties as Record<string, Record<string, unknown>>).keywords!).minItems = undefined;
        write(path, JSON.stringify(noLiteral));
        expect(() => loadPlannerSchema(path)).toThrow("keyword");
        const noEmbedding = clone() as typeof base & { required: string[] };
        noEmbedding.required = ["queries"];
        write(path, JSON.stringify(noEmbedding));
        expect(() => loadPlannerSchema(path)).toThrow("embedding_queries");
    });

    it("posts the approved Responses body to the Responses endpoint without Chat fields", async () => {
        const seen: string[] = [];
        let sent: unknown = null;
        const reply = await callPlanner(
            async (url, init) => {
                seen.push(String(url));
                expect(init?.method).toBe("POST");
                expect(init).not.toHaveProperty("redirect");
                sent = JSON.parse(String(init?.body));
                return responsesEnvelope(PLANNER_MODEL, planWith([literalGroup()]));
            },
            "sk-test-secret",
            plannerRequest("alpha", context, "SYSTEM"),
        );
        expect(seen).toEqual([PLANNER_URL]);
        expect(reply.error).toBeNull();
        expect(sent).toEqual({
            model: PLANNER_MODEL,
            instructions: "SYSTEM",
            input: [
                { type: "message", role: "user", content: JSON.stringify(context) },
                { type: "message", role: "user", content: "alpha" },
            ],
            max_output_tokens: 2048,
            temperature: 0.1,
            top_p: 0.8,
            reasoning: { effort: "none" },
            text: {
                format: {
                    type: "json_schema",
                    name: "wiki_recall_plan",
                    schema: loadPlannerSchema(),
                    strict: true,
                },
            },
            strata_prefix: { messages: 2 },
            stream: false,
        });
        const body = sent as Record<string, unknown>;
        expect(body).not.toHaveProperty("messages");
        expect(body).not.toHaveProperty("max_tokens");
        expect(body).not.toHaveProperty("chat_template_kwargs");
    });
});

describe("Strata direct-session planner", () => {
    it("validates one explicit save with the full strict Chat body and saved-session acknowledgement", async () => {
        const sent: { url: string; init: RequestInit; body: unknown }[] = [];
        const ontology = "# Full ontology\n\nverbatim 中文\n";
        const groups = [literalGroup({ keywords: ["alpha"], core_keywords: ["alpha"] })];
        const planner: StrataPlanner = {
            strataSession: { save: "wiki-disposable.bin" },
            fetch: async (url, init) => {
                sent.push({ url, init: init!, body: JSON.parse(String(init?.body)) });
                return chatEnvelope(planWith(groups), { saved: { tokens: 120, bytes: 4000 } });
            },
        };
        const result = await validatePlan("SYSTEM PROMPT", "question 1", context, planner, "provider-secret", ontology);
        expect(sent).toHaveLength(1);
        expect(sent[0]!.url).toBe(PLANNER_CHAT_URL);
        expect(sent[0]!.init.method).toBe("POST");
        expect(sent[0]!.init).not.toHaveProperty("redirect");
        expect(sent[0]!.init.headers).toEqual({ "content-type": "application/json", authorization: "Bearer provider-secret" });
        expect(sent[0]!.init.signal).toBeInstanceOf(AbortSignal);
        expect(sent[0]!.body).toEqual(expectedChatBody(ontology, "question 1", { save: "wiki-disposable.bin" }));
        expect(result).toMatchObject({
            valid: true, groups, embedding_queries: ["Find the relevant documentation"],
            firstPassValid: true, totalAttempts: 1, retryCount: 0,
            usage: { prompt_tokens: 31, completion_tokens: 7, total_tokens: 38, cached_tokens: 19 },
        });
        expect(JSON.stringify(sent[0]!.body)).not.toContain("splice");
        expect(JSON.stringify(result)).not.toContain("SHOULD-NOT-LEAK");
    });

    it("restores two fresh full requests without saving and retains actual cached-token usage", async () => {
        const sent: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
        const ontology = "# Full ontology\n\nverbatim\n";
        const planner = {
            strataSession: { restore: "wiki-disposable.bin" },
            fetch: async (url: string, init?: RequestInit) => {
                sent.push({ url, init: init!, body: JSON.parse(String(init?.body)) });
                return chatEnvelope(planWith([literalGroup()]), { restored: { tokens: 120 } }, {
                    usage: { ...CHAT_USAGE, prompt_tokens_details: { cached_tokens: sent.length * 10 } },
                });
            },
        };
        const report = await validatePlannerQuestions("SYSTEM PROMPT", validationQuestions(2), context, planner,
            "provider-secret", ontology);
        expect(sent.map((call) => call.url)).toEqual([PLANNER_CHAT_URL, PLANNER_CHAT_URL]);
        for (const call of sent) expect(call.init).not.toHaveProperty("redirect");
        expect(sent[0]!.body).toEqual(expectedChatBody(ontology, "question 1", { restore: "wiki-disposable.bin" }));
        expect(sent[1]!.body).toEqual(expectedChatBody(ontology, "question 2", { restore: "wiki-disposable.bin" }));
        expect(JSON.stringify(sent)).not.toContain("splice");
        expect(JSON.stringify(sent)).not.toContain('"save"');
        expect(report).toMatchObject({ attempted: 2, totalRequests: 2, valid: 2, retryCount: 0 });
        expect(report.rows.map((row) => row.usage?.cached_tokens)).toEqual([10, 20]);
        expect(report.rows.map((row) => row.output)).toEqual([planWith([literalGroup()]), planWith([literalGroup()])]);
    });

    it("repairs invalid restore output at most twice without changing the prefix or saving", async () => {
        const sent: Record<string, unknown>[] = [];
        const badEmbedding = JSON.stringify({ queries: [literalGroup()], embedding_queries: [] });
        const valid = planWith([literalGroup()]);
        const outputs = [badEmbedding, "not JSON", valid];
        const result = await validatePlan("SYSTEM PROMPT", "original question", context, {
            strataSession: { restore: "wiki-disposable.bin" },
            fetch: async (_url, init) => {
                sent.push(JSON.parse(String(init?.body)));
                return chatEnvelope(outputs[sent.length - 1]!, { restored: { tokens: 120 } }, {
                    usage: { ...CHAT_USAGE, prompt_tokens_details: { cached_tokens: sent.length } },
                });
            },
        }, "provider-secret", "FULL ONTOLOGY");
        expect(result).toMatchObject({ valid: true, firstPassValid: false, retryCount: 2, totalAttempts: 3,
            embedding_queries: ["Find the relevant documentation"] });
        expect(result.attempts.map((attempt) => attempt.usage?.cached_tokens)).toEqual([1, 2, 3]);
        expect(result.attempts[0]!.error).toContain("embedding_queries");
        expect(result.attempts[1]!.error).toBe("planner output is not strict JSON");
        expect(sent).toHaveLength(3);
        expect(sent[0]).toEqual(expectedChatBody("FULL ONTOLOGY", "original question", { restore: "wiki-disposable.bin" }));
        const initial = sent[0]!.messages as { role: string; content: string }[];
        const repair = readFileSync(PLANNER_REPAIR_PATH, "utf8");
        for (const index of [1, 2]) {
            const messages = sent[index]!.messages as { role: string; content: string }[];
            expect(messages.slice(0, 3)).toEqual(initial);
            expect(messages[3]).toEqual({ role: "user", content: repair.replace("{error}", result.attempts[index - 1]!.error!) });
            expect({ ...sent[index], messages: initial }).toEqual(sent[0]);
            expect(JSON.stringify(sent[index])).not.toContain("splice");
            expect(JSON.stringify(sent[index])).not.toContain('"save"');
        }
    });

    it("rejects a wrong model or unconfirmed restore and repairs only a truncated reply", async () => {
        for (const response of [
            () => chatEnvelope(planWith([literalGroup()]), { restored: { tokens: 12 } }, { model: "wrong-model" }),
            () => chatEnvelope(planWith([literalGroup()]), {}),
        ]) {
            let calls = 0;
            const result = await validatePlan("SYSTEM PROMPT", "q", context, {
                strataSession: { restore: "wiki-disposable.bin" },
                fetch: async () => { calls += 1; return response(); },
            }, "provider-secret");
            expect(result.valid).toBe(false);
            expect(calls).toBe(1);
        }
        let calls = 0;
        const repaired = await validatePlan("SYSTEM PROMPT", "q", context, {
            strataSession: { restore: "wiki-disposable.bin" },
            fetch: async () => ++calls === 1
                ? chatEnvelope("partial", { restored: { tokens: 12 } }, { finishReason: "length" })
                : chatEnvelope(planWith([literalGroup()]), { restored: { tokens: 12 } }),
        }, "provider-secret");
        expect(repaired).toMatchObject({ valid: true, totalAttempts: 2, retryCount: 1 });
        expect(repaired.attempts[0]).toMatchObject({ responseStatus: "incomplete", error: "planner reply did not finish normally" });
        expect(calls).toBe(2);
        calls = 0;
        const wrongRole = await validatePlan("SYSTEM PROMPT", "q", context, {
            strataSession: { restore: "wiki-disposable.bin" },
            fetch: async () => { calls += 1; return chatEnvelope(planWith([literalGroup()]), { restored: { tokens: 12 } }, { role: "user" }); },
        }, "provider-secret");
        expect(wrongRole).toMatchObject({ valid: false, error: "planner reply has no message content", totalAttempts: 3 });
        expect(calls).toBe(3);
    });

    it("never retries a seed after repairable schema or local-format failure", async () => {
        const failures = [
            () => Response.json({ error: { message: "model output failed the JSON Schema at /: the answer is not a JSON object" } }, { status: 502 }),
            () => chatEnvelope(JSON.stringify({ queries: [literalGroup()], embedding_queries: [] }), { saved: { tokens: 12, bytes: 100 } }),
        ];
        for (const bad of failures) {
            const sent: Record<string, unknown>[] = [];
            const result = await validatePlan("SYSTEM PROMPT", "q", context, {
                strataSession: { save: "wiki-disposable.bin" },
                fetch: async (_url, init) => { sent.push(JSON.parse(String(init?.body))); return bad(); },
            }, "provider-secret", "FULL ONTOLOGY");
            expect(sent).toHaveLength(1);
            expect(sent[0]!.strata_session).toEqual({ save: "wiki-disposable.bin" });
            expect(result).toMatchObject({ valid: false, groups: null, totalAttempts: 1, retryCount: 0 });
        }
    });

    it("refuses a seed without the actual saved-session acknowledgement", async () => {
        const sessions = [null, {}, { saved: {} }, { saved: { tokens: 12, bytes: -1 } },
            { saved: { tokens: 12, bytes: 100 }, save_error: { reason: "disk full" } }];
        for (const session of sessions) {
            let calls = 0;
            const result = await validatePlan("SYSTEM PROMPT", "q", context, {
                strataSession: { save: "wiki-disposable.bin" },
                fetch: async () => { calls += 1; return chatEnvelope(planWith([literalGroup()]), session); },
            }, "provider-secret", "FULL ONTOLOGY");
            expect(calls).toBe(1);
            expect(result).toMatchObject({ valid: false, groups: null, error: "planner session operation failed", totalAttempts: 1 });
            expect(JSON.stringify(result)).not.toContain("disk full");
        }
    });

    it("does not retry or fall back on a failed restore in the normal run", async () => {
        process.env.STRATA_API_KEY = "provider-secret";
        const env = environment();
        const calls: { url: string; body: Record<string, unknown> }[] = [];
        const deps: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                calls.push({ url, body: JSON.parse(String(init?.body)) });
                return Response.json({ error: { type: "not_found", message: "missing slot" } }, { status: 404 });
            },
        };
        const result = await run(env.paths, deps, { runDir: env.runDir, strataSession: { restore: "wiki-disposable.bin" } });
        expect(calls).toHaveLength(2);
        expect(calls.every((call) => call.url === PLANNER_CHAT_URL)).toBe(true);
        expect(calls.map((call) => call.body.strata_session)).toEqual([
            { restore: "wiki-disposable.bin" }, { restore: "wiki-disposable.bin" },
        ]);
        expect(result.rows.map((row) => ({
            valid: row.plannerValid, fallback: row.planner.fallback, attempts: row.totalAttempts,
            plan: row.plan, results: row.results,
        }))).toEqual([
            { valid: false, fallback: false, attempts: 1, plan: [], results: [] },
            { valid: false, fallback: false, attempts: 1, plan: [], results: [] },
        ]);
        const artifact = JSON.parse(readFileSync(join(env.runDir, "run.json"), "utf8"));
        expect(artifact.endpoint).toBe(PLANNER_CHAT_URL);
        expect(artifact).not.toHaveProperty("strataOperation");
        const metadata = JSON.parse(readFileSync(join(env.runDir, "metadata.json"), "utf8"));
        expect(metadata.endpoint).toBe(PLANNER_CHAT_URL);
        expect(metadata).not.toHaveProperty("strataOperation");
        expect(artifact.rows.every((row: { attempts: { output: unknown }[] }) => row.attempts.every((attempt) => attempt.output === null))).toBe(true);
        expect(JSON.stringify(artifact)).not.toContain("provider-secret");
    });

    it("uses the supplied isolated endpoint for a validated save", async () => {
        const endpoint = "http://127.0.0.1:43210/v1/chat/completions";
        const calls: { url: string; init: RequestInit }[] = [];
        const result = await validatePlan("SYSTEM PROMPT", "question 1", context, {
            strataSession: { save: "wiki-disposable.bin" },
            strataEndpoint: endpoint,
            fetch: async (url, init) => {
                calls.push({ url, init: init! });
                return chatEnvelope(planWith([literalGroup()]), { saved: { tokens: 12, bytes: 100 } });
            },
        }, "provider-secret", "FULL ONTOLOGY");
        expect(result).toMatchObject({ valid: true, totalAttempts: 1 });
        expect(calls).toHaveLength(1);
        expect(calls[0]!.url).toBe(endpoint);
        expect(calls[0]!.init.redirect).toBe("error");
        expect(JSON.parse(String(calls[0]!.init.body))).toEqual(expectedChatBody("FULL ONTOLOGY", "question 1", { save: "wiki-disposable.bin" }));
    });

    it("records the supplied endpoint on the first writes even when requests fail and the run is interrupted", async () => {
        process.env.STRATA_API_KEY = "provider-secret";
        const env = environment();
        const endpoint = "http://127.0.0.1:43210/v1/chat/completions";
        const calls: { url: string; init: RequestInit }[] = [];
        const deps: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                calls.push({ url, init: init! });
                throw new Error("fake request failure");
            },
        };
        const metadataPath = join(env.runDir, "metadata.json");
        const artifactPath = join(env.runDir, "run.json");
        const writes: { path: string; value: Record<string, unknown> }[] = [];
        const realWrite = fs.writeFileSync;
        const writer = spyOn(fs, "writeFileSync").mockImplementation((file, data) => {
            const path = String(file);
            if (path === metadataPath || path === artifactPath) {
                writes.push({ path, value: JSON.parse(String(data)) as Record<string, unknown> });
            }
            realWrite(file, data);
            if (path === artifactPath) throw new Error("interrupted before run completion");
        });
        try {
            const entry = "./wiki-recall.ts?first-write-test";
            const instrumented = await import(entry) as typeof import("./wiki-recall.ts");
            await expect(instrumented.run(env.paths, deps, {
                runDir: env.runDir, strataSession: { restore: "wiki-disposable.bin" }, strataEndpoint: endpoint,
            })).rejects.toThrow("interrupted before run completion");
        } finally {
            writer.mockRestore();
        }
        expect(calls).toHaveLength(2);
        expect(calls.map((call) => call.url)).toEqual([endpoint, endpoint]);
        expect(calls.every((call) => call.init.method === "POST" && call.init.redirect === "error")).toBe(true);
        expect(calls.map((call) => JSON.parse(String(call.init.body)).strata_session)).toEqual([
            { restore: "wiki-disposable.bin" }, { restore: "wiki-disposable.bin" },
        ]);
        expect(writes.map((write) => write.path)).toEqual([metadataPath, artifactPath]);
        expect(writes.map((write) => write.value.endpoint)).toEqual([endpoint, endpoint]);
        expect(writes[0]!.value.strataOperation).toBe("restore");
        expect(writes[1]!.value.strataOperation).toBe("restore");
        const rows = writes[1]!.value.rows as { questionId: string; totalAttempts: number; planner: { fallback: boolean } }[];
        expect(rows.map((row) => [row.questionId, row.totalAttempts, row.planner.fallback])).toEqual([
            ["q1", 1, false], ["q2", 1, false],
        ]);
        expect(JSON.parse(readFileSync(metadataPath, "utf8"))).toEqual(writes[0]!.value);
        expect(JSON.parse(readFileSync(artifactPath, "utf8"))).toEqual(writes[1]!.value);
    });

    it("rejects non-isolated endpoints and an endpoint without a session before any request", async () => {
        process.env.STRATA_API_KEY = "provider-secret";
        const env = environment();
        let calls = 0;
        const deps: RunDeps = { ...env.deps, fetch: async () => { calls += 1; throw new Error("unexpected request"); } };
        for (const endpoint of [
            PLANNER_CHAT_URL,
            "http://127.0.0.1:80/v1/chat/completions",
            "http://127.0.0.1:65536/v1/chat/completions",
            "http://localhost:43210/v1/chat/completions",
            "http://127.0.0.1:43210/v1/responses",
            "http://127.0.0.1:43210/v1/chat/completions?next=x",
        ]) {
            await expect(run(env.paths, deps, {
                runDir: env.runDir, strataSession: { restore: "wiki-disposable.bin" }, strataEndpoint: endpoint,
            })).rejects.toThrow("Strata URL");
            await expect(validatePlan("SYSTEM PROMPT", "q", context, {
                fetch: deps.fetch, strataSession: { save: "wiki-disposable.bin" }, strataEndpoint: endpoint,
            }, "provider-secret")).rejects.toThrow("Strata URL");
        }
        await expect(run(env.paths, deps, {
            runDir: env.runDir, strataEndpoint: "http://127.0.0.1:43210/v1/chat/completions",
        })).rejects.toThrow("Strata endpoint requires a strataSession");
        expect(calls).toBe(0);
        expect(env.opens.count).toBe(0);
        expect(existsSync(env.runDir)).toBe(false);
    });

    it("keeps the guarded redacted Wiki trace for validated saves and every restore attempt", async () => {
        const previous = process.env.MAGIC_CONTEXT_SEARCH_TRACE;
        const logged = spyOn(logger, "log").mockImplementation(() => {});
        const valid = planWith([literalGroup()]);
        try {
            delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            const seed = {
                strataSession: { save: "wiki-disposable.bin" } as const,
                fetch: async () => chatEnvelope(valid, { saved: { tokens: 12, bytes: 100 } }),
            };
            await validatePlan("SYSTEM PROMPT", "q", context, seed, "provider-secret");
            expect(logged.mock.calls).toEqual([]);
            process.env.MAGIC_CONTEXT_SEARCH_TRACE = "1";
            await validatePlan("SYSTEM PROMPT", "q", context, seed, "provider-secret");
            let attempts = 0;
            const restored = await validatePlan("SYSTEM PROMPT", "q", context, {
                strataSession: { restore: "wiki-disposable.bin" },
                fetch: async () => chatEnvelope(++attempts === 1 ? "bad JSON Bearer hidden-token" : valid, { restored: { tokens: 12 } }),
            }, "provider-secret");
            const reflected = await validatePlan("SYSTEM PROMPT", "q", context, {
                strataSession: { save: "wiki-disposable.bin" },
                fetch: async () => chatEnvelope("provider-secret", { saved: { tokens: 12, bytes: 100 } }),
            }, "provider-secret");
            expect(restored).toMatchObject({ valid: true, totalAttempts: 2 });
            expect(reflected).toMatchObject({ valid: false, totalAttempts: 1, error: "planner reply reflected the current API key" });
            expect(logged.mock.calls).toEqual([
                ["wiki_recall.output", { output: valid, attempt: 1 }],
                ["wiki_recall.output", { output: "bad JSON Bearer [redacted]", attempt: 1 }],
                ["wiki_recall.output", { output: valid, attempt: 2 }],
            ]);
            expect(JSON.stringify(reflected)).not.toContain("provider-secret");
        } finally {
            logged.mockRestore();
            if (previous === undefined) delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            else process.env.MAGIC_CONTEXT_SEARCH_TRACE = previous;
        }
    });

    it("rejects combined, spliced or missing session operations without a request", async () => {
        let calls = 0;
        for (const session of [{ save: "a", restore: "a" }, { restore: "a", splice: true }, {}, { save: "" }]) {
            const planner = { strataSession: session, fetch: async () => { calls += 1; return new Response(); } } as unknown as StrataPlanner;
            await expect(validatePlan("SYSTEM PROMPT", "q", context, planner, "provider-secret")).rejects.toThrow("strataSession");
        }
        expect(calls).toBe(0);
    });
});

describe("Responses envelope parsing", () => {
    it("combines every output_text part after ignoring reasoning items", async () => {
        const reply = await callPlanner(
            async () =>
                new Response(
                    JSON.stringify({
                        model: PLANNER_MODEL,
                        status: "completed",
                        output: [
                            { type: "reasoning", id: "rs_1", summary: [] },
                            {
                                type: "message",
                                id: "msg_1",
                                role: "assistant",
                                content: [
                                    { type: "output_text", text: '{"queries":[', annotations: [] },
                                    { type: "refusal", refusal: "ignored" },
                                    { type: "output_text", text: "]}", annotations: [] },
                                ],
                            },
                        ],
                        usage: {
                            input_tokens: 10,
                            output_tokens: 5,
                            total_tokens: 15,
                            input_tokens_details: { cached_tokens: 8 },
                        },
                    }),
                    { status: 200 },
                ),
            "key",
            plannerRequest("q", context, "SYSTEM"),
        );
        expect(reply.error).toBeNull();
        expect(reply.content).toBe('{"queries":[]}');
        expect(reply.httpStatus).toBe(200);
        expect(reply.responseStatus).toBe("completed");
    });

    it("rejects missing or empty message output without accepting other item types", async () => {
        const request = plannerRequest("q", context, "SYSTEM");
        const cases: [unknown[], string][] = [
            [[{ type: "reasoning", summary: [] }], "planner reply has no message content"],
            [[], "planner reply has no message content"],
            [[{ type: "message", content: [{ type: "output_text", text: "" }] }], "planner reply has no message content"],
            [[{ type: "message" }], "planner reply has no message content"],
            [[{ type: "message", role: "assistant" }], "planner reply has no message content"],
            [
                [{ type: "message", role: "user", content: [{ type: "output_text", text: planWith([literalGroup()]) }] }],
                "planner reply has no message content",
            ],
        ];
        for (const [output, error] of cases) {
            const reply = await callPlanner(
                async () =>
                    new Response(
                        JSON.stringify({ model: PLANNER_MODEL, status: "completed", output, usage: null }),
                        { status: 200 },
                    ),
                "key",
                request,
            );
            expect(reply.content).toBeNull();
            expect(reply.error).toBe(error);
        }
        const missing = await callPlanner(
            async () => new Response(JSON.stringify({ model: PLANNER_MODEL, status: "completed" }), { status: 200 }),
            "key",
            request,
        );
        expect(missing.error).toBe("planner reply has no message content");
    });

    it("persists only known Responses statuses and never an arbitrary status string", async () => {
        for (const status of ["incomplete", "failed", "cancelled"]) {
            const reply = await callPlanner(
                async () =>
                    responsesEnvelope(PLANNER_MODEL, planWith([literalGroup()]), {
                        status,
                        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
                    }),
                "key",
                plannerRequest("q", context, "SYSTEM"),
            );
            expect(reply.content).toBeNull();
            expect(reply.error).toBe("planner reply did not finish normally");
            expect(reply.responseStatus).toBe(status);
            expect(reply.httpStatus).toBe(200);
        }
        const unknown = await callPlanner(
            async () =>
                responsesEnvelope(PLANNER_MODEL, planWith([literalGroup()]), {
                    status: "in_progress",
                    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
                }),
            "key",
            plannerRequest("q", context, "SYSTEM"),
        );
        expect(unknown.content).toBeNull();
        expect(unknown.error).toBe("planner reply did not finish normally");
        expect(unknown.responseStatus).toBeNull();
        const missingStatus = await callPlanner(
            async () =>
                new Response(
                    JSON.stringify({
                        model: PLANNER_MODEL,
                        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: planWith([literalGroup()]) }] }],
                    }),
                    { status: 200 },
                ),
            "key",
            plannerRequest("q", context, "SYSTEM"),
        );
        expect(missingStatus.content).toBeNull();
        expect(missingStatus.error).toBe("planner reply did not finish normally");
        expect(missingStatus.responseStatus).toBeNull();
    });

    it("withholds an arbitrary status string at the core result boundary", async () => {
        const secret = "sk-status-secret";
        const reply = await callPlanner(
            async () =>
                responsesEnvelope(PLANNER_MODEL, planWith([literalGroup()]), {
                    status: secret,
                    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
                }),
            "key",
            plannerRequest("q", context, "SYSTEM"),
        );
        expect(reply.error).toBe("planner reply did not finish normally");
        expect(reply.responseStatus).toBeNull();
        expect(JSON.stringify(reply)).not.toContain(secret);
        const rejected = await validatePlan("SYSTEM", "q", context, async () => reply);
        expect(rejected.valid).toBe(false);
        expect(rejected.responseStatus).toBeNull();
        expect(JSON.stringify(rejected)).not.toContain(secret);
        const accepted = await validatePlan("SYSTEM", "q", context, async () => ({
            content: planWith([literalGroup()]),
            usage: null,
            latencyMs: 1,
            error: null,
            responseStatus: secret,
        }));
        expect(accepted.valid).toBe(true);
        expect(accepted.responseStatus).toBeNull();
        expect(JSON.stringify(accepted)).not.toContain(secret);
    });

    it("parses a plan without any usage block and does not gate on token counts", async () => {
        const reply = await callPlanner(
            async () =>
                new Response(
                    JSON.stringify({
                        model: PLANNER_MODEL,
                        status: "completed",
                        output: [
                            {
                                type: "message",
                                role: "assistant",
                                content: [{ type: "output_text", text: planWith([literalGroup()]) }],
                            },
                        ],
                    }),
                    { status: 200 },
                ),
            "key",
            plannerRequest("q", context, "SYSTEM"),
        );
        expect(reply.error).toBeNull();
        expect(reply.content).toBe(planWith([literalGroup()]));
        const result = await resolvePlan(
            "SYSTEM",
            "alpha",
            context,
            async () => ({ ...reply, usage: null }),
        );
        expect(result.valid).toBe(true);
        expect(result.usage).toBeNull();
        expect(result.groups).toHaveLength(1);
    });

    it("requires a string model exactly equal to the requested model", async () => {
        const request = plannerRequest("q", context, "SYSTEM");
        const output = [
            { type: "message", role: "assistant", content: [{ type: "output_text", text: planWith([literalGroup()]) }] },
        ];
        for (const model of ["other-model", null, 7, ""]) {
            const reply = await callPlanner(
                async () => new Response(JSON.stringify({ model, status: "completed", output, usage: null }), { status: 200 }),
                "key",
                request,
            );
            expect(reply.content).toBeNull();
            expect(reply.error).toBe("planner reply came from an unexpected model");
        }
        const missing = await callPlanner(
            async () => new Response(JSON.stringify({ status: "completed", output, usage: null }), { status: 200 }),
            "key",
            request,
        );
        expect(missing.content).toBeNull();
        expect(missing.error).toBe("planner reply came from an unexpected model");
        const exact = await callPlanner(
            async () => new Response(JSON.stringify({ model: request.model, status: "completed", output, usage: null }), { status: 200 }),
            "key",
            request,
        );
        expect(exact.error).toBeNull();
        expect(exact.content).toBe(planWith([literalGroup()]));
    });

    it("records the HTTP status and never retries a failed request", async () => {
        let calls = 0;
        const reply = await callPlanner(
            async () => {
                calls += 1;
                return new Response("boom", { status: 503 });
            },
            "key",
            plannerRequest("q", context, "SYSTEM"),
        );
        expect(calls).toBe(1);
        expect(reply.httpStatus).toBe(503);
        expect(reply.error).toBe("planner transport failed");
    });
});

describe("planner output parsing", () => {
    it("parses all three mode shapes and keeps original short identifiers", () => {
        const keywords = ["pi", "v1", "0.11.0", "arr[0]", "a-b", "input_tokens"];
        const groups = parsePlan(
            planWith([
                literalGroup({ projects: ["pi"], categories: ["agents"], keywords, must_keywords: ["pi"] }),
                fuzzyGroup({ categories: ["models"] }),
                pathGroup({ projects: ["tool+cli"], query: "subagents*.md" }),
            ]),
            context,
        );
        expect(groups).toHaveLength(3);
        expect(groups[0]!.mode).toBe("multiGrep_literal");
        expect((groups[0] as LiteralGroup).keywords).toEqual(keywords);
        expect((groups[2] as PathGroup).query).toBe("subagents*.md");
    });

    it("accepts exact-error literal plans", () => {
        const group = literalGroup({ keywords: ["ECONNREFUSED", "404 Not Found"], must_keywords: [] });
        expect(parsePlan(planWith([group]), context)).toEqual([group]);
    });

    it("accepts eight distinct groups in order", () => {
        const groups = Array.from({ length: 8 }, (_, index) => literalGroup({ keywords: [`term${index}`] }));
        expect(parsePlan(planWith(groups), context)).toEqual(groups);
    });

    it("rejects unknown fields, modes, scopes, duplicates and invalid must subsets", () => {
        const cases: [string, string][] = [
            [JSON.stringify([]), "one JSON object"],
            [JSON.stringify({ queries: [] }), "1-8 query groups"],
            [JSON.stringify({ queries: Array.from({ length: 9 }, (_, index) => literalGroup({ keywords: [`term${index}`] })) }), "1-8"],
            [JSON.stringify({ queries: [literalGroup()], extra: 1 }), "unknown field"],
            [
                planWith([{ ...literalGroup(), extra: 1 }]),
                "unknown field",
            ],
            [planWith([{ mode: "regex_search", projects: [], categories: [], query: "x" }]), "unknown mode"],
            [planWith([literalGroup({ projects: ["invented"] })]), "unknown id"],
            [planWith([literalGroup({ categories: ["invented"] })]), "unknown id"],
            [planWith([literalGroup({ must_keywords: ["nope"] })]), "subset of keywords"],
            [planWith([literalGroup(), literalGroup()]), "repeats a query group"],
            [planWith([literalGroup({ keywords: ["alpha", "alpha"] })]), "duplicate items"],
            [planWith([literalGroup({ keywords: [] })]), "at least 1 items"],
            [
                planWith([literalGroup({ keywords: Array.from({ length: 25 }, (_, index) => `term${index}`) })]),
                "exceeds 24",
            ],
            [planWith([{ ...literalGroup(), soft_keywords: [] }]), "unknown field"],
            [planWith([pathGroup(), pathGroup({ query: "other docs" })]), "at least one content group"],
        ];
        for (const [raw, message] of cases) {
            expect(() => parsePlan(raw, context)).toThrow(message);
        }
    });

    it("does not echo rejected planner field names or ids", () => {
        expect(() => parsePlan(planWith([{ ...literalGroup(), model_echo: "x" }]), context)).toThrow(
            /^planner group 1 has an unknown field$/,
        );
        expect(() => parsePlan(planWith([literalGroup({ projects: ["INVENTED_ID"] })]), context)).toThrow(
            /^planner group 1\.projects contains an unknown id$/,
        );
        expect(() => parsePlan(JSON.stringify({ queries: [literalGroup()], model_echo: "x" }), context)).toThrow(
            /^planner output has an unknown field$/,
        );
    });

    it("accepts one content group plus path groups", () => {
        const groups = parsePlan(
            planWith([literalGroup(), pathGroup(), pathGroup({ query: "other docs" })]),
            context,
        );
        expect(groups.map((group) => group.mode)).toEqual([
            "multiGrep_literal",
            "fileSearch_path",
            "fileSearch_path",
        ]);
    });

    it("rejects blank, untrimmed, overlong and newline planner strings", () => {
        const cases = ["", " alpha", `${"x".repeat(161)}`, "a\nb", "a\rb"];
        for (const value of cases) {
            expect(() => parsePlan(planWith([literalGroup({ keywords: [value] })]), context)).toThrow();
            expect(() => parsePlan(planWith([fuzzyGroup({ query: value })]), context)).toThrow();
        }
        expect(() => parsePlan(JSON.stringify({ queries: [{ ...fuzzyGroup(), query: 7 }] }), context)).toThrow(
            "must be a string",
        );
    });

    it("treats literal patterns as literal, whatever punctuation they carry", () => {
        const terms = ["a.*b", "C:\\dir\\123.md", "^foo", "foo$", "(foo|bar)", "foo|bar", "foo{2,4}", "\\d+"];
        for (const term of terms) {
            expect(() => parsePlan(planWith([literalGroup({ keywords: [term] })]), context)).not.toThrow();
        }
        const root = temp();
        const rows = segments(["prefix a.*b suffix", "C:\\dir\\123.md opened", "neither"]);
        const files = [corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", rows)];
        const finder = fakeFinder(root, files);
        const regexLiteral = parsePlan(planWith([literalGroup({ keywords: ["a.*b"] })]), context)[0] as LiteralGroup;
        const pathLiteral = parsePlan(planWith([literalGroup({ keywords: ["C:\\dir\\123.md"] })]), context)[
            0
        ] as LiteralGroup;
        expect(executeGroup(finder, root, files, context, regexLiteral, 0).found.map((hit) => hit.text)).toEqual([
            "prefix a.*b suffix",
        ]);
        expect(executeGroup(finder, root, files, context, pathLiteral, 0).found.map((hit) => hit.text)).toEqual([
            "C:\\dir\\123.md opened",
        ]);
        const pattern = finder.calls.multiGrep[0]!.patterns.join("\n");
        expect(pattern).toContain("a.*b");
        expect(finder.calls.multiGrep.every((call) => call.smartCase === false)).toBe(true);
    });
});

describe("planner fallback", () => {
    it("returns one deterministic global literal fallback and never marks it valid", async () => {
        const question = "Pi 的 finalizeResponse 与 input_tokens 如何换算";
        const result = await resolvePlan("SYSTEM", question, context, async () => ({
            content: "not json",
            usage: { input_tokens: 7, secret: "SHOULD-NOT-LEAK" },
            latencyMs: 12,
            error: null,
        }));
        expect(result.valid).toBe(false);
        expect(result.fallback).toBe(true);
        expect(result.error).toContain("not strict JSON");
        expect(result.usage).toEqual({ prompt_tokens: 7 });
        expect(result.groups).toHaveLength(1);
        const group = result.groups[0] as LiteralGroup;
        expect(group.mode).toBe("multiGrep_literal");
        expect(group.projects).toEqual([]);
        expect(group.categories).toEqual([]);
        expect(group.keywords).toContain("finalizeResponse");
        expect(group.keywords).toContain("input_tokens");
        const extracted = extractQuestion(question).terms;
        expect(group.keywords.every((term) => extracted.includes(term))).toBe(true);
    });

    it("returns an explicit failure without a fallback when the question has no usable keywords", async () => {
        const result = await resolvePlan("SYSTEM", "how", context, async () => ({
            content: "not json",
            usage: null,
            latencyMs: 1,
            error: null,
        }));
        expect(result.valid).toBe(false);
        expect(result.fallback).toBe(false);
        expect(result.error).toContain("not strict JSON");
        expect(result.groups).toEqual([]);
    });

    it("falls back on transport failure and planner-reply errors without retrying", async () => {
        let calls = 0;
        const thrown = await resolvePlan("SYSTEM", "query", context, async () => {
            calls += 1;
            throw new Error("planner unavailable at http://127.0.0.1:8080/secret-path");
        });
        expect(thrown.valid).toBe(false);
        expect(thrown.fallback).toBe(true);
        expect(thrown.error).toBe("planner output failed the plan contract");
        expect(thrown.error).not.toContain("secret-path");
        const replied = await resolvePlan("SYSTEM", "query", context, async () => {
            calls += 1;
            return { content: null, usage: null, latencyMs: 3, error: "timeout after 12s on /v1/chat" };
        });
        expect(replied.valid).toBe(false);
        expect(replied.error).toBe("planner reply is unusable");
        expect(replied.error).not.toContain("timeout");
        expect(replied.latencyMs).toBe(3);
        expect(calls).toBe(2);
    });

    it("keeps only the program-defined planner error codes in diagnostics", async () => {
        const result = await resolvePlan("SYSTEM", "q", context, async () => ({
            content: null,
            usage: null,
            latencyMs: 4,
            error: "planner transport failed",
        }));
        expect(result.error).toBe("planner transport failed");
    });

    it("maps transport failures to fixed codes without request or reply text", async () => {
        const request = plannerRequest("q", context, "SYSTEM");
        const failed = await callPlanner(
            async () => new Response("upstream boom for /v1/chat/completions", { status: 500 }),
            "sk-test-secret",
            request,
        );
        expect(failed.error).toBe("planner transport failed");
        const thrown = await callPlanner(
            async () => {
                throw new Error("ECONNREFUSED 127.0.0.1:8080");
            },
            "sk-test-secret",
            request,
        );
        expect(thrown.error).toBe("planner transport failed");
        const envelope = await callPlanner(
            async () => new Response("not json", { status: 200 }),
            "sk-test-secret",
            request,
        );
        expect(envelope.error).toBe("planner reply envelope is not JSON");
    });

    it("retains bounded structured 502 diagnostics through validation", async () => {
        const report = await validatePlannerQuestions("SYSTEM", validationQuestions(1), context, (request) =>
            callPlanner(async () => new Response(JSON.stringify({
                error: { type: "validation_error", message: "structured output validation failed" },
                extra: "do not retain",
            }), { status: 502 }), "secret", request), "secret");
        expect(report.rows[0]).toMatchObject({
            httpStatus: 502, errorType: "validation_error", errorMessage: "structured output validation failed",
            plannerValid: false, error: "planner transport failed", output: null,
        });
        expect(JSON.stringify(report)).not.toContain("do not retain");
    });

    it("drops malformed and non-string HTTP error details", async () => {
        for (const body of ["not JSON secret", "{", JSON.stringify({ error: { type: 42, message: { secret: "hidden" } } })]) {
            const reply = await callPlanner(async () => new Response(body, { status: 502 }), "secret", plannerRequest("q", context, "SYSTEM"));
            expect(reply).toMatchObject({ httpStatus: 502, errorType: null, errorMessage: null, error: "planner transport failed" });
            expect(JSON.stringify(reply)).not.toContain("secret");
        }
    });

    it("redacts the exact key and Bearer credentials before bounding HTTP diagnostics", async () => {
        const key = "key.with+symbols";
        const reply = await callPlanner(async () => new Response(JSON.stringify({ error: {
            type: `type ${key} Bearer another-token`,
            message: `${key} bearer abc.def-123 ${"x".repeat(1200)}`,
        } }), { status: 502 }), key, plannerRequest("q", context, "SYSTEM"));
        expect(reply.errorType).toBe("type [redacted] Bearer [redacted]");
        expect(reply.errorMessage).toStartWith("[redacted] Bearer [redacted] ");
        expect(reply.errorMessage?.length).toBe(1000);
        expect(JSON.stringify(reply)).not.toContain(key);
        expect(JSON.stringify(reply)).not.toContain("abc.def-123");
    });

    it("sanitizes usage for a valid plan", async () => {
        const result = await resolvePlan("SYSTEM", "alpha", context, async () => ({
            content: planWith([literalGroup()]),
            usage: { input_tokens: 4, output_tokens: 2, extra: "SHOULD-NOT-LEAK" },
            latencyMs: 9,
            error: null,
        }));
        expect(result.valid).toBe(true);
        expect(result.fallback).toBe(false);
        expect(result.usage).toEqual({ prompt_tokens: 4, completion_tokens: 2 });
    });

    it("preserves only valid cached token counts through successful and failed planner calls", async () => {
        const usage = {
            input_tokens: 10, output_tokens: 5, total_tokens: 15,
            input_tokens_details: { cached_tokens: 8, secret: "SHOULD-NOT-LEAK" },
            extra: "SHOULD-NOT-LEAK",
        };
        for (const status of ["completed", "incomplete"]) {
            const result = await resolvePlan("SYSTEM", "alpha", context, (request) =>
                callPlanner(
                    async () => responsesEnvelope(request.model, planWith([literalGroup()]), { status, usage }),
                    "key",
                    request,
                ),
            );
            expect(result.valid).toBe(status === "completed");
            expect(result.usage).toEqual({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cached_tokens: 8 });
        }
    });

    it("ignores invalid cached token counts and accepts zero without totals", async () => {
        for (const cached of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, "8", null]) {
            const result = await resolvePlan("SYSTEM", "alpha", context, async () => ({
                content: planWith([literalGroup()]),
                usage: { input_tokens: 4, input_tokens_details: { cached_tokens: cached } },
                latencyMs: 1,
                error: null,
            }));
            expect(result.usage).toEqual({ prompt_tokens: 4 });
        }
        const result = await resolvePlan("SYSTEM", "alpha", context, async () => ({
            content: planWith([literalGroup()]),
            usage: { input_tokens_details: { cached_tokens: 0 } },
            latencyMs: 1,
            error: null,
        }));
        expect(result.usage).toEqual({ cached_tokens: 0 });
    });

    it("normalizes every usage token count to a nonnegative safe integer and keeps zero", async () => {
        const zero = await resolvePlan("SYSTEM", "alpha", context, async () => ({
            content: planWith([literalGroup()]),
            usage: {
                input_tokens: 0,
                output_tokens: 0,
                total_tokens: 0,
                input_tokens_details: { cached_tokens: 0 },
            },
            latencyMs: 1,
            error: null,
        }));
        expect(zero.usage).toEqual({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cached_tokens: 0 });
        const invalid = await resolvePlan("SYSTEM", "alpha", context, async () => ({
            content: planWith([literalGroup()]),
            usage: {
                input_tokens: -1,
                output_tokens: 1.5,
                total_tokens: Number.MAX_SAFE_INTEGER + 1,
                input_tokens_details: { cached_tokens: Infinity },
            },
            latencyMs: 1,
            error: null,
        }));
        expect(invalid.usage).toBeNull();
        const mixed = await resolvePlan("SYSTEM", "alpha", context, async () => ({
            content: planWith([literalGroup()]),
            usage: {
                input_tokens: 4,
                output_tokens: -2,
                total_tokens: 3.5,
                input_tokens_details: { cached_tokens: -8 },
            },
            latencyMs: 1,
            error: null,
        }));
        expect(mixed.usage).toEqual({ prompt_tokens: 4 });
    });

    it("rejects a valid-shaped reply that reflects the current API key", async () => {
        const secret = "sk-reflected-secret";
        const result = await resolvePlan(
            "SYSTEM",
            "alpha",
            context,
            async () => ({
                content: planWith([literalGroup({ keywords: [secret] })]),
                usage: null,
                latencyMs: 5,
                error: null,
            }),
            secret,
        );
        expect(result.valid).toBe(false);
        expect(result.fallback).toBe(true);
        expect(result.error).toBe("planner reply reflected the current API key");
        expect(result.error).not.toContain(secret);
        expect(JSON.stringify(result.groups)).not.toContain(secret);
    });

    it("rejects an invalid-shaped reply whose error text would carry the current API key", async () => {
        const secret = "sk-reflected-secret";
        const result = await resolvePlan(
            "SYSTEM",
            "alpha",
            context,
            async () => ({
                content: planWith([literalGroup({ projects: [secret] })]),
                usage: null,
                latencyMs: 5,
                error: null,
            }),
            secret,
        );
        expect(result.valid).toBe(false);
        expect(result.error).toBe("planner reply reflected the current API key");
        expect(result.error).not.toContain(secret);
        expect(JSON.stringify(result.groups)).not.toContain(secret);
    });
});

function validationQuestions(count: number): Question[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `q${String(index + 1).padStart(2, "0")}`,
        split: "development",
        case: [],
        query: `question ${index + 1}`,
        noHit: true,
        gold: [],
    }));
}

describe("bounded planner repairs", () => {
    it("traces safe available output only when enabled", async () => {
        const previous = process.env.MAGIC_CONTEXT_SEARCH_TRACE;
        const logged = spyOn(logger, "log").mockImplementation(() => {});
        const valid = planWith([literalGroup()]);
        const request = plannerRequest("q", context, "SYSTEM");
        const reply = (content: string) => ({ content, usage: null, latencyMs: 1, error: null });
        try {
            delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            await callPlannerWithRepair(request, context, async () => reply(valid));
            process.env.MAGIC_CONTEXT_SEARCH_TRACE = "1";
            let attempt = 0;
            await callPlannerWithRepair(request, context, async () => reply(++attempt === 1 ? "invalid JSON Bearer other-credential" : valid));
            await callPlannerWithRepair(request, context, async () => reply("reflected-secret"), "reflected-secret");
            expect(logged.mock.calls).toEqual([
                ["wiki_recall.output", { output: "invalid JSON Bearer [redacted]", attempt: 1 }],
                ["wiki_recall.output", { output: valid, attempt: 2 }],
            ]);
        } finally {
            logged.mockRestore();
            if (previous === undefined) delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            else process.env.MAGIC_CONTEXT_SEARCH_TRACE = previous;
        }
    });
    it("repairs a schema 502 using the resource and preserves the request prefix", async () => {
        const key = "sk-test-secret";
        const request = plannerRequest("original question", "ontology bytes\n", "SYSTEM");
        const sent: PlannerRequest[] = [];
        const report = await callPlannerWithRepair(request, context, (next) => callPlanner(async (_url, init) => {
            sent.push(JSON.parse(String(init?.body)) as PlannerRequest);
            if (sent.length === 1) return new Response(JSON.stringify({ error: {
                type: "validation_error",
                message: `model output failed the JSON Schema at /: the answer is not a JSON object ${key} Bearer credential INVALID-OUTPUT`,
            } }), { status: 502 });
            return responsesEnvelope(PLANNER_MODEL, planWith([literalGroup()]));
        }, key, next), key);

        expect(sent).toHaveLength(2);
        expect(sent[0]).toEqual(request);
        expect(JSON.stringify(sent[1]!.input.slice(0, 2))).toBe(JSON.stringify(sent[0]!.input));
        expect(sent[1]!.input[2]).toEqual({
            type: "message", role: "user",
            content: readFileSync(PLANNER_REPAIR_PATH, "utf8").replace("{error}", "model output failed the JSON Schema at /: the answer is not a JSON object"),
        });
        expect({ ...sent[1], input: sent[0]!.input }).toEqual(sent[0]);
        expect(sent[1]!.strata_prefix).toEqual({ messages: 2 });
        expect(JSON.stringify(sent[1])).not.toContain("INVALID-OUTPUT");
        expect(JSON.stringify(sent[1])).not.toContain("previous_response_id");
        expect(report).toMatchObject({ firstPassValid: false, valid: true, retryCount: 1, totalAttempts: 2 });
        expect(report.attempts[0]).toMatchObject({ attempt: 1, plannerValid: false, httpStatus: 502, errorType: "validation_error", usage: null });
        expect(report.attempts[0]!.errorMessage).toBe("model output failed the JSON Schema at /: the answer is not a JSON object [redacted] Bearer [redacted] INVALID-OUTPUT");
        expect(report.attempts[1]).toMatchObject({ attempt: 2, plannerValid: true, httpStatus: 200, responseStatus: "completed", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cached_tokens: 7 } });
        expect(report.attempts.every((attempt) => typeof attempt.latencyMs === "number")).toBe(true);
        expect(JSON.stringify(report)).not.toContain(key);
        expect(JSON.stringify(report)).not.toContain("Bearer credential");
    });

    it("stops after two repairs and uses only the latest local error", async () => {
        const sent: PlannerRequest[] = [];
        const outputs = ["INVALID-OUTPUT", planWith([literalGroup({ projects: ["invented"] })]), "still not JSON"];
        const result = await callPlannerWithRepair(plannerRequest("q", context, "SYSTEM"), context, async (request) => {
            sent.push(request);
            if (sent.length > 3) throw new Error("fourth request");
            return { content: outputs[sent.length - 1]!, usage: { input_tokens: sent.length }, latencyMs: sent.length, error: null, httpStatus: 200, responseStatus: "completed" };
        });
        expect(sent).toHaveLength(3);
        expect(result).toMatchObject({ firstPassValid: false, valid: false, totalAttempts: 3, retryCount: 2, groups: null });
        expect(result.attempts.map((attempt) => attempt.attempt)).toEqual([1, 2, 3]);
        expect(result.attempts.map((attempt) => attempt.usage)).toEqual([{ prompt_tokens: 1 }, { prompt_tokens: 2 }, { prompt_tokens: 3 }]);
        expect(result.attempts.map((attempt) => attempt.error)).toEqual([
            "planner output is not strict JSON", "planner group 1.projects contains an unknown id", "planner output is not strict JSON",
        ]);
        const template = readFileSync(PLANNER_REPAIR_PATH, "utf8");
        expect(sent[1]!.input[2]!.content).toBe(template.replace("{error}", result.attempts[0]!.error!));
        expect(sent[2]!.input[2]!.content).toBe(template.replace("{error}", result.attempts[1]!.error!));
        expect(sent[1]!.input).toHaveLength(3);
        expect(sent[2]!.input).toHaveLength(3);
        expect(JSON.stringify(sent[2]!.input.slice(0, 2))).toBe(JSON.stringify(sent[0]!.input));
        expect({ ...sent[2], input: sent[0]!.input }).toEqual(sent[0]);
        expect(JSON.stringify(sent[2])).not.toContain("INVALID-OUTPUT");
        expect(JSON.stringify(sent[2])).not.toContain("invented");
    });

    it("stops immediately for a valid first plan and repairs a local parser failure", async () => {
        let calls = 0;
        const first = await validatePlan("SYSTEM", "q", context, async () => {
            calls += 1;
            return { content: planWith([literalGroup()]), usage: null, latencyMs: 1, error: null };
        });
        expect(calls).toBe(1);
        expect(first).toMatchObject({ firstPassValid: true, valid: true, totalAttempts: 1, retryCount: 0 });
        calls = 0;
        const repaired = await validatePlan("SYSTEM", "q", context, async () => {
            calls += 1;
            return { content: calls === 1 ? planWith([literalGroup({ must_keywords: ["absent"] })]) : planWith([literalGroup()]), usage: { input_tokens: calls }, latencyMs: calls, error: null };
        });
        expect(calls).toBe(2);
        expect(repaired).toMatchObject({ firstPassValid: false, valid: true, totalAttempts: 2, retryCount: 1 });
        expect(repaired.attempts[0]!.error).toContain("subset of keywords");
    });

    it("repairs JSON parse, missing output, and incomplete responses", async () => {
        const replies = [
            () => new Response("truncated JSON", { status: 200 }),
            () => responsesEnvelope(PLANNER_MODEL, null),
            () => responsesEnvelope(PLANNER_MODEL, null, { status: "incomplete" }),
            () => responsesEnvelope(PLANNER_MODEL, '{"queries":'),
        ];
        for (const bad of replies) {
            let calls = 0;
            const result = await validatePlan("SYSTEM", "q", context, (request) => callPlanner(async () => {
                calls += 1;
                return calls === 1 ? bad() : responsesEnvelope(PLANNER_MODEL, planWith([literalGroup()]));
            }, "key", request));
            expect(result).toMatchObject({ firstPassValid: false, valid: true, totalAttempts: 2, retryCount: 1 });
            expect(calls).toBe(2);
        }
        const previous = process.env.MAGIC_CONTEXT_SEARCH_TRACE;
        const logged = spyOn(logger, "log").mockImplementation(() => {});
        const valid = planWith([literalGroup()]);
        try {
            process.env.MAGIC_CONTEXT_SEARCH_TRACE = "1";
            let calls = 0;
            const result = await validatePlan("SYSTEM", "q", context, (request) => callPlanner(async () => {
                calls += 1;
                return calls === 1
                    ? responsesEnvelope(PLANNER_MODEL, "partial Bearer other-credential", { status: "incomplete" })
                    : responsesEnvelope(PLANNER_MODEL, valid);
            }, "provider-secret", request), "provider-secret");
            expect(result).toMatchObject({ valid: true, totalAttempts: 2, retryCount: 1 });
            expect(result.attempts[0]).toMatchObject({ output: null, error: "planner reply did not finish normally" });
            expect(logged.mock.calls).toEqual([
                ["wiki_recall.output", { output: "partial Bearer [redacted]", attempt: 1 }],
                ["wiki_recall.output", { output: valid, attempt: 2 }],
            ]);
            logged.mockClear();
            calls = 0;
            await validatePlan("SYSTEM", "q", context, (request) => callPlanner(async () => {
                calls += 1;
                return calls === 1
                    ? responsesEnvelope(PLANNER_MODEL, "partial provider-secret", { status: "incomplete" })
                    : responsesEnvelope(PLANNER_MODEL, valid);
            }, "provider-secret", request), "provider-secret");
            expect(logged.mock.calls).toEqual([["wiki_recall.output", { output: valid, attempt: 2 }]]);
        } finally {
            logged.mockRestore();
            if (previous === undefined) delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            else process.env.MAGIC_CONTEXT_SEARCH_TRACE = previous;
        }
    });

    it("never repairs network, timeout, non-schema HTTP, wrong model, or unexpected statuses", async () => {
        const cases: (() => Promise<Response>)[] = [
            async () => { throw new Error("network failure"); },
            async () => { throw new DOMException("timed out", "TimeoutError"); },
            async () => new Response(JSON.stringify({ error: { message: "different validation error" } }), { status: 502 }),
            async () => new Response(JSON.stringify({ error: { message: "not an error: model output failed the JSON Schema" } }), { status: 502 }),
            async () => new Response(JSON.stringify({ error: { message: "model output failed the JSON Schema" } }), { status: 503 }),
            async () => responsesEnvelope("wrong-model", planWith([literalGroup()])),
            async () => responsesEnvelope(PLANNER_MODEL, null, { status: "failed" }),
            async () => responsesEnvelope(PLANNER_MODEL, null, { status: "cancelled" }),
            async () => responsesEnvelope(PLANNER_MODEL, null, { status: "in_progress" }),
            async () => new Response(JSON.stringify({ status: "completed", output: [] }), { status: 200 }),
            async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error("body read failed")); } }), { status: 200 }),
        ];
        for (const bad of cases) {
            let calls = 0;
            const result = await validatePlan("SYSTEM", "q", context, (request) => callPlanner(async () => {
                calls += 1;
                return bad();
            }, "key", request));
            expect(calls).toBe(1);
            expect(result).toMatchObject({ firstPassValid: false, valid: false, totalAttempts: 1, retryCount: 0 });
        }
    });

    it("counts selected questions and preserves each attempt's sanitized output, error and usage", async () => {
        const questions = validationQuestions(20);
        const report = await validatePlannerQuestions("SYSTEM", [questions[4]!, questions[19]!], context, async (request) => {
            const second = request.input.length === 3;
            return {
                content: request.input[1]!.content === "question 5" && !second ? "bad JSON" : planWith([literalGroup()]),
                usage: { input_tokens: second ? 22 : 11, input_tokens_details: { cached_tokens: second ? 8 : 2 }, secret: "HIDDEN" },
                latencyMs: second ? 9 : 4, error: null, httpStatus: 200, responseStatus: "completed",
            };
        }, null, context, [5, 20]);
        expect(report).toMatchObject({ attempted: 2, totalRequests: 3, firstPassValid: 1, valid: 2, retryCount: 1, failed: 0 });
        expect(report.rows.map((row) => row.questionNumber)).toEqual([5, 20]);
        expect(report.rows[0]).toMatchObject({ questionId: "q05", firstPassValid: false, plannerValid: true, retryCount: 1, totalAttempts: 2 });
        expect(report.rows[0]!.attempts).toMatchObject([
            { attempt: 1, plannerValid: false, output: "bad JSON", error: "planner output is not strict JSON", usage: { prompt_tokens: 11, cached_tokens: 2 }, latencyMs: 4, httpStatus: 200 },
            { attempt: 2, plannerValid: true, output: planWith([literalGroup()]), error: null, usage: { prompt_tokens: 22, cached_tokens: 8 }, latencyMs: 9, httpStatus: 200 },
        ]);
        expect(report.rows[1]).toMatchObject({ firstPassValid: true, plannerValid: true, retryCount: 0, totalAttempts: 1 });
        expect(JSON.stringify(report)).not.toContain("HIDDEN");
    });
});

describe("planner-only validity seam", () => {
    it("runs one pass over the frozen twenty questions with one planner call each and no fallback", async () => {
        const questions = validationQuestions(20);
        const calls: string[] = [];
        const planner: PlannerCall = async (request) => {
            calls.push(request.input[1]!.content);
            return {
                content: planWith([literalGroup()]),
                usage: {
                    input_tokens: 3,
                    output_tokens: 4,
                    total_tokens: 7,
                    input_tokens_details: { cached_tokens: 2 },
                },
                latencyMs: 12,
                error: null,
                httpStatus: 200,
                responseStatus: "completed",
            };
        };
        const report = await validatePlannerQuestions("SYSTEM", questions, context, planner);
        expect(calls).toHaveLength(20);
        expect(report.attempted).toBe(20);
        expect(report.totalRequests).toBe(20);
        expect(report.firstPassValid).toBe(20);
        expect(report.retryCount).toBe(0);
        expect(report.valid).toBe(20);
        expect(report.failed).toBe(0);
        expect(report.failures).toEqual({});
        expect(report.stopped).toBeNull();
        expect(report.rows).toHaveLength(20);
        expect(report.rows[0]).toMatchObject({ pass: 1, questionId: "q01", plannerValid: true, error: null });
        expect(report.rows[19]).toMatchObject({ pass: 1, questionId: "q20" });
        expect(report.rows.map((row) => row.pass)).toEqual(Array.from({ length: 20 }, () => 1));
        expect(report.rows.map((row) => row.questionNumber)).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
        expect(calls[0]).toBe("question 1");
        expect(calls[19]).toBe("question 20");
        expect(report.rows[0]!.usage).toEqual({
            prompt_tokens: 3,
            completion_tokens: 4,
            total_tokens: 7,
            cached_tokens: 2,
        });
        expect(report.rows[0]!.responseStatus).toBe("completed");
        expect(report.rows[0]!.output).toBe(planWith([literalGroup()]));
    });

    it("preserves selected frozen question numbers and order", async () => {
        const numbers = [4, 5, 7, 12, 17];
        const all = validationQuestions(20);
        const calls: string[] = [];
        const planner: PlannerCall = async (request) => {
            calls.push(request.input[1]!.content);
            return { content: planWith([literalGroup()]), usage: null, latencyMs: 1, error: null, httpStatus: 200, responseStatus: "completed" };
        };
        const report = await validatePlannerQuestions("SYSTEM", numbers.map((number) => all[number - 1]!), context, planner, null, context, numbers);
        expect(report.rows.map((row) => row.questionNumber)).toEqual(numbers);
        expect(report.rows.map((row) => row.questionId)).toEqual(numbers.map((number) => all[number - 1]!.id));
        expect(calls).toEqual(numbers.map((number) => `question ${number}`));
        expect(report.attempted).toBe(5);
    });

    it("never substitutes a fallback plan after exhausting two corrections", async () => {
        let calls = 0;
        const result = await validatePlan("SYSTEM", "alpha", context, async () => {
            calls += 1;
            return {
                content: "not JSON",
                usage: { input_tokens: 2 },
                latencyMs: 5,
                error: null,
                httpStatus: 200,
                responseStatus: "completed",
            };
        });
        expect(calls).toBe(3);
        expect(result.firstPassValid).toBe(false);
        expect(result.retryCount).toBe(2);
        expect(result.totalAttempts).toBe(3);
        expect(result.valid).toBe(false);
        expect(result.groups).toBeNull();
        expect(result.error).toBe("planner output is not strict JSON");
        expect(result.content).toBe("not JSON");
        expect(result.usage).toEqual({ prompt_tokens: 2 });
        expect(result.httpStatus).toBe(200);
        expect(result.responseStatus).toBe("completed");
    });

    it("runs all twenty questions after arbitrary first-five failures", async () => {
        let calls = 0;
        const errors = [
            "planner transport failed",
            "planner reply envelope is not JSON",
            "planner reply came from an unexpected model",
            "planner reply has no message content",
            "planner transport failed",
        ];
        const planner: PlannerCall = async (request) => {
            calls += 1;
            const index = Number(request.input[1]!.content.split(" ")[1]) - 1;
            if (index < 5) return {
                content: index === 3 ? "raw output" : null,
                usage: { input_tokens: index + 1 },
                latencyMs: 1,
                error: errors[index]!,
                httpStatus: index === 0 || index === 4 ? 502 : 200,
                responseStatus: index === 2 ? "incomplete" : null,
            };
            return {
                content: planWith([literalGroup()]),
                usage: null,
                latencyMs: 1,
                error: null,
                httpStatus: 200,
                responseStatus: "completed",
            };
        };
        const report = await validatePlannerQuestions("SYSTEM", validationQuestions(20), context, planner);
        expect(calls).toBe(22);
        expect(report.attempted).toBe(20);
        expect(report.totalRequests).toBe(22);
        expect(report.valid).toBe(15);
        expect(report.failed).toBe(5);
        expect(report.rows.slice(0, 5).map((row) => row.error)).toEqual(errors);
        expect(report.rows[0]).toMatchObject({ httpStatus: 502, usage: { prompt_tokens: 1 } });
        expect(report.rows[2]).toMatchObject({ responseStatus: "incomplete", error: "planner reply came from an unexpected model", usage: { prompt_tokens: 3 } });
        expect(report.rows[3]!.output).toBe("raw output");
        expect(report.rows[19]!.questionId).toBe("q20");
        expect(report.stopped).toBeNull();
    });

    it("keeps an incomplete first five after repairs and runs all twenty questions", async () => {
        let calls = 0;
        const planner: PlannerCall = async (request) => {
            calls += 1;
            if (Number(request.input[1]!.content.split(" ")[1]) <= 5) {
                return {
                    content: null,
                    usage: null,
                    latencyMs: 1,
                    error: "planner reply did not finish normally",
                    httpStatus: 200,
                    responseStatus: "incomplete",
                };
            }
            return {
                content: planWith([literalGroup()]),
                usage: null,
                latencyMs: 1,
                error: null,
                httpStatus: 200,
                responseStatus: "completed",
            };
        };
        const report = await validatePlannerQuestions("SYSTEM", validationQuestions(20), context, planner);
        expect(calls).toBe(30);
        expect(report.attempted).toBe(20);
        expect(report.totalRequests).toBe(30);
        expect(report.valid).toBe(15);
        expect(report.failed).toBe(5);
        expect(report.failures).toEqual({ "planner reply did not finish normally": 5 });
        expect(report.stopped).toBeNull();
        expect(report.rows.slice(0, 5).every((row) => row.responseStatus === "incomplete")).toBe(true);
    });

    it("keeps running for plan-contract failures and counts each exact class", async () => {
        const planner: PlannerCall = async (request) => ({
            content: request.input[1]!.content === "question 1" ? "not JSON" : planWith([literalGroup()]),
            usage: null,
            latencyMs: 1,
            error: null,
            httpStatus: 200,
            responseStatus: "completed",
        });
        const report = await validatePlannerQuestions("SYSTEM", validationQuestions(20), context, planner);
        expect(report.attempted).toBe(20);
        expect(report.totalRequests).toBe(22);
        expect(report.valid).toBe(19);
        expect(report.failed).toBe(1);
        expect(report.failures).toEqual({ "planner output is not strict JSON": 1 });
        expect(report.stopped).toBeNull();
        expect(report.rows.filter((row) => row.plannerValid).every((row) => row.error === null)).toBe(true);
        expect(
            report.rows
                .filter((row) => !row.plannerValid)
                .every((row) => row.error === "planner output is not strict JSON"),
        ).toBe(true);
    });
});

describe("literal retrieval", () => {
    it("searches JSON-escaped literal pages separately and loads the complete shard text", () => {
        const root = temp();
        const rows = segments([
            `he said "quoted" and C:\\tmp\\a path 中文标记`,
            "plain",
            "second 中文标记 record",
        ]);
        const files = [corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", rows)];
        const finder = fakeFinder(root, files);
        const group = literalGroup({ keywords: ['"quoted"', "C:\\tmp\\a", "中文标记"] });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution.found.map((hit) => hit.text)).toEqual([rows[0]!.text, rows[2]!.text]);
        expect(execution.found[0]!.byte_start).toBe(0);
        expect(execution.found[0]!.byte_end).toBe(rows[0]!.byte_end);
        expect(finder.calls.multiGrep[0]!.patterns).toContain('\\"quoted\\"');
        expect(finder.calls.multiGrep[1]!.patterns).toContain("C:\\\\tmp\\\\a");
        expect(finder.calls.multiGrep.every((call) => call.cursor !== undefined)).toBe(true);
        expect(finder.calls.multiGrep.length).toBeGreaterThan(1);
        expect(finder.calls.multiGrep.every((call) => call.patterns.length === 1)).toBe(true);
    });

    it("unions single-pattern results when combined OR omits a gold document", () => {
        const root = temp();
        const shared = segments(["alpha beta shared", "alpha only"]);
        const goldRows = segments(["beta gold"]);
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", shared),
            corpusFile(root, "pi", "agent/pi/b.md", "pi/b.md.jsonl", goldRows),
            corpusFile(root, "pi", "agent/pi/c.md", "pi/c.md.jsonl", goldRows),
        ];
        const finder = fakeFinder(root, files);
        const multiGrep = finder.multiGrep;
        // Model the combined-OR omission while single-pattern responses stay complete.
        finder.multiGrep = (options) =>
            options.patterns.length > 1
                ? { ok: true, value: { items: [{ relativePath: "pi/a.md.jsonl", lineNumber: 1 }], nextCursor: null } }
                : multiGrep(options);
        const group = literalGroup({ keywords: ["alpha", "beta"] });
        const execution = executeGroup(finder, root, files, context, group, 3);
        expect(execution.found).toEqual([
            { source_path: "agent/pi/a.md", ...shared[0]! },
            { source_path: "agent/pi/a.md", ...shared[1]! },
            { source_path: "agent/pi/b.md", ...goldRows[0]! },
            { source_path: "agent/pi/c.md", ...goldRows[0]! },
        ]);
        expect(execution).toMatchObject({
            index: 3,
            scope: null,
            scopedCount: null,
            globalFallback: false,
            resultCount: 4,
            pathDocuments: [],
        });
        expect(finder.calls.multiGrep.filter((call) => call.cursor === null).map((call) => call.patterns)).toEqual([
            ["alpha"],
            ["beta"],
        ]);
    });

    it("deduplicates must-filtered scoped patterns before the existing fallback threshold", () => {
        const root = temp();
        const piRows = segments([
            "alpha beta one",
            "alpha beta two",
            "alpha beta three",
            "alpha beta four",
            "beta gamma excluded",
        ]);
        const routerRows = segments(["alpha beta outside", "beta only excluded"]);
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", piRows),
            corpusFile(root, "9router", "infra/9router/b.md", "9router/b.md.jsonl", routerRows),
        ];
        const finder = fakeFinder(root, files);
        const group = literalGroup({
            projects: ["pi"],
            keywords: ["alpha", "beta", "gamma"],
            must_keywords: ["alpha"],
        });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution).toMatchObject({
            scope: ["agent/pi/a.md"],
            scopedCount: 4,
            globalFallback: true,
            resultCount: 5,
        });
        expect(execution.found.map((hit) => hit.text)).toEqual([
            ...piRows.slice(0, 4).map((row) => row.text),
            routerRows[0]!.text,
        ]);
        expect(
            finder.calls.multiGrep.filter((call) => call.cursor === null).map((call) => [call.patterns, call.constraints]),
        ).toEqual([
            [["alpha"], "/pi/"],
            [["beta"], "/pi/"],
            [["gamma"], "/pi/"],
            [["alpha"], "*.jsonl"],
            [["beta"], "*.jsonl"],
            [["gamma"], "*.jsonl"],
        ]);
    });

    it("keeps category and path scope when the union has five required-term hits", () => {
        const root = temp();
        const piA = segments(["alpha beta 1", "alpha beta 2", "alpha beta 3", "beta excluded"]);
        const piB = segments(["alpha beta 4", "alpha beta 5"]);
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", piA),
            corpusFile(root, "pi", "agent/pi/b.md", "pi/b.md.jsonl", piB),
            corpusFile(root, "9router", "infra/9router/c.md", "9router/c.md.jsonl", segments(["alpha beta outside"])),
        ];
        const finder = fakeFinder(root, files);
        const group = literalGroup({
            categories: ["agents"],
            keywords: ["alpha", "beta"],
            must_keywords: ["alpha"],
        });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution).toMatchObject({
            scope: ["agent/pi/a.md", "agent/pi/b.md"],
            scopedCount: 5,
            globalFallback: false,
            resultCount: 5,
        });
        expect(execution.found).toEqual([
            ...piA.slice(0, 3).map((row) => ({ source_path: "agent/pi/a.md", ...row })),
            ...piB.map((row) => ({ source_path: "agent/pi/b.md", ...row })),
        ]);
        expect(finder.calls.multiGrep.every((call) => call.constraints === "/pi/" && call.patterns.length === 1)).toBe(
            true,
        );
    });

    it("does not query empty terms and still searches a single keyword", () => {
        const root = temp();
        const rows = segments(["beta only"]);
        const files = [corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", rows)];
        const finder = fakeFinder(root, files);
        const empty = literalGroup({ keywords: [] });
        const global = executeGroup(finder, root, files, context, empty, 0);
        const scoped = executeGroup(finder, root, files, context, { ...empty, projects: ["pi"] }, 1);
        expect(global).toMatchObject({
            scope: null, scopedCount: null, globalFallback: false, resultCount: 0, found: [],
        });
        expect(scoped).toMatchObject({
            scope: ["agent/pi/a.md"], scopedCount: 0, globalFallback: false, resultCount: 0, found: [],
        });
        expect(finder.calls.multiGrep).toEqual([]);
        const singleKeyword = executeGroup(finder, root, files, context, { ...empty, keywords: ["beta"] }, 2);
        expect(singleKeyword.found).toEqual([{ source_path: "agent/pi/a.md", ...rows[0]! }]);
        expect(finder.calls.multiGrep.map((call) => call.patterns)).toEqual([["beta"]]);
    });

    it("propagates an FFF error from a later literal pattern", () => {
        const root = temp();
        const files = [corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", segments(["alpha"]))];
        const finder = fakeFinder(root, files);
        const multiGrep = finder.multiGrep;
        const patterns: string[][] = [];
        finder.multiGrep = (options) => {
            patterns.push([...options.patterns]);
            return options.patterns[0] === "beta" ? { ok: false, error: "timed out" } : multiGrep(options);
        };
        expect(() => executeGroup(finder, root, files, context, literalGroup({ keywords: ["alpha", "beta"] }), 0))
            .toThrow("FFF multiGrep failed (*.jsonl): timed out");
        expect(patterns).toEqual([["alpha"], ["beta"]]);
    });

    it("requires every must term across literal hits", () => {
        const root = temp();
        const rows = segments(["alpha must beta", "alpha only", "gamma beta soft", "delta"]);
        const files = [corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", rows)];
        const finder = fakeFinder(root, files);
        const group = literalGroup({ keywords: ["alpha", "beta", "gamma"], must_keywords: ["beta"] });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution.found.map((hit) => hit.text)).toEqual(["alpha must beta", "gamma beta soft"]);
    });

    it("keeps the AND between two real must keywords across two records", () => {
        const root = temp();
        const rows = segments(["alpha and beta together", "alpha alone", "beta alone", "neither"]);
        const files = [corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", rows)];
        const finder = fakeFinder(root, files);
        const group = literalGroup({
            keywords: ["alpha", "beta"],
            must_keywords: ["alpha", "beta"],
            });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution.found.map((hit) => hit.text)).toEqual(["alpha and beta together"]);
    });

    it("orders by exact-keyword coverage, then source/offset", () => {
        const root = temp();
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", segments(["alpha beta", "alpha"])),
            corpusFile(root, "9router", "infra/9router/b.md", "9router/b.md.jsonl", segments(["alpha beta gamma"])),
        ];
        const finder = fakeFinder(root, files);
        const group = literalGroup({ keywords: ["alpha", "beta", "gamma"] });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution.found.map((hit) => `${hit.source_path}:${hit.byte_start}`)).toEqual([
            "infra/9router/b.md:0",
            "agent/pi/a.md:0",
            "agent/pi/a.md:10",
        ]);
    });

    it("falls back to the global corpus when a nonempty scope yields fewer than five hits", () => {
        const root = temp();
        const routerRows = segments(Array.from({ length: 5 }, (_, index) => `alpha ${index}`));
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", segments(["alpha"])),
            corpusFile(root, "9router", "infra/9router/b.md", "9router/b.md.jsonl", routerRows),
        ];
        const finder = fakeFinder(root, files);
        const group = literalGroup({ projects: ["pi"], keywords: ["alpha"] });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution.globalFallback).toBe(true);
        expect(execution.scopedCount).toBe(1);
        expect(execution.found).toHaveLength(6);
        expect(execution.scope).toEqual(["agent/pi/a.md"]);
    });

    it("does not fall back when the scope already yields five hits", () => {
        const root = temp();
        const files = [
            corpusFile(
                root,
                "pi",
                "agent/pi/a.md",
                "pi/a.md.jsonl",
                segments(["alpha 1", "alpha 2", "alpha 3", "alpha 4", "alpha 5"]),
            ),
            corpusFile(root, "9router", "infra/9router/b.md", "9router/b.md.jsonl", segments(["alpha 6"])),
        ];
        const finder = fakeFinder(root, files);
        const group = literalGroup({ projects: ["pi"], keywords: ["alpha"] });
        const execution = executeGroup(finder, root, files, context, group, 0);
        expect(execution.globalFallback).toBe(false);
        expect(execution.scopedCount).toBe(5);
        expect(execution.found).toHaveLength(5);
        expect(finder.calls.multiGrep.every((call) => call.constraints === "/pi/")).toBe(true);
    });
});

describe("fuzzy and path retrieval", () => {
    it("paginates fuzzy grep with the published fuzzy parameters and loads the complete record", () => {
        const root = temp();
        const long = `${"x".repeat(5000)} finalizeResponse tail`;
        const rows = segments([long, "second finalizeResponse"]);
        const files = [corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", rows)];
        const finder = fakeFinder(root, files, {
            grepResults: [
                { relativePath: "pi/a.md.jsonl", lineNumber: 1, fuzzyScore: 40 },
                { relativePath: "pi/a.md.jsonl", lineNumber: 2, fuzzyScore: 41 },
            ],
        });
        const execution = executeGroup(finder, root, files, context, fuzzyGroup(), 1);
        expect(execution.found.map((hit) => hit.text)).toEqual([long, "second finalizeResponse"]);
        expect(execution.found[0]!.text.length).toBeGreaterThan(5000);
        expect(execution.found[0]!.fuzzyScore).toBe(40);
        expect(execution.found[1]!.fuzzyScore).toBe(41);
        expect(finder.calls.grep).toHaveLength(2);
        expect(finder.calls.grep.every((call) => call.mode === "fuzzy" && call.smartCase === true)).toBe(true);
    });

    it("keeps fuzzy scope filtering with in- and out-of-scope scripted pages", () => {
        const root = temp();
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", segments(["alpha"])),
            corpusFile(root, "9router", "infra/9router/b.md", "9router/b.md.jsonl", segments(["alpha"])),
        ];
        const finder = fakeFinder(root, files, {
            grepResults: [
                { relativePath: "9router/b.md.jsonl", lineNumber: 1, fuzzyScore: 10 },
                { relativePath: "pi/a.md.jsonl", lineNumber: 1, fuzzyScore: 20 },
            ],
        });
        const execution = executeGroup(finder, root, files, context, fuzzyGroup({ projects: ["pi"] }), 0);
        expect(execution.found.map((hit) => hit.source_path)).toEqual(["agent/pi/a.md"]);
    });

    it("uses at most five path supplements, at most two records per discovered document", () => {
        const root = temp();
        const a = segments(["a0", "a1", "a2", "a3"]);
        const b = segments(["b0", "b1", "b2"]);
        const c = segments(["c0"]);
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", a),
            corpusFile(root, "9router", "infra/9router/b.md", "9router/b.md.jsonl", b),
            corpusFile(root, "pi", "agent/pi/c.md", "pi/c.md.jsonl", c),
        ];
        const finder = fakeFinder(root, files, {
            pathResults: ["pi/a.md.jsonl", "unknown/x.md.jsonl", "9router/b.md.jsonl", "pi/c.md.jsonl"],
            pathPageSize: 1,
        });
        const execution = executeGroup(finder, root, files, context, pathGroup(), 0);
        expect(execution.pathDocuments).toEqual(["agent/pi/a.md", "infra/9router/b.md", "agent/pi/c.md"]);
        expect(execution.found.map((hit) => `${hit.source_path}:${hit.byte_start}`)).toEqual([
            "agent/pi/a.md:0",
            `agent/pi/a.md:${a[1]!.byte_start}`,
            "infra/9router/b.md:0",
            `infra/9router/b.md:${b[1]!.byte_start}`,
            "agent/pi/c.md:0",
        ]);
        for (const hit of execution.found) {
            expect(typeof hit.text).toBe("string");
            expect(hit.text.length).toBeGreaterThan(0);
            expect(Number.isSafeInteger(hit.byte_start)).toBe(true);
            expect(hit.byte_end).toBeGreaterThan(hit.byte_start);
        }
        expect(finder.calls.fileSearch.length).toBeGreaterThan(1);
    });

    it("caps a single path group beyond five discovered documents", () => {
        const root = temp();
        const files = Array.from({ length: 8 }, (_, index) =>
            corpusFile(root, "pi", `agent/pi/d${index}.md`, `pi/d${index}.md.jsonl`, segments([`d${index}`])),
        );
        const finder = fakeFinder(root, files, {
            pathResults: files.map((file) => file.copy),
        });
        const execution = executeGroup(finder, root, files, context, pathGroup(), 0);
        expect(execution.found).toHaveLength(5);
        expect(execution.pathDocuments).toHaveLength(8);
    });

    it("shares ONE per-question path budget across path groups and keeps documents in scope", () => {
        const root = temp();
        const files = ["a", "b", "c", "d", "e", "f"].map((name) =>
            corpusFile(root, "pi", `agent/pi/${name}.md`, `pi/${name}.md.jsonl`, segments([name])),
        );
        const finder = fakeFinder(root, files, {
            pathResultsByQuery: {
                first: ["pi/a.md.jsonl", "pi/b.md.jsonl", "pi/c.md.jsonl", "pi/d.md.jsonl"],
                second: ["pi/e.md.jsonl", "pi/f.md.jsonl"],
            },
        });
        const budget = createPathBudget();
        const first = executeGroup(finder, root, files, context, pathGroup({ query: "first" }), 0, budget);
        const second = executeGroup(finder, root, files, context, pathGroup({ query: "second" }), 1, budget);
        expect(first.found).toHaveLength(4);
        expect(second.found).toHaveLength(1);
        expect(budget.remaining).toBe(0);
        const outOfScope = executeGroup(
            finder,
            root,
            files,
            context,
            pathGroup({ projects: ["9router"] }),
            2,
            budget,
        );
        expect(outOfScope.found).toEqual([]);
    });

    it("resolves explicit projects before categories and scopes both modes", () => {
        const root = temp();
        const files = [
            corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", segments(["alpha"])),
            corpusFile(root, "9router", "infra/9router/b.md", "9router/b.md.jsonl", segments(["alpha"])),
        ];
        expect([...resolveScope(["pi"], ["inference"], context, files)!]).toEqual(["agent/pi/a.md"]);
        expect([...resolveScope([], ["inference"], context, files)!]).toEqual(["infra/9router/b.md"]);
        expect(resolveScope([], [], context, files)).toBeNull();
        expect([...resolveScope([], ["services"], context, files)!]).toEqual([]);
        const finder = fakeFinder(root, files, {
            grepResults: [{ relativePath: "pi/a.md.jsonl", lineNumber: 1, fuzzyScore: 5 }],
            pathResults: ["pi/a.md.jsonl"],
        });
        const fuzzy = executeGroup(finder, root, files, context, fuzzyGroup({ projects: ["9router"] }), 0);
        expect(fuzzy.found).toEqual([]);
        const path = executeGroup(finder, root, files, context, pathGroup({ categories: ["inference"] }), 0);
        expect(path.found).toEqual([]);
    });
});

describe("merge", () => {
    it("merges groups round-robin in planner order", () => {
        const merged = mergeGroups([
            {
                mode: "multiGrep_literal",
                found: [found("a.md", 0, "A"), found("a.md", 10, "B"), found("a.md", 20, "C")],
            },
            { mode: "grep_fuzzy", found: [found("b.md", 0, "D", 9), found("b.md", 10, "E")] },
        ]);
        expect(merged.map((entry) => entry.text)).toEqual(["A", "D", "B", "E", "C"]);
        expect(merged[1]!.modes).toEqual(["grep_fuzzy"]);
        expect(merged[1]!.fuzzyScore).toBe(9);
    });

    it("deduplicates by exact source range, keeps provenance and drops consecutive duplicate text", () => {
        const same = found("a.md", 0, "same");
        const other1 = found("a.md", 10, "other");
        const other2 = found("a.md", 20, "other");
        const merged = mergeGroups([
            { mode: "multiGrep_literal", found: [same, other1] },
            { mode: "grep_fuzzy", found: [same, other2] },
        ]);
        expect(merged.map((entry) => entry.text)).toEqual(["same", "other"]);
        expect(merged[0]!.groups).toEqual([0, 1]);
        expect(merged[0]!.modes).toEqual(["multiGrep_literal", "grep_fuzzy"]);
        expect(merged[1]!.groups).toEqual([0]);
        expect(merged[1]!.byte_start).toBe(10);
    });

    it("caps the merged output at 30 complete shards", () => {
        const left = Array.from({ length: 40 }, (_, index) => found("a.md", index * 10, `L${index}`));
        const right = Array.from({ length: 40 }, (_, index) => found("b.md", index * 10, `R${index}`));
        const merged = mergeGroups([
            { mode: "multiGrep_literal", found: left },
            { mode: "grep_fuzzy", found: right },
        ]);
        expect(merged).toHaveLength(30);
        expect(merged[0]!.text).toBe("L0");
        expect(merged[1]!.text).toBe("R0");
        expect(merged[29]!.text).toBe("R14");
    });

    it("still fills provenance at the cap for an exact key the later group reaches", () => {
        const left = Array.from({ length: 40 }, (_, index) => found("a.md", index * 10, `L${index}`));
        const right = [
            ...Array.from({ length: 30 }, (_, index) => found("a.md", index * 10, `L${index}`, index)),
            ...Array.from({ length: 10 }, (_, index) => found("b.md", index * 10, `R${index}`)),
        ];
        const merged = mergeGroups([
            { mode: "multiGrep_literal", found: left },
            { mode: "grep_fuzzy", found: right },
        ]);
        expect(merged).toHaveLength(30);
        expect(merged[29]!.groups).toEqual([0, 1]);
        expect(merged[29]!.modes).toEqual(["multiGrep_literal", "grep_fuzzy"]);
        expect(merged[29]!.fuzzyScore).toBe(29);
        expect(merged[30]).toBeUndefined();
    });
});

describe("gold scoring", () => {
    it("scores exact gold sections, no-hit and citation text", () => {
        const root = temp();
        const rows = segments(["gold text", "other"]);
        const file = corpusFile(root, "pi", "agent/pi/a.md", "pi/a.md.jsonl", rows);
        const question: Question = {
            id: "q",
            split: "development",
            case: [],
            query: "gold",
            noHit: false,
            gold: [gold(rows, 0, "agent/pi/a.md")],
        };
        const records = new Map([["agent/pi/a.md", rows]]);
        const hit = shard("agent/pi/a.md", rows[0]!, [0], ["multiGrep_literal"]);
        expect(scoreShards(question, [hit], [file], records)).toEqual({
            recall: 1,
            allGold: true,
            noHitCorrect: null,
            citationCorrect: true,
        });
        const wrong = shard("agent/pi/a.md", { ...rows[0]!, text: "wrong" }, [0], ["multiGrep_literal"]);
        expect(scoreShards(question, [wrong], [file], records).citationCorrect).toBe(false);
        const twoGold: Question = {
            ...question,
            gold: [question.gold[0]!, gold(rows, 1, "agent/pi/a.md")],
        };
        expect(scoreShards(twoGold, [hit], [file], records).recall).toBe(0.5);
        expect(scoreShards(twoGold, [hit], [file], records).allGold).toBe(false);
        const noHit: Question = { ...question, id: "absent", noHit: true, gold: [] };
        expect(scoreShards(noHit, [], [file], records).noHitCorrect).toBe(true);
        expect(scoreShards(noHit, [hit], [file], records).noHitCorrect).toBe(false);
    });
});

describe("frozen corpus", () => {
    it("verifies the corpus digests and rejects duplicates", () => {
        const env = environment();
        expect(loadCorpus(env.paths).files).toHaveLength(2);
        const manifest = JSON.parse(readFileSync(env.paths.manifest, "utf8")) as { files: unknown[] };
        manifest.files.push(manifest.files[0]);
        write(env.paths.manifest, JSON.stringify(manifest, null, 2));
        expect(() => loadCorpus(env.paths)).toThrow("duplicate source");
    });

    it("rejects a changed corpus file", () => {
        const env = environment();
        write(join(env.paths.corpus, "pi/a.md.jsonl"), "changed\n");
        expect(() => loadCorpus(env.paths)).toThrow("digest differs");
    });

    it("hashes the manifest bytes it actually parsed", () => {
        const env = environment();
        const corpus = loadCorpus(env.paths);
        expect(corpus.manifestSha256).toBe(sha(readFileSync(env.paths.manifest, "utf8")));
    });
});

describe("run artifacts", () => {
    it("uses a repaired plan instead of fallback in the normal runner", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        let firstQuestionCalls = 0;
        const deps: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                const body = JSON.parse(String(init?.body)) as PlannerRequest;
                if (body.input[1]!.content === "alpha beta" && ++firstQuestionCalls === 1) {
                    return responsesEnvelope(body.model, "invalid first output");
                }
                return env.deps.fetch(url, init);
            },
        };
        const result = await run(env.paths, deps, { runDir: env.runDir });
        expect(firstQuestionCalls).toBe(2);
        expect(result.rows[0]).toMatchObject({ firstPassValid: false, plannerValid: true, retryCount: 1, totalAttempts: 2, planner: { valid: true, fallback: false } });
        expect(result.rows[0]!.attempts.map((attempt) => attempt.error)).toEqual(["planner output is not strict JSON", null]);
        const metadata = JSON.parse(readFileSync(join(result.runDir, "metadata.json"), "utf8")) as { plannerRequests: number; firstPassValid: number; finalValid: number; retriesUsed: number };
        expect(metadata).toMatchObject({ plannerRequests: 5, firstPassValid: 0, finalValid: 1, retriesUsed: 3 });
    });

    it("runs one finder across all groups, saves plans/usage/results and never logs raw responses", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const first = await run(env.paths, env.deps, { runDir: env.runDir });
        const firstFinder = env.finder!;
        expect(first.runDir).toBe(env.runDir);
        expect(env.opens.count).toBe(1);
        expect(firstFinder.destroyed).toBe(true);
        expect(env.fetchCalls).toHaveLength(4);
        for (const call of env.fetchCalls) {
            expect(call.init).not.toHaveProperty("redirect");
            expect(String(call.init.body)).not.toContain("sk-test-secret");
        }
        expect(firstFinder.calls.multiGrep.some((call) => call.patterns.includes("alpha"))).toBe(true);
        expect(firstFinder.calls.multiGrep.some((call) => call.patterns.includes("9router"))).toBe(true);
        expect(firstFinder.calls.multiGrep.every((call) => call.smartCase === false)).toBe(true);
        expect(firstFinder.calls.grep.some((call) => call.query === "finalizeResponse")).toBe(true);

        const runText = readFileSync(join(first.runDir, "run.json"), "utf8");
        const artifact = JSON.parse(runText) as {
            rows: {
                questionNumber: number;
                questionId: string;
                firstPassValid: boolean;
                plannerValid: boolean;
                retryCount: number;
                totalAttempts: number;
                attempts: { attempt: number; output: string | null; error: string | null; usage: unknown }[];
                planner: { valid: boolean; fallback: boolean; error: string | null; usage: unknown };
                plan: { mode: string }[];
                groups: { mode: string; resultCount: number; scopedCount: number | null; globalFallback: boolean }[];
                scopeFallbacks: number[];
                results: { modes: string[]; text: string; source_path: string }[];
                score: { recall: number | null; allGold: boolean };
            }[];
            totals: Record<string, number | null>;
        };
        expect(artifact).not.toHaveProperty("strataOperation");
        expect(artifact.rows).toHaveLength(2);
        const [valid, fallback] = artifact.rows;
        expect(valid).toMatchObject({ questionNumber: 1, questionId: "q1", firstPassValid: true, plannerValid: true, retryCount: 0, totalAttempts: 1 });
        expect(fallback).toMatchObject({ questionNumber: 2, questionId: "q2", firstPassValid: false, plannerValid: false, retryCount: 2, totalAttempts: 3 });
        expect(fallback!.attempts.map((attempt) => attempt.attempt)).toEqual([1, 2, 3]);
        expect(fallback!.attempts.every((attempt) => attempt.output === null && attempt.error === "planner output is not strict JSON")).toBe(true);
        expect(fallback!.attempts[0]!.usage).toEqual({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cached_tokens: 7 });
        expect(valid!.planner).toMatchObject({ valid: true, fallback: false, error: null });
        expect(valid!.planner.usage).toEqual({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cached_tokens: 7 });
        expect(valid!.groups).toHaveLength(2);
        expect(valid!.groups[0]).toMatchObject({
            mode: "multiGrep_literal",
            resultCount: 1,
            scopedCount: 1,
            globalFallback: true,
        });
        expect(valid!.scopeFallbacks).toEqual([0]);
        expect(valid!.results).toHaveLength(2);
        expect(valid!.results.flatMap((entry) => entry.modes)).toContain("grep_fuzzy");
        expect(valid!.score).toMatchObject({ recall: 1, allGold: true });
        expect(fallback!.planner.valid).toBe(false);
        expect(fallback!.planner.fallback).toBe(true);
        expect(fallback!.planner.error).toContain("not strict JSON");
        expect(fallback!.planner.usage).toEqual({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cached_tokens: 7 });
        expect(fallback!.plan[0]!.mode).toBe("multiGrep_literal");
        expect(fallback!.results.length).toBeGreaterThan(0);
        expect(fallback!.score.recall).toBe(1);
        expect(artifact.totals).toEqual({ prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 });

        const metadataText = readFileSync(join(first.runDir, "metadata.json"), "utf8");
        const metadata = JSON.parse(metadataText) as {
            cache: {
                namespace: string;
                used: boolean;
                frecencyDbPathSupplied: boolean;
                historyDbPathSupplied: boolean;
                reason: string;
            };
            fff: { package: string; version: string | null; surface: string };
            sourceHeads: string[];
            sourceHeadSource: string;
            manifest: { path: string; sha256: string };
            context: { path: string; sha256: string };
            prompt: { path: string; sha256: string };
            repairPrompt: { path: string; sha256: string };
            plannerRequests: number;
            firstPassValid: number;
            finalValid: number;
            retriesUsed: number;
        };
        expect(metadata).not.toHaveProperty("strataOperation");
        expect(metadata.plannerRequests).toBe(4);
        expect(metadata.firstPassValid).toBe(1);
        expect(metadata.finalValid).toBe(1);
        expect(metadata.retriesUsed).toBe(2);
        expect(metadata.repairPrompt).toEqual({ path: PLANNER_REPAIR_PATH, sha256: sha(readFileSync(PLANNER_REPAIR_PATH, "utf8")) });
        expect(metadata.cache).toMatchObject({
            namespace: "~/.cache/mc-wiki-fff/v1/",
            used: false,
            frecencyDbPathSupplied: false,
            historyDbPathSupplied: false,
        });
        expect(metadata.cache.reason).toContain("no cache-directory API");
        expect(metadata.fff).toMatchObject({ package: "@ff-labs/fff-bun" });
        expect(typeof metadata.fff.version).toBe("string");
        expect(metadata.fff.surface).toContain("multiGrep");
        expect(metadata.sourceHeads).toEqual(["a".repeat(40)]);
        expect(metadata.sourceHeadSource).toContain("manifest per-file commit fields");
        expect(metadata.manifest.sha256).toBe(sha(readFileSync(env.paths.manifest, "utf8")));
        expect(metadata.context.sha256).toBe(sha(readFileSync(env.paths.context, "utf8")));
        expect(metadata.prompt.sha256).toBe(sha(readFileSync(env.paths.prompt, "utf8")));

        for (const text of [runText, metadataText]) {
            expect(text).not.toContain("SHOULD-NOT-LEAK");
            expect(text).not.toContain("sk-test-secret");
            expect(text).not.toContain("authorization");
        }

        const secondRunDir = join(env.runDir, "second");
        const second = await run(env.paths, env.deps, { runDir: secondRunDir });
        expect(second.runDir).toBe(secondRunDir);
        expect(env.opens.count).toBe(2);
        expect(existsSync(join(env.runDir, "latest-run.txt"))).toBe(false);
    });

    it("hashes the input bytes it read even when the files change during the run", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const promptBefore = readFileSync(env.paths.prompt, "utf8");
        const contextBefore = readFileSync(env.paths.context, "utf8");
        const mutating: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                write(env.paths.prompt, JSON.stringify({ instructions: ["ROTATED PROMPT"] }));
                write(env.paths.context, JSON.stringify({ ...context, terms: [] }));
                return env.deps.fetch(url, init);
            },
        };
        const result = await run(env.paths, mutating, { runDir: env.runDir });
        const metadata = JSON.parse(readFileSync(join(result.runDir, "metadata.json"), "utf8")) as {
            prompt: { sha256: string };
            context: { sha256: string };
        };
        expect(metadata.prompt.sha256).toBe(sha(promptBefore));
        expect(metadata.context.sha256).toBe(sha(contextBefore));
    });

    it("executes only development questions and leaves holdout out of every request and artifact", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const result = await run(env.paths, env.deps, { runDir: env.runDir });
        const sentinel = "HOLDOUT_SENTINEL_9f3c";
        expect(result.rows.map((row) => row.question.id)).toEqual(["q1", "q2"]);
        expect(result.rows.every((row) => row.question.split === "development" && row.results.length > 0)).toBe(
            true,
        );
        expect(env.fetchCalls).toHaveLength(4);
        for (const call of env.fetchCalls) expect(String(call.init.body)).not.toContain(sentinel);
        const finder = env.finder!;
        expect(finder.destroyed).toBe(true);
        expect(finder.calls.multiGrep.length).toBeGreaterThan(0);
        for (const call of finder.calls.multiGrep) {
            expect(call.patterns.join("\n")).not.toContain(sentinel);
        }
        for (const call of finder.calls.grep) expect(call.query).not.toContain(sentinel);
        for (const call of finder.calls.fileSearch) expect(call.query).not.toContain(sentinel);
        const runText = readFileSync(join(result.runDir, "run.json"), "utf8");
        const metadataText = readFileSync(join(result.runDir, "metadata.json"), "utf8");
        const artifact = JSON.parse(runText) as {
            rows: { question: { id: string; split: string } }[];
        };
        expect(artifact.rows.map((row) => row.question.id)).toEqual(["q1", "q2"]);
        expect(artifact.rows.every((row) => row.question.split === "development")).toBe(true);
        for (const text of [runText, metadataText]) {
            expect(text).not.toContain(sentinel);
            expect(text).not.toContain("holdout-sentinel");
        }
        const metadata = JSON.parse(metadataText) as {
            questions: { development: number; holdoutExcluded: number };
        };
        expect(metadata.questions).toEqual({ development: 2, holdoutExcluded: 1 });
    });

    it("refuses a relabelled manifest before any request, finder or artifact", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const manifest = JSON.parse(readFileSync(env.paths.manifest, "utf8")) as {
            questions: { id: string; split: string }[];
        };
        const holdout = manifest.questions.find((question) => question.id === "holdout-sentinel")!;
        holdout.split = "development";
        write(env.paths.manifest, JSON.stringify(manifest, null, 2));
        await expect(run(env.paths, env.deps, { runDir: env.runDir })).rejects.toThrow(
            "development question projection differs",
        );
        expect(env.fetchCalls).toHaveLength(0);
        expect(env.opens.count).toBe(0);
        expect(existsSync(env.runDir)).toBe(false);
    });

    it("refuses a same-count replacement before any request, finder or artifact", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const manifest = JSON.parse(readFileSync(env.paths.manifest, "utf8")) as {
            questions: unknown[];
        };
        const replacement = {
            id: "holdout-swapped",
            split: "development",
            case: [],
            query: "swapped development question",
            noHit: true,
            gold: [],
        };
        manifest.questions = [...manifest.questions.slice(0, 1), replacement];
        write(env.paths.manifest, JSON.stringify(manifest, null, 2));
        await expect(run(env.paths, env.deps, { runDir: env.runDir })).rejects.toThrow(
            "development question projection differs",
        );
        expect(env.fetchCalls).toHaveLength(0);
        expect(env.opens.count).toBe(0);
        expect(existsSync(env.runDir)).toBe(false);
    });

    it("fails full mode before requests or artifacts when a record is missing", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const ontologyDir = join(temp(), "rebuilt");
        write(join(ontologyDir, "SCHEMA.md"), "# schema");
        await expect(
            run(env.paths, env.deps, { runDir: env.runDir, ontology: "full", ontologyDir }),
        ).rejects.toThrow("full ontology record not found");
        expect(env.fetchCalls).toHaveLength(0);
        expect(env.opens.count).toBe(0);
        expect(existsSync(env.runDir)).toBe(false);
    });

    it("sends the full ontology verbatim and records its mode and digests", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const ontologyDir = join(temp(), "rebuilt");
        const names = [...ONTOLOGY_FIXTURE_NAMES];
        const bodies = names.map((name, index) => `# ${name}\nbody ${index}\n`);
        names.forEach((name, index) => write(join(ontologyDir, name), bodies[index]!));
        const sent: string[] = [];
        const recording: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                const body = JSON.parse(String(init?.body)) as { input: { content: string }[] };
                sent.push(body.input[0]!.content);
                return env.deps.fetch(url, init);
            },
        };
        const result = await run(env.paths, recording, {
            runDir: env.runDir,
            ontology: "full",
            ontologyDir,
        });
        const expected = bodies.join("\n\n");
        expect(sent).toEqual([expected, expected, expected, expected]);
        expect(JSON.parse(String(env.fetchCalls[1]!.init.body))).toEqual(
            expectedResponsesBody(expected, "9router fallback"),
        );
        for (const content of sent) {
            expect(content).toBe(expected);
            expect(content).not.toContain('"schemaVersion"');
        }
        const metadata = JSON.parse(readFileSync(join(result.runDir, "metadata.json"), "utf8")) as {
            ontology: {
                mode: string;
                files: { path: string; sha256: string }[];
                sha256: string;
                bytes: number;
            };
            context: { sha256: string };
        };
        expect(metadata.ontology.mode).toBe("full");
        expect(metadata.ontology.files.map((file) => file.path)).toEqual(
            names.map((name) => join(ontologyDir, name)),
        );
        expect(metadata.ontology.files.map((file) => file.sha256)).toEqual(bodies.map((body) => sha(body)));
        expect(metadata.ontology.sha256).toBe(sha(expected));
        expect(metadata.ontology.bytes).toBe(Buffer.byteLength(expected, "utf8"));
        // The compact context is still read for plan validation and scope routing.
        expect(metadata.context.sha256).toBe(sha(readFileSync(env.paths.context, "utf8")));
    });

    it("keeps the compact ontology request and metadata by default", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const contextText = readFileSync(env.paths.context, "utf8");
        const sent: string[] = [];
        const recording: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                const body = JSON.parse(String(init?.body)) as { input: { content: string }[] };
                sent.push(body.input[0]!.content);
                return env.deps.fetch(url, init);
            },
        };
        const result = await run(env.paths, recording, { runDir: env.runDir });
        expect(sent).toHaveLength(4);
        expect(JSON.parse(String(env.fetchCalls[1]!.init.body))).toEqual(
            expectedResponsesBody(JSON.stringify(JSON.parse(contextText)), "9router fallback"),
        );
        for (const content of sent) {
            expect(JSON.parse(content)).toEqual(JSON.parse(contextText));
        }
        const metadata = JSON.parse(readFileSync(join(result.runDir, "metadata.json"), "utf8")) as {
            ontology: { mode: string; path: string; sha256: string };
        };
        expect(metadata.ontology).toEqual({
            mode: "compact",
            path: env.paths.context,
            sha256: sha(contextText),
        });
    });

    it("refuses to run without STRATA_API_KEY before opening the finder", async () => {
        const env = environment();
        delete process.env.STRATA_API_KEY;
        await expect(run(env.paths, env.deps, { runDir: env.runDir })).rejects.toThrow(
            "STRATA_API_KEY is required",
        );
        expect(env.opens.count).toBe(0);
        expect(env.fetchCalls).toHaveLength(0);
    });

    it("rejects a planner reply that reflects the API key in a valid or invalid shape", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const keyed: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                env.fetchCalls.push({ url: String(url), init: init ?? {} });
                const body = JSON.parse(String(init?.body)) as {
                    model: string;
                    input: { role: string; content: string }[];
                };
                const question = body.input[1]!.content;
                const plan =
                    question === "alpha beta"
                        ? {
                              queries: [
                                  {
                                      mode: "multiGrep_literal",
                                      projects: [],
                                      categories: [],
                                      keywords: ["sk-test-secret"],
                                      must_keywords: [],
                                  },
                              ],
                          }
                        : {
                              queries: [
                                  {
                                      mode: "multiGrep_literal",
                                      projects: ["sk-test-secret"],
                                      categories: [],
                                      keywords: ["alpha"],
                                      must_keywords: [],
                                  },
                              ],
                          };
                return new Response(
                    JSON.stringify({
                        model: body.model,
                        status: "completed",
                        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(plan) }] }],
                        usage: { input_tokens: 1 },
                    }),
                    { status: 200 },
                );
            },
        };
        const result = await run(env.paths, keyed, { runDir: env.runDir });
        expect(result.rows.map((row) => row.planner.error)).toEqual([
            "planner reply reflected the current API key",
            "planner reply reflected the current API key",
        ]);
        expect(result.rows.every((row) => row.planner.valid === false && row.planner.fallback)).toBe(true);
        const runText = readFileSync(join(result.runDir, "run.json"), "utf8");
        const metadataText = readFileSync(join(result.runDir, "metadata.json"), "utf8");
        for (const text of [runText, metadataText]) expect(text).not.toContain("sk-test-secret");
    });

    it("keeps a non-secret model echo out of every artifact", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const env = environment();
        const echo = "ECHO_MODEL_9d";
        const echoing: RunDeps = {
            ...env.deps,
            fetch: async (url, init) => {
                env.fetchCalls.push({ url: String(url), init: init ?? {} });
                const body = JSON.parse(String(init?.body)) as { model: string };
                const plan = {
                    queries: [{ ...literalGroup(), model_echo: echo }, pathGroup({ query: echo })],
                };
                return new Response(
                    JSON.stringify({
                        model: body.model,
                        status: "completed",
                        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(plan) }] }],
                        usage: { input_tokens: 3 },
                    }),
                    { status: 200 },
                );
            },
        };
        const result = await run(env.paths, echoing, { runDir: env.runDir });
        expect(result.rows.map((row) => row.planner.error)).toEqual([
            "planner group 1 has an unknown field",
            "planner group 1 has an unknown field",
        ]);
        expect(result.rows.every((row) => row.planner.valid === false && row.planner.fallback)).toBe(true);
        const runText = readFileSync(join(result.runDir, "run.json"), "utf8");
        const metadataText = readFileSync(join(result.runDir, "metadata.json"), "utf8");
        for (const text of [runText, metadataText]) {
            expect(text).not.toContain(echo);
            expect(text).not.toContain("model_echo");
        }
    });

    it("enforces one shared five-shard path budget and two records per document through run()", async () => {
        process.env.STRATA_API_KEY = "sk-test-secret";
        const workspace = temp();
        const corpusRoot = join(workspace, "corpus");
        const rowsByDocument = new Map<string, Segment[]>(
            ["a", "b", "c", "d", "e", "f"].map(
                (name) =>
                    [name, segments([`${name}0 plain`, `${name}1 path`, `${name}2 path`])] as const,
            ),
        );
        const files = ["a", "b", "c", "d", "e", "f"].map((name) =>
            corpusFile(
                corpusRoot,
                "pi",
                `agent/pi/${name}.md`,
                `pi/${name}.md.jsonl`,
                rowsByDocument.get(name)!,
            ),
        );
        const literalOnly = segments(["alpha only record"]);
        files.push(corpusFile(corpusRoot, "pi", "agent/pi/z.md", "pi/z.md.jsonl", literalOnly));
        const questions: Question[] = [
            {
                id: "path-budget",
                split: "development",
                case: ["project-selection"],
                query: "shared path budget",
                noHit: false,
                gold: [gold(literalOnly, 0, "agent/pi/z.md")],
            },
        ];
        const manifestPath = join(workspace, "manifest.json");
        write(manifestPath, JSON.stringify({ schemaVersion: 1, files, questions }, null, 2));
        const paths: Paths = {
            manifest: manifestPath,
            corpus: corpusRoot,
            context: join(workspace, "context.json"),
            prompt: join(workspace, "prompt.txt"),
        };
        write(paths.context, JSON.stringify(context, null, 2));
        write(paths.prompt, JSON.stringify({ instructions: ["SYSTEM"] }));
        const plan = {
            embedding_queries: ["Find alpha documentation"],
            queries: [
                literalGroup({ keywords: ["alpha"], must_keywords: [] }),
                pathGroup({ query: "first" }),
                pathGroup({ query: "second" }),
            ],
        };
        const fetchCalls: { url: string; init: RequestInit }[] = [];
        let finder: FakeFinder | null = null;
        const deps: RunDeps = {
            fetch: async (url, init) => {
                fetchCalls.push({ url: String(url), init: init ?? {} });
                const body = JSON.parse(String(init?.body)) as { model: string };
                return new Response(
                    JSON.stringify({
                        model: body.model,
                        status: "completed",
                        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(plan) }] }],
                        usage: { input_tokens: 2 },
                    }),
                    { status: 200 },
                );
            },
            openFinder: async () => {
                finder = fakeFinder(corpusRoot, files, {
                    pathResultsByQuery: {
                        first: files.slice(0, 4).map((file) => file.copy),
                        second: [files[0]!.copy, files[4]!.copy, files[5]!.copy],
                    },
                });
                return finder;
            },
            preflight: () => {},
            approvedDevelopmentSha256: developmentProjectionDigest(questions),
            expectedContextCounts: contextCounts,
        };
        const result = await run(paths, deps, { runDir: join(workspace, "run") });
        const artifact = JSON.parse(readFileSync(join(result.runDir, "run.json"), "utf8")) as {
            rows: {
                planner: { valid: boolean; error: string | null };
                groups: { mode: string; resultCount: number }[];
                results: { source_path: string; modes: string[] }[];
            }[];
        };
        const row = artifact.rows[0]!;
        expect(row.planner).toMatchObject({ valid: true, error: null });
        expect(row.embedding_queries).toEqual(["Find alpha documentation"]);
        // Both path groups ran; the six candidate documents exceed the five-shard
        // budget, so a per-group budget would show shards from the second group.
        expect(finder!.calls.fileSearch.map((call) => call.query)).toContain("first");
        expect(finder!.calls.fileSearch.map((call) => call.query)).toContain("second");
        expect(row.groups.map((group) => group.resultCount)).toEqual([1, 5, 0]);
        const pathShards = row.results.filter((entry) => entry.modes.join(",") === "fileSearch_path");
        expect(pathShards).toHaveLength(5);
        const perDocument = new Map<string, number>();
        for (const shard of pathShards) {
            perDocument.set(shard.source_path, (perDocument.get(shard.source_path) ?? 0) + 1);
        }
        expect([...perDocument.entries()].sort()).toEqual([
            ["agent/pi/a.md", 2],
            ["agent/pi/b.md", 2],
            ["agent/pi/c.md", 1],
        ]);
        for (const count of perDocument.values()) expect(count).toBeLessThanOrEqual(2);
        expect(fetchCalls).toHaveLength(1);
    });

    it("destroys the finder when the FFF preflight fails", async () => {
        const env = environment();
        await expect(
            verifyFff(env.paths, {
                openFinder: async () => {
                    env.opens.count += 1;
                    return env.deps.openFinder(env.paths.corpus);
                },
                preflight: () => {
                    throw new Error("preflight boom");
                },
            }),
        ).rejects.toThrow("preflight boom");
        expect(env.finder!.destroyed).toBe(true);
    });

    it("probes native fuzzy exact-term and known path discovery after the literal preflight", async () => {
        const workspace = temp();
        const corpusRoot = join(workspace, "corpus");
        const source = "agent/pi/responses-usage-zero-on-completed.md";
        const copy = "pi/responses-usage-zero-on-completed.md.jsonl";
        const rows = segments(["finalizeResponse usage", "other"]);
        const file = corpusFile(corpusRoot, "pi", source, copy, rows);
        const manifestPath = join(workspace, "manifest.json");
        write(
            manifestPath,
            JSON.stringify(
                {
                    schemaVersion: 1,
                    files: [file],
                    questions: [
                        {
                            id: "q",
                            split: "development",
                            case: [],
                            query: "finalizeResponse",
                            noHit: false,
                            gold: [gold(rows, 0, source)],
                        },
                    ],
                },
                null,
                2,
            ),
        );
        const paths: Paths = {
            manifest: manifestPath,
            corpus: corpusRoot,
            context: join(workspace, "context.json"),
            prompt: join(workspace, "prompt.txt"),
        };
        write(paths.context, JSON.stringify(context, null, 2));
        write(paths.prompt, JSON.stringify({ instructions: ["SYSTEM"] }));
        const finder = fakeFinder(corpusRoot, [file], {
            grepResults: [{ relativePath: copy, lineNumber: 1, fuzzyScore: 7 }],
            pathResults: [copy],
        });
        let destroyed = false;
        await verifyFff(paths, {
            openFinder: async () => ({
                ...finder,
                destroy() {
                    destroyed = true;
                },
            }),
            preflight: () => {},
        });
        expect(destroyed).toBe(true);
        expect(finder.calls.grep[0]).toMatchObject({ query: "finalizeResponse", mode: "fuzzy", smartCase: true });
        expect(finder.calls.fileSearch[0]!.query).toBe("responses-usage-zero-on-completed.md");
    });

    it("fails the native probe when fuzzy search never reaches the known term", async () => {
        const workspace = temp();
        const corpusRoot = join(workspace, "corpus");
        const source = "agent/pi/responses-usage-zero-on-completed.md";
        const rows = segments(["finalizeResponse usage"]);
        const file = corpusFile(corpusRoot, "pi", source, "pi/responses-usage-zero-on-completed.md.jsonl", rows);
        const manifestPath = join(workspace, "manifest.json");
        write(
            manifestPath,
            JSON.stringify({
                schemaVersion: 1,
                files: [file],
                questions: [
                    {
                        id: "q",
                        split: "development",
                        case: [],
                        query: "finalizeResponse",
                        noHit: false,
                        gold: [gold(rows, 0, source)],
                    },
                ],
            }),
        );
        const paths: Paths = {
            manifest: manifestPath,
            corpus: corpusRoot,
            context: join(workspace, "context.json"),
            prompt: join(workspace, "prompt.txt"),
        };
        write(paths.context, JSON.stringify(context, null, 2));
        write(paths.prompt, JSON.stringify({ instructions: ["SYSTEM"] }));
        const finder = fakeFinder(corpusRoot, [file]);
        await expect(
            verifyFff(paths, {
                openFinder: async () => ({ ...finder, destroy() {} }),
                preflight: () => {},
            }),
        ).rejects.toThrow("FFF fuzzy probe found no exact term");
    });

    it("fails the native probe when the matched line is not the probe record", async () => {
        const fixture = probeFixture(segments(["finalizeResponse usage", "other text"]), [
            { relativePath: "pi/responses-usage-zero-on-completed.md.jsonl", lineNumber: 2, fuzzyScore: 12 },
        ]);
        await expect(
            verifyFff(fixture.paths, {
                openFinder: async () => ({ ...fixture.finder, destroy() {} }),
                preflight: () => {},
            }),
        ).rejects.toThrow("matched a line without the exact term");
    });

    it("fails the native probe when the fuzzy score is missing or not finite", async () => {
        const missing = probeFixture(segments(["finalizeResponse usage"]), [
            { relativePath: "pi/responses-usage-zero-on-completed.md.jsonl", lineNumber: 1 },
        ]);
        await expect(
            verifyFff(missing.paths, {
                openFinder: async () => ({ ...missing.finder, destroy() {} }),
                preflight: () => {},
            }),
        ).rejects.toThrow("no finite fuzzy score");
    });

    it("passes when an approximate same-file hit precedes the exact target page", async () => {
        const copy = "pi/responses-usage-zero-on-completed.md.jsonl";
        const fixture = probeFixture(segments(["other text", "finalizeResponse usage"]), [
            { relativePath: copy, lineNumber: 1, fuzzyScore: 3 },
            { relativePath: copy, lineNumber: 2, fuzzyScore: 9 },
        ]);
        await verifyFff(fixture.paths, {
            openFinder: async () => ({ ...fixture.finder, destroy() {} }),
            preflight: () => {},
        });
        // Two fuzzy pages: the wrong line was skipped, the exact record passed.
        expect(fixture.finder.calls.grep).toHaveLength(2);
        expect(fixture.finder.calls.grep.every((call) => call.query === "finalizeResponse")).toBe(true);
        expect(fixture.finder.calls.fileSearch[0]!.query).toBe("responses-usage-zero-on-completed.md");
    });

    it("fails the native probe when the only target-file hit has a NaN score", async () => {
        const copy = "pi/responses-usage-zero-on-completed.md.jsonl";
        const fixture = probeFixture(segments(["finalizeResponse usage"]), [
            { relativePath: copy, lineNumber: 1, fuzzyScore: Number.NaN },
        ]);
        await expect(
            verifyFff(fixture.paths, {
                openFinder: async () => ({ ...fixture.finder, destroy() {} }),
                preflight: () => {},
            }),
        ).rejects.toThrow("no finite fuzzy score");
    });
});

describe("CLI arguments", () => {
    it("accepts input path overrides and has no output override", () => {
        const base: Paths = {
            manifest: "/m",
            corpus: "/c",
            context: "/x",
            prompt: "/p",
        };
        expect(parseArgs(["run"], base)).toEqual({ command: "run", paths: base, ontology: "compact" });
        expect(parseArgs(["verify-fff", "--manifest=/m2", "--prompt=/p2"], base)).toMatchObject({
            command: "verify-fff",
            paths: { manifest: "/m2", prompt: "/p2" },
        });
        expect(() => parseArgs(["run", "--output=/o2"], base)).toThrow("unknown option");
        expect(() => parseArgs(["run", "--bogus=1"], base)).toThrow("unknown option");
        expect(() => parseArgs(["run", "--manifest=/a", "--manifest=/b"], base)).toThrow("duplicate option");
        expect(() => parseArgs([])).toThrow("usage");
    });

    it("accepts only compact or full for --ontology", () => {
        const base: Paths = {
            manifest: "/m",
            corpus: "/c",
            context: "/x",
            prompt: "/p",
        };
        expect(parseArgs(["run"], base).ontology).toBe("compact");
        expect(parseArgs(["run", "--ontology=compact"], base).ontology).toBe("compact");
        expect(parseArgs(["run", "--ontology=full"], base).ontology).toBe("full");
        // Rejected while parsing, before any request, finder or artifact exists.
        expect(() => parseArgs(["run", "--ontology="], base)).toThrow("--ontology must be compact or full");
        expect(() => parseArgs(["run", "--ontology=empty"], base)).toThrow(
            "--ontology must be compact or full",
        );
        expect(() => parseArgs(["run", "--ontology=json"], base)).toThrow(
            "--ontology must be compact or full",
        );
        expect(() => parseArgs(["run", "--ontology=full", "--ontology=full"], base)).toThrow(
            "duplicate option: --ontology",
        );
    });

    it("fails an invalid ontology mode before the missing-key check or any run side effect", async () => {
        const base: Paths = {
            manifest: "/m",
            corpus: "/c",
            context: "/x",
            prompt: "/p",
        };
        delete process.env.STRATA_API_KEY;
        let message: string | null = null;
        try {
            await main(["run", "--ontology=invalid"], base);
        } catch (error) {
            message = error instanceof Error ? error.message : String(error);
        }
        expect(message).toBe("--ontology must be compact or full");
        expect(message).not.toContain("STRATA_API_KEY");
    });
});
describe("literal core keywords", () => {
    it("loads the standalone planner prompt with the required literal instructions", () => {
        const resource = JSON.parse(readFileSync(join(import.meta.dir, "wiki-recall-planner.prompt.json"), "utf8")) as { instructions: string[] };
        const prompt = resource.instructions.join("\n\n");
        expect(prompt).toContain("Every literal query group must include core_keywords, even when it is empty.");
        expect(prompt).toContain("Before returning the JSON, check that each literal query group includes core_keywords and that each marked phrase is intact.");
        const literal = ((loadPlannerSchema().properties as any).queries.items.oneOf[0]);
        expect(literal.required).toContain("core_keywords");
        expect(literal.properties.core_keywords.maxItems).toBe(24);
    });
    it("preserves whole phrases and OR alternatives, including terms outside keywords", () => {
        const exact = literalGroup({ keywords: ["Unauthorized", "Token expired", "Invalid API key"], core_keywords: ["Unauthorized", "Token expired", "Invalid API key"] });
        const mixed = literalGroup({ keywords: ["automatic fallback", "quota exhausted", "rate limit", "503"], core_keywords: ["503", "other exact phrase"] });
        expect(parsePlan(planWith([exact, mixed]), context)).toEqual([exact, mixed]);
        expect(parsePlan(planWith([literalGroup({ core_keywords: [] })]), context)[0]).toEqual(literalGroup());
    });

    it("rejects invalid arrays, limits, duplicates and wrong modes", () => {
        for (const core of [null, "503", [""], [" 503"], ["x\ny"], ["x".repeat(161)], Array.from({ length: 25 }, (_, i) => `term${i}`), ["Token expired", "token expired"]]) {
            expect(() => parsePlan(planWith([{ ...literalGroup(), core_keywords: core }]), context)).toThrow();
        }
        expect(() => parsePlan(planWith([literalGroup({ keywords: ["Alpha", "alpha"] })]), context)).toThrow("duplicate");
        expect(() => parsePlan(planWith([{ ...fuzzyGroup(), core_keywords: [] }]), context)).toThrow("unknown field");
        expect(() => parsePlan(planWith([{ ...pathGroup(), core_keywords: [] }, literalGroup()]), context)).toThrow("unknown field");
        expect(parsePlan(planWith([literalGroup({ keywords: ["Alpha"], core_keywords: ["alpha"] })]), context)).toHaveLength(1);
        expect(parsePlan(planWith([literalGroup({ core_keywords: Array.from({ length: 24 }, (_, i) => `term${i}`) })]), context)).toHaveLength(1);
    });

    it("replays omitted fields unchanged but rejects them in new model responses", async () => {
        const { core_keywords: _core, ...old } = literalGroup();
        expect(parsePlan(planWith([old]), context)).toEqual([old]);
        const oldCaseVariants = { ...old, keywords: ["Unauthorized", "unauthorized"] };
        expect(parsePlan(planWith([oldCaseVariants]), context)).toEqual([oldCaseVariants]);
        expect(() => parsePlan(planWith([{ ...oldCaseVariants, core_keywords: [] }]), context)).toThrow("duplicate");
        expect(() => parsePlan(planWith([{ ...old, keywords: ["Unauthorized", "Unauthorized"] }]), context)).toThrow("duplicate");
        const result = await validatePlan("SYSTEM", "q", context, async () => ({ content: planWith([old]), usage: null, latencyMs: 1, error: null }));
        expect(result.valid).toBe(false);
        expect(result.error).toContain("core_keywords");
        const valid = await validatePlan("SYSTEM", "q", context, async () => ({ content: planWith([literalGroup()]), usage: null, latencyMs: 1, error: null }));
        expect(valid.valid).toBe(true);
    });

    it("preserves embedding queries in order and allows archived plans without them", async () => {
        const groups = [literalGroup()];
        const embedding_queries = ["How does Pi handle context?", "Where is its history stored?"];
        const raw = JSON.stringify({ queries: groups, embedding_queries });
        expect(parsePlannerPlan(raw, context)).toEqual({ groups, embedding_queries });
        expect(parsePlannerPlan(JSON.stringify({ queries: groups }), context)).toEqual({ groups });
        const planner = async () => ({ content: raw, usage: null, latencyMs: 1, error: null });
        expect((await validatePlan("SYSTEM", "q", context, planner)).embedding_queries).toEqual(embedding_queries);
        expect((await resolvePlan("SYSTEM", "q", context, planner)).embedding_queries).toEqual(embedding_queries);
        expect(parsePlannerPlan(JSON.stringify({ queries: groups, embedding_queries: ["One question?"] }), context).embedding_queries).toEqual(["One question?"]);
    });

    it("rejects malformed embedding queries in archives and missing or malformed fresh fields", async () => {
        const groups = [literalGroup()];
        const invalid = [null, "question", [], [""], ["   "], [" question"], ["question "], ["question\n"], [1], ["one", "two", "three"]];
        for (const embedding_queries of invalid) {
            const raw = JSON.stringify({ queries: groups, embedding_queries });
            expect(() => parsePlannerPlan(raw, context)).toThrow("embedding_queries");
            const result = await validatePlan("SYSTEM", "q", context, async () => ({ content: raw, usage: null, latencyMs: 1, error: null }));
            expect(result.valid).toBe(false);
            expect(result.embedding_queries).toBeNull();
        }
        const old = JSON.stringify({ queries: groups });
        const result = await validatePlan("SYSTEM", "q", context, async () => ({ content: old, usage: null, latencyMs: 1, error: null }));
        expect(result.valid).toBe(false);
        expect(result.error).toContain("embedding_queries");
    });

    it("deduplicates absent and empty core lists but distinguishes different lists", () => {
        const { core_keywords: _core, ...old } = literalGroup();
        expect(() => parsePlan(planWith([old, literalGroup()]), context)).toThrow("repeats a query group");
        expect(() => parsePlan(planWith([literalGroup({ core_keywords: ["one", "two"] }), literalGroup({ core_keywords: ["two", "one"] })]), context)).toThrow("repeats a query group");
        expect(parsePlan(planWith([literalGroup({ core_keywords: ["one"] }), literalGroup({ core_keywords: ["two"] })]), context)).toHaveLength(2);
    });
});
