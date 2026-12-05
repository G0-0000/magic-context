#!/usr/bin/env bun
/**
 * Wiki recall runner v2 (experimental, offline-tested, not wired into production).
 *
 * Up to three local Strata planner calls per question turn the question plus the
 * ontology input into 1-3 ordered query groups. The call uses the verified
 * Responses contract: `POST /v1/responses` with the planner prompt as
 * `instructions`, the ontology and the question as two user input messages, a
 * strict JSON-schema response format loaded from the adjacent
 * `wiki-recall-plan.schema.json` resource, reasoning off, and
 * `strata_prefix.messages = 2` so the instructions and ontology stay cached
 * while the question varies. An explicit Strata session operation instead uses
 * Chat Completions with the same complete prompt, ontology and question. Only
 * assistant output text is parsed; reasoning items are ignored, and an
 * incomplete response is never accepted. The
 * ontology input is the compact runtime context by default, or
 * `--ontology=full` (B-arm): the seven
 * hand-authored rebuilt ontology records, concatenated verbatim in a fixed
 * order with two LF bytes between files, hashed and sent as one Markdown
 * string. Every group runs on ONE FFF FileFinder opened for the frozen corpus
 * root:
 * - multiGrep_literal: per-pattern JSON-escaped literal search, union, exact must-term postfilter
 * - grep_fuzzy: native fuzzy line search, complete JSONL record loading
 * - fileSearch_path: document discovery only, first records supplement
 *
 * The frozen v2 manifest and the single-layer pilot corpus are consumed read-only.
 * This version executes ONLY the manifest's development questions; holdout
 * questions are counted and excluded, and there is no flag or path that runs
 * them. The runtime context must carry exactly the five declared top-level
 * fields. Normal run artifacts omit raw planner output and retain fixed error
 * codes plus bounded, redacted HTTP diagnostics for each attempt. Results merge
 * round-robin in planner order into at most 30 complete shards. Run artifacts
 * go to a fresh directory under the v2 output root; the pilot is never
 * rewritten. No final answer synthesis and no production integration.
 *
 * @ff-labs/fff-bun 0.11.0 exposes no cache-directory API and no source-HEAD
 * API. Its only persistent paths are the optional frecency/history databases;
 * both are omitted so fuzzy and path ordering never depend on prior query
 * history, and a run stays reproducible from the frozen inputs. The declared
 * cache namespace is recorded as unused metadata.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import {
    callPlannerTransport,
    callRestorePlanner,
    callPlannerWithRepair as sharedCallPlannerWithRepair,
    plannerRequest as sharedPlannerRequest,
    validateStrataEndpoint,
} from "../../../src/features/magic-context/wiki-hybrid-planner";
export { parsePlan, parsePlannerPlan, validateStrataEndpoint } from "../../../src/features/magic-context/wiki-hybrid-planner";
import type {
    GrepCursor,
    GrepOptions,
    MultiGrepOptions,
    Result,
    SearchOptions,
} from "@ff-labs/fff-bun";
import {
    CURRENT_COUNTS,
    RUNTIME_CONTEXT_PATH,
    validateRuntimeContext,
    type RuntimeCounts,
    type WikiRuntimeContext,
} from "../build-wiki-runtime-context.ts";
import {
    extractQuestion,
    findSections,
    loadRecord,
    parseRecords,
    preflight,
    redactForLog,
    scoreGold,
    waitForFinder,
    type CorpusFile,
    type Question,
    type Segment,
} from "./single-layer-recall.ts";

export type { GrepCursor } from "@ff-labs/fff-bun";

const HERE = import.meta.dir;
export const PLANNER_MODEL = "qwen3.8-flash-next-nvfp4";
export const PLANNER_URL = "http://127.0.0.1:8080/v1/responses";
export const PLANNER_CHAT_URL = "http://127.0.0.1:8080/v1/chat/completions";
export const PLANNER_MAX_OUTPUT_TOKENS = 2048;
/** Sampling values of the verified local Strata Responses contract. */
const PLANNER_TEMPERATURE = 0.1;
const PLANNER_TOP_P = 0.8;
/** Instructions (with the server-added schema instruction) plus the ontology. */
const PLANNER_PREFIX_MESSAGES = 2;
/** Fixed scope of the planner-validity check: the frozen 20-question set exactly once. */
export const PLANNER_VALIDATION_PASSES = 1;
const MAX_GROUPS = 8;
const MAX_LITERAL_PATTERNS = 24;
const MAX_PLANNER_STRING = 160;
const MAX_QUESTION = 4000;
const MAX_SHARDS = 30;
const MAX_PATH_SHARDS = 5;
const MAX_PATH_RECORDS_PER_DOCUMENT = 2;
const SCOPE_FALLBACK_MINIMUM = 5;
const CACHE_NAMESPACE = "~/.cache/mc-wiki-fff/v1/";
const PILOT = "/home/g0/wiki-segmentation-tmp/single-layer-recall-pilot-01";
const OUTPUT = "/home/g0/wiki-segmentation-tmp/wiki-recall-v2";
/** The hand-authored rebuilt ontology records; full mode reads them, nothing else. */
const ONTOLOGY_DIR = join(HERE, "records/ontology/rebuilt");
/** Fixed read/concatenation order of the seven ontology records in full mode. */
export const FULL_ONTOLOGY_FILES = [
    "SCHEMA.md",
    "CATEGORIES.md",
    "PROJECT-CARDS.md",
    "PROJECT-RELATIONSHIPS.md",
    "COVERAGE.md",
    "ACCEPTANCE.md",
    "GENERATION-PLAN.md",
] as const;
export type OntologyMode = "compact" | "full";
const DEFAULT_ONTOLOGY: OntologyMode = "compact";
/** Exactly two LF bytes between concatenated files. */
const ONTOLOGY_SEPARATOR = Buffer.from("\n\n", "utf8");
/** SHA-256 of `JSON.stringify(developmentQuestions)` for the approved projection: manifest-v2, 6 development questions, zero holdout. */
export const APPROVED_DEVELOPMENT_SHA256 =
    "a9bf06b64db48c6df6a9b7d426e16ab2978f2cc3d93df2c4b532d4aaa4ed4341";
const FUZZY_PROBE_PAGES = 40;
const FUZZY_PROBE_PAGE_SIZE = 50;
const PATH_PROBE_PAGE_SIZE = 50;
const PROBE_SOURCE = "agent/pi/responses-usage-zero-on-completed.md";
const PROBE_TERM = "finalizeResponse";

export interface Paths {
    manifest: string;
    corpus: string;
    context: string;
    prompt: string;
}

const DEFAULT_PATHS: Paths = {
    manifest: join(OUTPUT, "manifest-v2.json"),
    corpus: join(PILOT, "corpus"),
    context: RUNTIME_CONTEXT_PATH,
    prompt: join(HERE, "wiki-recall-planner.prompt.json"),
};

// ---------------------------------------------------------------------------
// Runtime context contract (owned by build-wiki-runtime-context.ts).
// ---------------------------------------------------------------------------

export type RuntimeContext = WikiRuntimeContext;

// ---------------------------------------------------------------------------
// Query plan contract.
// ---------------------------------------------------------------------------

export type QueryMode = "multiGrep_literal" | "grep_fuzzy" | "fileSearch_path";

export interface LiteralGroup {
    mode: "multiGrep_literal";
    projects: string[];
    categories: string[];
    keywords: string[];
    core_keywords?: string[];
    must_keywords: string[];
}

export interface FuzzyGroup {
    mode: "grep_fuzzy";
    projects: string[];
    categories: string[];
    query: string;
}

export interface PathGroup {
    mode: "fileSearch_path";
    projects: string[];
    categories: string[];
    query: string;
}

export type QueryGroup = LiteralGroup | FuzzyGroup | PathGroup;

export type PlannerSchema = Record<string, unknown>;

export interface PlannerInputMessage {
    type: "message";
    role: "user";
    content: string;
}

export interface PlannerRequest {
    model: string;
    instructions: string;
    input: PlannerInputMessage[];
    max_output_tokens: number;
    temperature: number;
    top_p: number;
    reasoning: { effort: "none" };
    text: {
        format: {
            type: "json_schema";
            name: "wiki_recall_plan";
            schema: PlannerSchema;
            strict: true;
        };
    };
    strata_prefix: { messages: number };
    stream: false;
}

export interface PlannerReply {
    content: string | null;
    usage: unknown;
    latencyMs: number | null;
    error: string | null;
    /** HTTP status of the planner response; absent on transport failures. */
    httpStatus?: number | null;
    errorType?: string | null;
    errorMessage?: string | null;
    /** Known top-level Responses status; absent on transport failures and null for any other status. */
    responseStatus?: string | null;
}

export type StrataSession = { save: string; restore?: never } | { restore: string; save?: never };
export type PlannerCall = (request: PlannerRequest) => Promise<PlannerReply>;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
/** Pass to validatePlan: a save gets one validated attempt; a restore may repair. */
export type StrataPlanner = { fetch: FetchLike; strataSession: StrataSession; strataEndpoint?: string };
type RestorePlanner = { fetch: FetchLike; strataSession: { restore: string; save?: never }; strataEndpoint?: string };

export interface PlannerAttempt {
    attempt: number;
    plannerValid: boolean;
    error: string | null;
    output: string | null;
    usage: Record<string, number> | null;
    latencyMs: number | null;
    httpStatus: number | null;
    errorType: string | null;
    errorMessage: string | null;
    responseStatus: string | null;
}

export interface PlanResolution {
    groups: QueryGroup[];
    embedding_queries: string[] | null;
    valid: boolean;
    error: string | null;
    fallback: boolean;
    usage: Record<string, number> | null;
    latencyMs: number | null;
    firstPassValid: boolean;
    retryCount: number;
    totalAttempts: number;
    attempts: PlannerAttempt[];
}

/** The final validation outcome and the sanitized history of its requests. */
export interface PlanValidation {
    valid: boolean;
    /** Null on any failure: the pure validator never substitutes a fallback plan. */
    groups: QueryGroup[] | null;
    embedding_queries: string[] | null;
    error: string | null;
    /** Sanitized planner output, withheld when it reflects the current API key. */
    content: string | null;
    usage: Record<string, number> | null;
    latencyMs: number | null;
    httpStatus: number | null;
    errorType: string | null;
    errorMessage: string | null;
    /** Known top-level Responses status only; null for any unrecognised status. */
    responseStatus: string | null;
    firstPassValid: boolean;
    retryCount: number;
    totalAttempts: number;
    attempts: PlannerAttempt[];
}

// ---------------------------------------------------------------------------
// FFF surface used by the runner: published option types and the necessary
// result-field projections of @ff-labs/fff-bun 0.11.0.
// ---------------------------------------------------------------------------

export interface LineMatch {
    relativePath: string;
    lineNumber: number;
}

export interface FuzzyLineMatch extends LineMatch {
    fuzzyScore?: number;
}

export type FinderResult<T> = Result<T>;

export interface FinderPage<T> {
    items: T[];
    nextCursor: GrepCursor | null;
}

export interface FileSearchPage {
    items: { relativePath: string }[];
    totalMatched: number;
}

export interface Finder {
    multiGrep(options: MultiGrepOptions): FinderResult<FinderPage<LineMatch>>;
    grep(query: string, options: GrepOptions): FinderResult<FinderPage<FuzzyLineMatch>>;
    fileSearch(query: string, options?: SearchOptions): FinderResult<FileSearchPage>;
    waitForScan(ms: number): Promise<FinderResult<boolean>>;
    waitForIndexReady(ms: number): Promise<FinderResult<boolean>>;
    destroy(): void;
}

// ---------------------------------------------------------------------------
// Small utilities.
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

const hash = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const unique = (values: string[]): string[] => [...new Set(values)];
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function fail(message: string): never {
    throw new Error(message);
}


function isObject(value: unknown): value is Json {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asArray(value: unknown, label: string): unknown[] {
    if (!Array.isArray(value)) fail(`${label} must be an array`);
    return value;
}


function checkKeys(
    value: Json,
    required: string[],
    optional: string[],
    label: string,
    failWith: (message: string) => never = fail,
): void {
    const allowed = new Set([...required, ...optional]);
    for (const key of Object.keys(value)) {
        // The offending key is never repeated: planner keys are model-returned text.
        if (!allowed.has(key)) failWith(`${label} has an unknown field`);
    }
    for (const key of required) {
        if (!Object.hasOwn(value, key)) failWith(`${label} is missing field: ${key}`);
    }
}

function cleanString(value: unknown, label: string, max: number): string {
    if (typeof value !== "string") fail(`${label} must be a string`);
    if (!value.length || value.trim() !== value) fail(`${label} must be a non-empty trimmed string`);
    if (value.length > max) fail(`${label} exceeds ${max} characters`);
    if (/[\r\n\0]/.test(value)) fail(`${label} must stay on one line`);
    return value;
}


function cleanBlock(value: unknown, label: string, max: number): string {
    if (typeof value !== "string" || !value.trim() || value.trim() !== value) {
        fail(`${label} must be a non-empty trimmed string`);
    }
    if (value.length > max) fail(`${label} exceeds ${max} characters`);
    if (value.includes("\0")) fail(`${label} contains a NUL character`);
    return value;
}

function cleanKey(value: unknown, label: string): string {
    const id = cleanString(value, label, 160);
    if (/\s/.test(id) || id !== id.toLowerCase()) {
        fail(`${label} must be a lowercase identifier without whitespace`);
    }
    return id;
}

function cleanRelative(value: unknown, label: string, suffix: string): string {
    const text = cleanString(value, label, 1024);
    if (text.startsWith("/") || text.split("/").some((part) => !part || part === "." || part === "..")) {
        fail(`${label} must be a safe relative path`);
    }
    if (!text.endsWith(suffix)) fail(`${label} must end with ${suffix}`);
    return text;
}

function inside(root: string, child: string): string {
    const path = resolve(root, child);
    const rel = relative(root, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) {
        fail(`unsafe path: ${child}`);
    }
    return path;
}

// ---------------------------------------------------------------------------
// Runtime context parsing: the generator owns the contract; the runner also
// refuses any top-level field the projection schema does not declare.
// ---------------------------------------------------------------------------

const RUNTIME_CONTEXT_FIELDS = [
    "schemaVersion",
    "categories",
    "category_relations",
    "projects",
    "terms",
];

export function parseContext(
    text: string,
    label = "runtime context",
    expected?: Partial<RuntimeCounts>,
): RuntimeContext {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return fail(`${label} is not valid JSON`);
    }
    if (!isObject(value)) fail(`${label} must be one JSON object`);
    checkKeys(value, RUNTIME_CONTEXT_FIELDS, [], label);
    validateRuntimeContext(value as unknown as RuntimeContext, expected);
    return value as unknown as RuntimeContext;
}

// ---------------------------------------------------------------------------
// Full ontology input (B-arm): the seven records, verbatim, in fixed order.
// ---------------------------------------------------------------------------

export interface FullOntologyFile {
    path: string;
    /** SHA-256 of that file's exact bytes. */
    sha256: string;
}

export interface FullOntology {
    files: FullOntologyFile[];
    /** SHA-256 over the exact concatenated buffers. */
    sha256: string;
    bytes: number;
    /** UTF-8 decoding of that same combined buffer; sent as `ontology`. */
    markdown: string;
}

/**
 * Reads each record once as a Buffer, hashes those exact bytes, concatenates the
 * raw buffers with exactly two LF bytes between files, hashes the combined
 * bytes and decodes that same Buffer. No projection, stripping, parsing or
 * rewriting happens here.
 */
export function loadFullOntology(root: string = ONTOLOGY_DIR): FullOntology {
    const buffers: Buffer[] = [];
    const files: FullOntologyFile[] = [];
    for (const name of FULL_ONTOLOGY_FILES) {
        const path = join(root, name);
        if (!existsSync(path)) fail(`full ontology record not found: ${path}`);
        const bytes = readFileSync(path);
        files.push({ path, sha256: hash(bytes) });
        buffers.push(bytes);
    }
    const combined = Buffer.concat(
        buffers.flatMap((buffer, index) => (index === 0 ? [buffer] : [ONTOLOGY_SEPARATOR, buffer])),
    );
    return {
        files,
        sha256: hash(combined),
        bytes: combined.length,
        markdown: combined.toString("utf8"),
    };
}

// ---------------------------------------------------------------------------
// Planner output parsing.
// ---------------------------------------------------------------------------


export function fallbackPlan(question: string): LiteralGroup | null {
    const seen = new Set<string>();
    const keywords = unique(extractQuestion(question).terms)
        .filter((term) => {
            const key = term.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .filter((term) => term.length <= MAX_PLANNER_STRING && !/[\r\n\0]/.test(term))
        .slice(0, MAX_LITERAL_PATTERNS);
    if (keywords.length === 0) return null;
    return {
        mode: "multiGrep_literal",
        projects: [],
        categories: [],
        keywords,
        core_keywords: [],
        must_keywords: [],
    };
}

/** The one external JSON Schema resource this experiment sends as the response format. */
export const PLANNER_SCHEMA_PATH = join(HERE, "wiki-recall-plan.schema.json");
export const PLANNER_REPAIR_PATH = join(HERE, "wiki-recall-repair.txt");

/**
 * Reads and structurally checks the adjacent planner-schema resource: closed
 * root object, required `queries` and `embedding_queries`, 1-8 groups, three mode-specific
 * group schemas, at least one content group in the root plan, and a nonempty
 * keyword list in every literal group. The branch bodies are
 * covered by the offline tests.
 */
export function loadPlannerSchema(path: string = PLANNER_SCHEMA_PATH): PlannerSchema {
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(path, "utf8"));
    } catch {
        return fail(`planner schema is not readable JSON: ${path}`);
    }
    if (!isObject(value)) fail("planner schema root must be one JSON object");
    if (value.type !== "object" || value.additionalProperties !== false) {
        fail("planner schema root must be a closed object");
    }
    if (JSON.stringify(value.required) !== JSON.stringify(["queries", "embedding_queries"])) {
        fail("planner schema root must require exactly queries and embedding_queries");
    }
    const properties = value.properties;
    if (!isObject(properties)) fail("planner schema root has no properties object");
    const embedding = properties.embedding_queries;
    if (!isObject(embedding) || embedding.type !== "array" || embedding.minItems !== 1 || embedding.maxItems !== 2 ||
        !isObject(embedding.items) || embedding.items.type !== "string" || embedding.items.minLength !== 1 ||
        embedding.items.pattern !== "^\\S(?:[\\s\\S]*\\S)?(?![\\s\\S])") {
        fail("planner schema embedding_queries must contain 1-2 non-empty trimmed strings");
    }
    const queries = properties.queries;
    if (!isObject(queries) || queries.type !== "array") fail("planner schema queries must be an array");
    if (queries.minItems !== 1 || queries.maxItems !== MAX_GROUPS) {
        fail(`planner schema queries must allow 1-${MAX_GROUPS} groups`);
    }
    const items = queries.items;
    if (!isObject(items) || !Array.isArray(items.oneOf) || items.oneOf.length !== 3) {
        fail("planner schema queries must use the three mode-specific group schemas");
    }
    // The root plan must carry at least one content group: a path-only plan has
    // no text to retrieve and parsePlan rejects it.
    const allOf = queries.allOf;
    if (!Array.isArray(allOf) || allOf.length !== 1) {
        fail("planner schema queries must require at least one content group");
    }
    const content = allOf[0];
    const contains = isObject(content) ? content.contains : undefined;
    const containedMode = isObject(contains) && isObject(contains.properties) ? contains.properties.mode : undefined;
    if (
        !isObject(contains) ||
        JSON.stringify(contains.required) !== JSON.stringify(["mode"]) ||
        !isObject(containedMode) ||
        JSON.stringify(containedMode.enum) !== JSON.stringify(["multiGrep_literal", "grep_fuzzy"])
    ) {
        fail("planner schema queries must require at least one content group");
    }
    // Every literal group must carry a nonempty keyword list.
    const literal = items.oneOf.find(
        (branch) =>
            isObject(branch) &&
            isObject(branch.properties) &&
            isObject(branch.properties.mode) &&
            branch.properties.mode.const === "multiGrep_literal",
    );
    if (!isObject(literal)) fail("planner schema must carry the literal group schema");
    const keywords = isObject(literal.properties) ? literal.properties.keywords : undefined;
    if (!isObject(keywords) || keywords.minItems !== 1) {
        fail("planner schema literal groups must require a keyword");
    }
    const core = isObject(literal.properties) ? literal.properties.core_keywords : undefined;
    if (!Array.isArray(literal.required) || !literal.required.includes("core_keywords") ||
        !isObject(core) || core.type !== "array" || core.maxItems !== MAX_LITERAL_PATTERNS) {
        fail("planner schema literal groups must require core_keywords");
    }
    return value;
}

/** Loaded once from the adjacent resource; sending an inline copy is forbidden. */
const PLANNER_SCHEMA: PlannerSchema = loadPlannerSchema();

export function plannerRequest(
    question: string,
    ontology: RuntimeContext | string,
    prompt: string,
): PlannerRequest {
    return sharedPlannerRequest(question, ontology, prompt, PLANNER_SCHEMA);
}

export async function callPlanner(fetch: FetchLike, apiKey: string, request: PlannerRequest): Promise<PlannerReply> {
    return callPlannerTransport({
        fetch, apiKey, request, endpoint: PLANNER_URL, body: request, rejectRedirect: false,
        decode: (value) => ({ payload: isObject(value) ? value : {}, sessionConfirmed: true }),
    });
}

/** Experiment-only seed operation; production only builds restore requests. */
async function callSeedPlanner(
    fetch: FetchLike, apiKey: string, request: PlannerRequest, slot: string, endpoint?: string,
): Promise<PlannerReply> {
    const body = {
        model: request.model,
        messages: [{ role: "system", content: request.instructions }, ...request.input.map(({ role, content }) => ({ role, content }))],
        max_tokens: request.max_output_tokens, temperature: request.temperature, top_p: request.top_p,
        chat_template_kwargs: { enable_thinking: false },
        response_format: { type: "json_schema", json_schema: {
            name: request.text.format.name, schema: request.text.format.schema, strict: request.text.format.strict,
        } },
        strata_prefix: request.strata_prefix, strata_session: { save: slot }, stream: false,
    };
    return callPlannerTransport({ fetch, apiKey, request, endpoint: endpoint ?? PLANNER_CHAT_URL, body,
        rejectRedirect: endpoint !== undefined,
        decode: (value) => {
            const parsed = isObject(value) ? value : {};
            const choice = Array.isArray(parsed.choices) && isObject(parsed.choices[0]) ? parsed.choices[0] : {};
            const message = isObject(choice.message) ? choice.message : {};
            const session = isObject(parsed.session) ? parsed.session : {};
            const saved = isObject(session.saved) ? session.saved : {};
            const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
            return {
                payload: {
                    model: parsed.model,
                    status: choice.finish_reason === "stop" ? "completed" : choice.finish_reason === "length" ? "incomplete" : null,
                    output: [{ type: "message", role: message.role, content: [{ type: "output_text", text: message.content }] }],
                    usage: parsed.usage,
                },
                sessionConfirmed: count(saved.tokens) && count(saved.bytes) && !Object.hasOwn(session, "save_error"),
            };
        },
    });
}

export async function callPlannerWithRepair(
    request: PlannerRequest,
    context: RuntimeContext,
    planner: PlannerCall | StrataPlanner,
    secret: string | null = null,
    repairPrompt: string = readFileSync(PLANNER_REPAIR_PATH, "utf8"),
): Promise<PlanValidation> {
    if (typeof planner === "function") return sharedCallPlannerWithRepair(request, context, planner, secret, repairPrompt);
    const session: unknown = planner.strataSession;
    if (!isObject(session) || Object.keys(session).length !== 1 ||
        !((typeof session.save === "string" && session.save.length > 0) ||
          (typeof session.restore === "string" && session.restore.length > 0))) {
        fail("strataSession must contain exactly one non-empty save or restore slot");
    }
    if (typeof planner.fetch !== "function" || !secret) fail("Strata planner requires fetch and API key");
    if (planner.strataEndpoint !== undefined) validateStrataEndpoint(planner.strataEndpoint);
    const apiKey = secret;
    const call: PlannerCall = "save" in planner.strataSession
        ? (current) => callSeedPlanner(planner.fetch, apiKey, current, planner.strataSession.save!, planner.strataEndpoint)
        : (current) => callRestorePlanner(planner.fetch, apiKey, current, planner.strataSession.restore!, planner.strataEndpoint ?? PLANNER_CHAT_URL, planner.strataEndpoint !== undefined);
    return sharedCallPlannerWithRepair(request, context, call, secret, repairPrompt, false, !("save" in planner.strataSession));
}

/** Pure validation never substitutes a fallback plan. */
export async function validatePlan(
    prompt: string,
    question: string,
    context: RuntimeContext,
    planner: PlannerCall | StrataPlanner,
    secret: string | null = null,
    ontology: RuntimeContext | string = context,
    repairPrompt: string = readFileSync(PLANNER_REPAIR_PATH, "utf8"),
): Promise<PlanValidation> {
    return callPlannerWithRepair(plannerRequest(question, ontology, prompt), context, planner, secret, repairPrompt);
}

export async function resolvePlan(
    prompt: string,
    question: string,
    context: RuntimeContext,
    planner: PlannerCall | RestorePlanner,
    secret: string | null = null,
    ontology: RuntimeContext | string = context,
    repairPrompt: string = readFileSync(PLANNER_REPAIR_PATH, "utf8"),
): Promise<PlanResolution> {
    if (typeof planner !== "function" && (!isObject(planner.strataSession) || !("restore" in planner.strataSession))) {
        fail("a resolved plan can only restore a strataSession");
    }
    const validation = await validatePlan(prompt, question, context, planner, secret, ontology, repairPrompt);
    if (validation.valid && validation.groups !== null) {
        return {
            groups: validation.groups,
            embedding_queries: validation.embedding_queries,
            valid: true,
            error: null,
            fallback: false,
            usage: validation.usage,
            latencyMs: validation.latencyMs,
            firstPassValid: validation.firstPassValid,
            retryCount: validation.retryCount,
            totalAttempts: validation.totalAttempts,
            attempts: validation.attempts,
        };
    }
    const fallback = typeof planner === "function" ? fallbackPlan(question) : null;
    return {
        groups: fallback === null ? [] : [fallback],
        embedding_queries: null,
        valid: false,
        error: validation.error,
        fallback: fallback !== null,
        usage: validation.usage,
        latencyMs: validation.latencyMs,
        firstPassValid: validation.firstPassValid,
        retryCount: validation.retryCount,
        totalAttempts: validation.totalAttempts,
        attempts: validation.attempts,
    };
}

// ---------------------------------------------------------------------------
// Planner-only validity seam (external driver). No finder or fallback;
// one row per question with its bounded request attempts.
// ---------------------------------------------------------------------------

export interface PlannerValidationRow {
    /** 1-based pass over the frozen question set. */
    pass: number;
    questionId: string;
    questionNumber: number;
    httpStatus: number | null;
    errorType: string | null;
    errorMessage: string | null;
    responseStatus: string | null;
    firstPassValid: boolean;
    plannerValid: boolean;
    retryCount: number;
    totalAttempts: number;
    attempts: PlannerAttempt[];
    /** Exact parser or server error class; null when the plan is valid. */
    error: string | null;
    /** Sanitized planner output when available. */
    output: string | null;
    usage: Record<string, number> | null;
    latencyMs: number | null;
}

export interface PlannerValidationReport {
    rows: PlannerValidationRow[];
    attempted: number;
    totalRequests: number;
    firstPassValid: number;
    valid: number;
    retryCount: number;
    failed: number;
    failures: Record<string, number>;
    stopped: string | null;
}

/**
 * Runs `PLANNER_VALIDATION_PASSES` sequential passes over the selected questions,
 * with up to three requests each and no fallback or finder.
 */
export async function validatePlannerQuestions(
    prompt: string,
    questions: Question[],
    context: RuntimeContext,
    planner: PlannerCall | RestorePlanner,
    secret: string | null = null,
    ontology: RuntimeContext | string = context,
    questionNumbers: number[] = questions.map((_, index) => index + 1),
    repairPrompt: string = readFileSync(PLANNER_REPAIR_PATH, "utf8"),
): Promise<PlannerValidationReport> {
    if (typeof planner !== "function" && (!isObject(planner.strataSession) || !("restore" in planner.strataSession))) {
        fail("question validation can only restore a strataSession");
    }
    const rows: PlannerValidationRow[] = [];
    for (let pass = 1; pass <= PLANNER_VALIDATION_PASSES; pass += 1) {
        for (const [index, question] of questions.entries()) {
            const validation = await validatePlan(prompt, question.query, context, planner, secret, ontology, repairPrompt);
            rows.push({
                pass,
                questionId: question.id,
                questionNumber: questionNumbers[index]!,
                httpStatus: validation.httpStatus,
                errorType: validation.errorType,
                errorMessage: validation.errorMessage,
                responseStatus: validation.responseStatus,
                firstPassValid: validation.firstPassValid,
                plannerValid: validation.valid,
                retryCount: validation.retryCount,
                totalAttempts: validation.totalAttempts,
                attempts: validation.attempts,
                error: validation.error,
                output: validation.content,
                usage: validation.usage,
                latencyMs: validation.latencyMs,
            });
        }
    }
    const failures: Record<string, number> = {};
    for (const row of rows) {
        if (row.error !== null) failures[row.error] = (failures[row.error] ?? 0) + 1;
    }
    const valid = rows.filter((row) => row.plannerValid).length;
    return {
        rows,
        attempted: rows.length,
        totalRequests: rows.reduce((sum, row) => sum + row.totalAttempts, 0),
        firstPassValid: rows.filter((row) => row.firstPassValid).length,
        valid,
        retryCount: rows.reduce((sum, row) => sum + row.retryCount, 0),
        failed: rows.length - valid,
        failures,
        stopped: null,
    };
}

// ---------------------------------------------------------------------------
// Frozen corpus loading (manifest + corpus are read-only inputs).
// ---------------------------------------------------------------------------

export interface FrozenCorpus {
    files: CorpusFile[];
    questions: Question[];
    /** SHA-256 of the exact manifest bytes this load parsed. */
    manifestSha256: string;
}

/**
 * SHA-256 of the exact development projection, in manifest order: the value the
 * real entry pins before any planner request or artifact is created.
 */
export function developmentProjectionDigest(questions: Question[]): string {
    return hash(JSON.stringify(questions.filter((question) => question.split === "development")));
}

function validateCorpusFile(raw: unknown, index: number, root: string): CorpusFile {
    const label = `manifest.files[${index}]`;
    if (!isObject(raw)) fail(`${label} must be an object`);
    const project = cleanKey(raw.project, `${label}.project`);
    const source_path = cleanRelative(raw.source_path, `${label}.source_path`, ".md");
    const copy = cleanRelative(raw.copy, `${label}.copy`, ".jsonl");
    if (typeof raw.commit !== "string" || !/^[0-9a-f]{40}$/.test(raw.commit)) {
        fail(`${label}.commit must be a 40-character git sha`);
    }
    if (typeof raw.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.sha256)) {
        fail(`${label}.sha256 must be a sha256 hex digest`);
    }
    if (typeof raw.bytes !== "number" || !Number.isSafeInteger(raw.bytes) || raw.bytes <= 0) {
        fail(`${label}.bytes must be a positive integer`);
    }
    if (typeof raw.sections !== "number" || !Number.isSafeInteger(raw.sections) || raw.sections <= 0) {
        fail(`${label}.sections must be a positive integer`);
    }
    const path = inside(root, copy);
    if (!existsSync(path)) fail(`frozen corpus file missing: ${copy}`);
    const contents = readFileSync(path);
    if (contents.length !== raw.bytes || hash(contents) !== raw.sha256) {
        fail(`frozen corpus digest differs: ${copy}`);
    }
    return {
        project,
        source_path,
        commit: raw.commit,
        original: typeof raw.original === "string" ? raw.original : path,
        copy,
        sha256: raw.sha256,
        bytes: raw.bytes,
        sections: raw.sections,
    };
}

function validateQuestion(raw: unknown, index: number, files: CorpusFile[]): Question {
    const label = `manifest.questions[${index}]`;
    if (!isObject(raw)) fail(`${label} must be an object`);
    const id = cleanString(raw.id, `${label}.id`, MAX_PLANNER_STRING);
    const query = cleanBlock(raw.query, `${label}.query`, MAX_QUESTION);
    const split = raw.split;
    if (split !== "development" && split !== "holdout") {
        fail(`${label}.split must be development or holdout`);
    }
    const caseList = asArray(raw.case, `${label}.case`).map((item, itemIndex) =>
        cleanString(item, `${label}.case[${itemIndex}]`, MAX_PLANNER_STRING),
    );
    const noHit = raw.noHit;
    if (typeof noHit !== "boolean") fail(`${label}.noHit must be a boolean`);
    const gold = asArray(raw.gold, `${label}.gold`).map((item, goldIndex) => {
        const goldLabel = `${label}.gold[${goldIndex}]`;
        if (!isObject(item)) fail(`${goldLabel} must be an object`);
        const source_path = cleanRelative(item.source_path, `${goldLabel}.source_path`, ".md");
        const file = files.find((candidate) => candidate.source_path === source_path);
        if (!file) fail(`${goldLabel} is not a frozen corpus source: ${source_path}`);
        const byte_start = item.byte_start;
        const byte_end = item.byte_end;
        if (typeof byte_start !== "number" || !Number.isSafeInteger(byte_start) || byte_start < 0) {
            fail(`${goldLabel}.byte_start must be a non-negative integer`);
        }
        if (typeof byte_end !== "number" || !Number.isSafeInteger(byte_end) || byte_end <= byte_start) {
            fail(`${goldLabel}.byte_end must be an integer greater than byte_start`);
        }
        if (byte_end > file.bytes) fail(`${goldLabel} exceeds the frozen file`);
        return { source_path, byte_start, byte_end };
    });
    if (noHit !== (gold.length === 0)) fail(`${label}.noHit and gold disagree`);
    return { id, split, case: caseList, query, noHit, gold };
}

export function loadCorpus(paths: Paths): FrozenCorpus {
    if (!existsSync(paths.manifest)) fail(`frozen manifest not found: ${paths.manifest}`);
    const manifestBytes = readFileSync(paths.manifest);
    let manifest: unknown;
    try {
        manifest = JSON.parse(manifestBytes.toString("utf8"));
    } catch {
        return fail(`frozen manifest is not valid JSON: ${paths.manifest}`);
    }
    if (!isObject(manifest)) fail("frozen manifest must be one JSON object");
    if (manifest.schemaVersion !== 1) fail("unsupported frozen manifest schemaVersion");
    const files = asArray(manifest.files, "manifest.files").map((raw, index) =>
        validateCorpusFile(raw, index, paths.corpus),
    );
    const sources = new Set<string>();
    const copies = new Set<string>();
    for (const file of files) {
        if (sources.has(file.source_path)) fail(`duplicate source in manifest: ${file.source_path}`);
        if (copies.has(file.copy)) fail(`duplicate copy path in manifest: ${file.copy}`);
        sources.add(file.source_path);
        copies.add(file.copy);
    }
    const questions = asArray(manifest.questions, "manifest.questions").map((raw, index) =>
        validateQuestion(raw, index, files),
    );
    if (!questions.length) fail("frozen manifest has no questions");
    const ids = new Set<string>();
    for (const question of questions) {
        if (ids.has(question.id)) fail(`duplicate question id: ${question.id}`);
        ids.add(question.id);
    }
    const records = new Map<string, Segment[]>();
    for (const question of questions) {
        for (const gold of question.gold) {
            let rows = records.get(gold.source_path);
            if (!rows) {
                const file = files.find((candidate) => candidate.source_path === gold.source_path)!;
                rows = parseRecords(readFileSync(inside(paths.corpus, file.copy), "utf8"), file.copy);
                records.set(gold.source_path, rows);
            }
            if (!rows.some((record) => record.byte_start === gold.byte_start && record.byte_end === gold.byte_end)) {
                fail(`${question.id}: gold is not an exact frozen record`);
            }
        }
    }
    return { files, questions, manifestSha256: hash(manifestBytes) };
}

// ---------------------------------------------------------------------------
// Scope resolution and per-mode retrieval.
// ---------------------------------------------------------------------------

export function resolveScope(
    projects: string[],
    categories: string[],
    context: RuntimeContext,
    files: CorpusFile[],
): Set<string> | null {
    if (!projects.length && !categories.length) return null;
    const selected = projects.length
        ? new Set(projects)
        : new Set(
              context.projects
                  .filter((project) => categories.includes(project.category))
                  .map((project) => project.id),
          );
    return new Set(files.filter((file) => selected.has(file.project)).map((file) => file.source_path));
}

export interface Found {
    source_path: string;
    byte_start: number;
    byte_end: number;
    text: string;
    fuzzyScore?: number;
}

interface LiteralResult {
    found: Found[];
    scopedCount: number | null;
    globalFallback: boolean;
}

const foundKey = (found: { source_path: string; byte_start: number; byte_end: number }): string =>
    `${found.source_path}\0${found.byte_start}\0${found.byte_end}`;

/**
 * Adapter to the legacy literal helper. The FFF pagination cursor is opaque, so
 * the only difference between the two declarations is its static type.
 */
function legacyFinder(finder: Finder): Parameters<typeof findSections>[0] {
    return {
        multiGrep: (options) =>
            finder.multiGrep({ ...options, cursor: options.cursor as GrepCursor | null }),
        waitForScan: (ms) => finder.waitForScan(ms),
        waitForIndexReady: (ms) => finder.waitForIndexReady(ms),
        destroy: () => finder.destroy(),
    };
}

function literalSearch(
    finder: Finder,
    root: string,
    files: CorpusFile[],
    group: LiteralGroup,
    scope: Set<string> | null,
): Found[] {
    const terms = unique(group.keywords);
    const results = new Map<string, Found>();
    const adapter = legacyFinder(finder);
    for (const term of terms) {
        for (const segment of findSections(adapter, root, files, [term], scope)) {
            if (!group.must_keywords.every((must) => segment.text.includes(must))) continue;
            results.set(foundKey(segment), {
                source_path: segment.source_path,
                byte_start: segment.byte_start,
                byte_end: segment.byte_end,
                text: segment.text,
            });
        }
    }
    return [...results.values()];
}

export function orderLiteral(found: Found[], group: LiteralGroup): Found[] {
    const keywords = unique(group.keywords);
    return found
        .map((hit) => ({
            hit,
            keywordCoverage: keywords.filter((term) => hit.text.includes(term)).length,
        }))
        .sort(
            (a, b) =>
                b.keywordCoverage - a.keywordCoverage ||
                compare(a.hit.source_path, b.hit.source_path) ||
                a.hit.byte_start - b.hit.byte_start ||
                a.hit.byte_end - b.hit.byte_end,
        )
        .map((entry) => entry.hit);
}

function findLiteral(
    finder: Finder,
    root: string,
    files: CorpusFile[],
    group: LiteralGroup,
    scope: Set<string> | null,
): LiteralResult {
    const terms = unique(group.keywords);
    if (!terms.length) return { found: [], scopedCount: scope === null ? null : 0, globalFallback: false };
    if (scope === null) {
        const found = literalSearch(finder, root, files, group, null);
        return { found: orderLiteral(found, group), scopedCount: null, globalFallback: false };
    }
    const scoped = literalSearch(finder, root, files, group, scope);
    if (scoped.length >= SCOPE_FALLBACK_MINIMUM) {
        return { found: orderLiteral(scoped, group), scopedCount: scoped.length, globalFallback: false };
    }
    const global = literalSearch(finder, root, files, group, null);
    return { found: orderLiteral(global, group), scopedCount: scoped.length, globalFallback: true };
}

export function findFuzzy(
    finder: Finder,
    root: string,
    files: CorpusFile[],
    group: FuzzyGroup,
    scope: Set<string> | null,
): Found[] {
    const filesByCopy = new Map(files.map((file) => [file.copy, file]));
    const results = new Map<string, Found>();
    const seenCursors = new Set<string>();
    const maxFileSize = Math.max(...files.map((file) => file.bytes), 1) + 1;
    const maxMatchesPerFile = Math.max(...files.map((file) => file.sections), 1);
    const pageSize = files.reduce((sum, file) => sum + file.sections, 0) + 1;
    let cursor: GrepCursor | null = null;
    do {
        const page = finder.grep(group.query, {
            mode: "fuzzy",
            smartCase: true,
            maxFileSize,
            maxMatchesPerFile,
            pageSize,
            cursor,
        });
        if (!page.ok) fail(`FFF fuzzy grep failed: ${page.error}`);
        for (const match of page.value.items) {
            const file = filesByCopy.get(match.relativePath);
            if (!file) continue;
            if (scope !== null && !scope.has(file.source_path)) continue;
            const segment = loadRecord(inside(root, file.copy), match.lineNumber);
            const key = foundKey({ source_path: file.source_path, ...segment });
            if (results.has(key)) continue;
            const found: Found = { source_path: file.source_path, ...segment };
            if (typeof match.fuzzyScore === "number") found.fuzzyScore = match.fuzzyScore;
            results.set(key, found);
        }
        cursor = page.value.nextCursor;
        if (cursor != null) {
            const key = JSON.stringify(cursor);
            if (seenCursors.has(key)) fail(`FFF repeated its grep cursor: ${key}`);
            seenCursors.add(key);
        }
    } while (cursor != null);
    return [...results.values()];
}

interface PathResult {
    found: Found[];
    documents: string[];
}

/** Per-question state of the shared five-shard path supplement budget. */
export interface PathBudget {
    remaining: number;
    keys: Set<string>;
    perDocument: Map<string, number>;
}

export function createPathBudget(): PathBudget {
    return { remaining: MAX_PATH_SHARDS, keys: new Set(), perDocument: new Map() };
}

export function findPath(
    finder: Finder,
    root: string,
    files: CorpusFile[],
    group: PathGroup,
    scope: Set<string> | null,
    budget: PathBudget,
): PathResult {
    const filesByCopy = new Map(files.map((file) => [file.copy, file]));
    const pageSize = Math.max(files.length, 1);
    const seenSources = new Set<string>();
    const documents: CorpusFile[] = [];
    let pageIndex = 0;
    let collected = 0;
    for (;;) {
        const page = finder.fileSearch(group.query, { pageIndex, pageSize });
        if (!page.ok) fail(`FFF fileSearch failed: ${page.error}`);
        for (const item of page.value.items) {
            const file = filesByCopy.get(item.relativePath);
            if (!file) continue;
            if (scope !== null && !scope.has(file.source_path)) continue;
            if (seenSources.has(file.source_path)) continue;
            seenSources.add(file.source_path);
            documents.push(file);
        }
        collected += page.value.items.length;
        pageIndex += 1;
        if (!page.value.items.length || collected >= page.value.totalMatched) break;
        if (pageIndex > files.length + page.value.totalMatched) break;
    }
    const found: Found[] = [];
    for (const document of documents) {
        if (budget.remaining <= 0) break;
        const added = budget.perDocument.get(document.source_path) ?? 0;
        if (added >= MAX_PATH_RECORDS_PER_DOCUMENT) continue;
        const records = parseRecords(readFileSync(inside(root, document.copy), "utf8"), document.copy);
        for (const record of records.slice(0, MAX_PATH_RECORDS_PER_DOCUMENT)) {
            if (budget.remaining <= 0) break;
            if ((budget.perDocument.get(document.source_path) ?? 0) >= MAX_PATH_RECORDS_PER_DOCUMENT) break;
            const hit: Found = { source_path: document.source_path, ...record };
            const key = foundKey(hit);
            if (budget.keys.has(key)) continue;
            budget.keys.add(key);
            budget.perDocument.set(document.source_path, (budget.perDocument.get(document.source_path) ?? 0) + 1);
            budget.remaining -= 1;
            found.push(hit);
        }
    }
    return { found, documents: documents.map((document) => document.source_path) };
}

export interface GroupSummary {
    index: number;
    mode: QueryMode;
    projects: string[];
    categories: string[];
    scope: string[] | null;
    scopedCount: number | null;
    globalFallback: boolean;
    resultCount: number;
    pathDocuments: string[];
}

export interface GroupExecution extends GroupSummary {
    found: Found[];
}

export function executeGroup(
    finder: Finder,
    root: string,
    files: CorpusFile[],
    context: RuntimeContext,
    group: QueryGroup,
    index: number,
    budget: PathBudget = createPathBudget(),
): GroupExecution {
    const scope = resolveScope(group.projects, group.categories, context, files);
    const base = {
        index,
        mode: group.mode,
        projects: group.projects,
        categories: group.categories,
        scope: scope === null ? null : [...scope].sort(compare),
    };
    if (group.mode === "multiGrep_literal") {
        const result = findLiteral(finder, root, files, group, scope);
        return {
            ...base,
            scopedCount: result.scopedCount,
            globalFallback: result.globalFallback,
            resultCount: result.found.length,
            pathDocuments: [],
            found: result.found,
        };
    }
    if (group.mode === "grep_fuzzy") {
        const found = findFuzzy(finder, root, files, group, scope);
        return {
            ...base,
            scopedCount: null,
            globalFallback: false,
            resultCount: found.length,
            pathDocuments: [],
            found,
        };
    }
    const result = findPath(finder, root, files, group, scope, budget);
    return {
        ...base,
        scopedCount: null,
        globalFallback: false,
        resultCount: result.found.length,
        pathDocuments: result.documents,
        found: result.found,
    };
}

export function summarize(execution: GroupExecution): GroupSummary {
    return {
        index: execution.index,
        mode: execution.mode,
        projects: execution.projects,
        categories: execution.categories,
        scope: execution.scope,
        scopedCount: execution.scopedCount,
        globalFallback: execution.globalFallback,
        resultCount: execution.resultCount,
        pathDocuments: execution.pathDocuments,
    };
}

// ---------------------------------------------------------------------------
// Merge: planner order, round-robin, exact-key dedup, consecutive-text dedup.
// ---------------------------------------------------------------------------

export interface Shard extends Found {
    groups: number[];
    modes: QueryMode[];
}

export function mergeGroups(inputs: { mode: QueryMode; found: Found[] }[]): Shard[] {
    const merged: Shard[] = [];
    const byKey = new Map<string, Shard>();
    const positions = inputs.map(() => 0);
    let lastText: string | null = null;
    for (;;) {
        let advanced = false;
        for (let index = 0; index < inputs.length; index += 1) {
            const input = inputs[index]!;
            const position = positions[index]!;
            if (position >= input.found.length) continue;
            positions[index] = position + 1;
            advanced = true;
            const candidate = input.found[position]!;
            const key = foundKey(candidate);
            const known = byKey.get(key);
            if (known) {
                // Even after the cap, a selected exact key still records every
                // group and mode that reached it, plus its available fuzzy score.
                if (!known.groups.includes(index)) known.groups.push(index);
                if (!known.modes.includes(input.mode)) known.modes.push(input.mode);
                if (known.fuzzyScore === undefined && candidate.fuzzyScore !== undefined) {
                    known.fuzzyScore = candidate.fuzzyScore;
                }
                continue;
            }
            if (merged.length >= MAX_SHARDS) continue;
            if (candidate.text === lastText) continue;
            const shard: Shard = {
                source_path: candidate.source_path,
                byte_start: candidate.byte_start,
                byte_end: candidate.byte_end,
                text: candidate.text,
                groups: [index],
                modes: [input.mode],
            };
            if (candidate.fuzzyScore !== undefined) shard.fuzzyScore = candidate.fuzzyScore;
            merged.push(shard);
            byKey.set(key, shard);
            lastText = candidate.text;
        }
        if (!advanced) break;
    }
    return merged;
}

export function scoreShards(
    question: Question,
    shards: Shard[],
    files: CorpusFile[],
    records: Map<string, Segment[]>,
): ReturnType<typeof scoreGold> {
    const hits = shards.map((shard) => ({
        source_path: shard.source_path,
        byte_start: shard.byte_start,
        byte_end: shard.byte_end,
        text: shard.text,
        coverage: 0,
        identifierMatches: 0,
    }));
    return scoreGold(question, hits, files, records);
}

// ---------------------------------------------------------------------------
// Run orchestration and artifacts.
// ---------------------------------------------------------------------------

export interface RunDeps {
    fetch: FetchLike;
    openFinder: (root: string) => Promise<Finder>;
    preflight: (finder: Finder, root: string, files: CorpusFile[]) => void;
    /** Fixed for the real entry; temporary test fixtures inject their own digest. */
    approvedDevelopmentSha256: string;
    /** Fixed to the generator's CURRENT_COUNTS for the real entry; fixtures inject their own. */
    expectedContextCounts: Partial<RuntimeCounts>;
}

export interface RunOptions {
    /** Temporary run directory for tests; the real CLI always writes under OUTPUT. */
    runDir?: string;
    /** Planner ontology input; the CLI sets it from `--ontology`, default compact. */
    ontology?: OntologyMode;
    /** Temporary ontology record directory for tests; the real CLI reads records/ontology/rebuilt. */
    ontologyDir?: string;
    /** A run only restores; seed once through validatePlan. */
    strataSession?: { restore: string; save?: never };
    /** Isolated Chat Completions endpoint for an explicit Strata session. */
    strataEndpoint?: string;
}

async function openRealFinder(root: string): Promise<Finder> {
    const { FileFinder } = await import("@ff-labs/fff-bun");
    const created = FileFinder.create({ basePath: root, aiMode: true, disableWatch: true });
    if (!created.ok) fail(`FFF create failed: ${created.error}`);
    const finder: Finder = created.value;
    await waitForFinder(legacyFinder(finder));
    return finder;
}

const DEFAULT_DEPS: RunDeps = {
    fetch: (input, init) => fetch(input, init),
    openFinder: (root) => openRealFinder(root),
    preflight: (finder, root, files) => preflight(legacyFinder(finder), root, files),
    approvedDevelopmentSha256: APPROVED_DEVELOPMENT_SHA256,
    expectedContextCounts: CURRENT_COUNTS,
};

export interface RunRow {
    question: Question;
    questionId: string;
    questionNumber: number;
    firstPassValid: boolean;
    plannerValid: boolean;
    retryCount: number;
    totalAttempts: number;
    attempts: PlannerAttempt[];
    planner: {
        valid: boolean;
        error: string | null;
        fallback: boolean;
        usage: Record<string, number> | null;
        latencyMs: number | null;
    };
    plan: QueryGroup[];
    embedding_queries: string[] | null;
    groupCount: number;
    groups: GroupSummary[];
    scopeFallbacks: number[];
    results: Shard[];
    score: ReturnType<typeof scoreGold>;
    latencyMs: number;
}

function runName(): string {
    return `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(2).toString("hex")}`;
}

interface FffProvenance {
    package: string;
    version: string | null;
    surface: string;
}

function fffProvenance(): FffProvenance {
    let version: string | null = null;
    try {
        const require = createRequire(import.meta.url);
        const path = require.resolve("@ff-labs/fff-bun/package.json");
        const value = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown };
        if (typeof value.version === "string") version = value.version;
    } catch {
        version = null;
    }
    return {
        package: "@ff-labs/fff-bun",
        version,
        surface:
            "FileFinder.multiGrep + grep(fuzzy) + fileSearch; one instance per run; disableWatch: true",
    };
}

function usageTotal(
    rows: RunRow[],
    key: "prompt_tokens" | "completion_tokens" | "total_tokens",
): number | null {
    const values = rows.flatMap((row) => row.attempts.map((attempt) => attempt.usage?.[key]));
    return values.every((value) => typeof value === "number")
        ? (values as number[]).reduce((sum, value) => sum + value, 0)
        : null;
}

function loadRecords(cache: Map<string, Segment[]>, root: string, file: CorpusFile): Segment[] {
    const cached = cache.get(file.source_path);
    if (cached) return cached;
    const records = parseRecords(readFileSync(inside(root, file.copy), "utf8"), file.copy);
    cache.set(file.source_path, records);
    return records;
}

export async function run(
    paths: Paths = DEFAULT_PATHS,
    deps: RunDeps = DEFAULT_DEPS,
    options: RunOptions = {},
): Promise<{ runDir: string; rows: RunRow[] }> {
    const apiKey = process.env.STRATA_API_KEY;
    if (!apiKey) fail("STRATA_API_KEY is required");
    const { strataSession, strataEndpoint } = options;
    if (strataSession !== undefined && (!isObject(strataSession) || !("restore" in strataSession))) {
        fail("a run can only restore a strataSession");
    }
    if (strataEndpoint !== undefined) {
        if (strataSession === undefined) fail("Strata endpoint requires a strataSession");
        validateStrataEndpoint(strataEndpoint);
    }
    const endpoint = strataSession === undefined ? PLANNER_URL : strataEndpoint ?? PLANNER_CHAT_URL;
    const ontologyMode = options.ontology ?? DEFAULT_ONTOLOGY;
    if (!existsSync(paths.context)) fail(`runtime context not found: ${paths.context}`);
    if (!existsSync(paths.prompt)) fail(`planner prompt not found: ${paths.prompt}`);
    const corpus = loadCorpus(paths);
    const developmentQuestions = corpus.questions.filter(
        (question) => question.split === "development",
    );
    if (!developmentQuestions.length) fail("frozen manifest has no development questions");
    // Independent digest of the exact development projection, fixed for the real
    // entry and injected for temporary test fixtures.
    if (developmentProjectionDigest(developmentQuestions) !== deps.approvedDevelopmentSha256) {
        fail("development question projection differs from the approved digest");
    }
    const holdoutExcluded = corpus.questions.length - developmentQuestions.length;
    // One read, one byte identity: the digest is taken over the exact bytes that
    // are decoded below, so the artifacts cannot drift from the file on disk.
    const contextBytes = readFileSync(paths.context);
    const promptBytes = readFileSync(paths.prompt);
    const repairBytes = readFileSync(PLANNER_REPAIR_PATH);
    const contextSha256 = hash(contextBytes);
    const promptSha256 = hash(promptBytes);
    const context = parseContext(
        contextBytes.toString("utf8"),
        paths.context,
        deps.expectedContextCounts,
    );
    const promptResource: unknown = JSON.parse(promptBytes.toString("utf8"));
    if (!isObject(promptResource) || !Array.isArray(promptResource.instructions) ||
        !promptResource.instructions.every((part) => typeof part === "string")) {
        fail("planner prompt must contain an instructions array of strings");
    }
    const promptText = promptResource.instructions.join("\n\n");
    // Full mode loads and hashes the seven records before any artifact or request.
    const fullOntology =
        ontologyMode === "full" ? loadFullOntology(options.ontologyDir ?? ONTOLOGY_DIR) : null;
    const ontologyPayload: RuntimeContext | string =
        fullOntology === null ? context : fullOntology.markdown;
    const runDir = options.runDir ?? join(OUTPUT, "runs", runName());
    mkdirSync(runDir, { recursive: true });
    const startedAt = new Date().toISOString();
    const finder = await deps.openFinder(paths.corpus);
    try {
        deps.preflight(finder, paths.corpus, corpus.files);
        const rows: RunRow[] = [];
        const records = new Map<string, Segment[]>();
        for (const [index, question] of developmentQuestions.entries()) {
            const questionStart = performance.now();
            const resolution = await resolvePlan(
                promptText,
                question.query,
                context,
                strataSession === undefined
                    ? (request: PlannerRequest) => callPlanner(deps.fetch, apiKey, request)
                    : { fetch: deps.fetch, strataSession, strataEndpoint },
                apiKey,
                ontologyPayload,
                repairBytes.toString("utf8"),
            );
            const pathBudget = createPathBudget();
            const executions = resolution.groups.map((group, index) =>
                executeGroup(finder, paths.corpus, corpus.files, context, group, index, pathBudget),
            );
            const shards = mergeGroups(
                executions.map((execution) => ({ mode: execution.mode, found: execution.found })),
            );
            const recordMap = new Map<string, Segment[]>();
            for (const shard of shards) {
                const file = corpus.files.find((item) => item.source_path === shard.source_path);
                if (!file) fail(`result source is not in the frozen corpus: ${shard.source_path}`);
                recordMap.set(shard.source_path, loadRecords(records, paths.corpus, file));
            }
            const summaries = executions.map((execution) => summarize(execution));
            rows.push({
                question,
                questionId: question.id,
                questionNumber: index + 1,
                firstPassValid: resolution.firstPassValid,
                plannerValid: resolution.valid,
                retryCount: resolution.retryCount,
                totalAttempts: resolution.totalAttempts,
                // Normal runs have never persisted raw model responses.
                attempts: resolution.attempts.map((attempt) => ({ ...attempt, output: null })),
                planner: {
                    valid: resolution.valid,
                    error: resolution.error,
                    fallback: resolution.fallback,
                    usage: resolution.usage,
                    latencyMs: resolution.latencyMs,
                },
                plan: resolution.groups,
                embedding_queries: resolution.embedding_queries,
                groupCount: resolution.groups.length,
                groups: summaries,
                scopeFallbacks: summaries
                    .filter((summary) => summary.globalFallback)
                    .map((summary) => summary.index),
                results: shards,
                score: scoreShards(question, shards, corpus.files, recordMap),
                latencyMs: performance.now() - questionStart,
            });
        }
        const sourceHeads = unique(corpus.files.map((file) => file.commit)).sort(compare);
        const strataProvenance = strataEndpoint === undefined ? {} : { strataOperation: "restore" };
        const metadata = {
            schemaVersion: 1,
            startedAt,
            model: PLANNER_MODEL,
            endpoint,
            ...strataProvenance,
            temperature: PLANNER_TEMPERATURE,
            topP: PLANNER_TOP_P,
            maxOutputTokens: PLANNER_MAX_OUTPUT_TOKENS,
            reasoning: "none",
            strataPrefixMessages: PLANNER_PREFIX_MESSAGES,
            manifest: { path: paths.manifest, sha256: corpus.manifestSha256 },
            context: { path: paths.context, sha256: contextSha256 },
            prompt: { path: paths.prompt, sha256: promptSha256 },
            repairPrompt: { path: PLANNER_REPAIR_PATH, sha256: hash(repairBytes) },
            plannerRequests: rows.reduce((sum, row) => sum + row.totalAttempts, 0),
            firstPassValid: rows.filter((row) => row.firstPassValid).length,
            finalValid: rows.filter((row) => row.plannerValid).length,
            retriesUsed: rows.reduce((sum, row) => sum + row.retryCount, 0),
            ontology:
                fullOntology === null
                    ? { mode: "compact", path: paths.context, sha256: contextSha256 }
                    : {
                          mode: "full",
                          files: fullOntology.files,
                          sha256: fullOntology.sha256,
                          bytes: fullOntology.bytes,
                      },
            corpusRoot: paths.corpus,
            questions: {
                development: developmentQuestions.length,
                holdoutExcluded,
            },
            fff: fffProvenance(),
            sourceHeads,
            sourceHeadSource:
                "frozen manifest per-file commit fields; @ff-labs/fff-bun exposes no source-HEAD API",
            cache: {
                namespace: CACHE_NAMESPACE,
                used: false,
                frecencyDbPathSupplied: false,
                historyDbPathSupplied: false,
                reason:
                    "the SDK exposes no cache-directory API, only optional frecency/history databases; both are omitted so fuzzy and path ordering never depend on prior query history",
            },
            limits: {
                maxGroups: MAX_GROUPS,
                maxLiteralPatternsPerGroup: MAX_LITERAL_PATTERNS,
                maxPlannerString: MAX_PLANNER_STRING,
                maxShards: MAX_SHARDS,
                maxPathShards: MAX_PATH_SHARDS,
                maxPathRecordsPerDocument: MAX_PATH_RECORDS_PER_DOCUMENT,
                scopeFallbackMinimum: SCOPE_FALLBACK_MINIMUM,
            },
        };
        const artifact = {
            schemaVersion: 1,
            startedAt,
            model: PLANNER_MODEL,
            endpoint,
            ...strataProvenance,
            rows,
            totals: {
                prompt_tokens: usageTotal(rows, "prompt_tokens"),
                completion_tokens: usageTotal(rows, "completion_tokens"),
                total_tokens: usageTotal(rows, "total_tokens"),
            },
        };
        writeFileSync(join(runDir, "metadata.json"), json(metadata));
        writeFileSync(join(runDir, "run.json"), json(artifact));
        return { runDir, rows };
    } finally {
        finder.destroy();
    }
}

export async function verifyFff(
    paths: Paths = DEFAULT_PATHS,
    deps: Pick<RunDeps, "openFinder" | "preflight"> = DEFAULT_DEPS,
): Promise<void> {
    const corpus = loadCorpus(paths);
    const finder = await deps.openFinder(paths.corpus);
    try {
        deps.preflight(finder, paths.corpus, corpus.files);
        console.log(
            "FFF JSONL preflight passed: Chinese, identifier, long escaped record and complete line loading",
        );
        await verifyFuzzyAndPath(finder, paths.corpus, corpus);
    } finally {
        finder.destroy();
    }
}

/**
 * Bounded native probes for the two non-literal modes. They only establish that
 * the installed binary returns the known exact term through fuzzy grep and
 * discovers a known document through path search; no typo threshold is claimed.
 */
async function verifyFuzzyAndPath(finder: Finder, root: string, corpus: FrozenCorpus): Promise<void> {
    const file = corpus.files.find((item) => item.source_path === PROBE_SOURCE);
    if (!file) fail(`FFF fuzzy probe source missing: ${PROBE_SOURCE}`);
    const maxFileSize = Math.max(...corpus.files.map((item) => item.bytes), 1) + 1;
    let fuzzyFound = false;
    // A candidate that names the file but not the target record is approximate,
    // not a failure: the exact record may still arrive on a later page.
    let skipped: string | null = null;
    let cursor: GrepCursor | null = null;
    for (let page = 0; page < FUZZY_PROBE_PAGES && !fuzzyFound; page += 1) {
        const result = finder.grep(PROBE_TERM, {
            mode: "fuzzy",
            smartCase: true,
            maxFileSize,
            pageSize: FUZZY_PROBE_PAGE_SIZE,
            cursor,
        });
        if (!result.ok) fail(`FFF fuzzy probe failed: ${result.error}`);
        for (const item of result.value.items) {
            if (item.relativePath !== file.copy) continue;
            // A path match alone proves nothing: load the line it names and
            // require the probe term inside that complete JSONL record, plus a
            // finite fuzzy score. Only then does the probe pass.
            const record = loadRecord(inside(root, file.copy), item.lineNumber);
            const termPresent = record.text.includes(PROBE_TERM);
            const scoreFinite =
                typeof item.fuzzyScore === "number" && Number.isFinite(item.fuzzyScore);
            if (!termPresent || !scoreFinite) {
                if (skipped === null) {
                    skipped = termPresent
                        ? `FFF fuzzy probe returned no finite fuzzy score for ${file.copy}`
                        : `FFF fuzzy probe matched a line without the exact term in ${file.copy}`;
                }
                continue;
            }
            fuzzyFound = true;
            break;
        }
        cursor = result.value.nextCursor;
        if (cursor === null) break;
    }
    if (!fuzzyFound) {
        fail(skipped ?? `FFF fuzzy probe found no exact term in ${file.copy}`);
    }
    console.log(`FFF fuzzy probe passed: exact term ${PROBE_TERM} reached ${file.copy}`);

    const document = basename(file.source_path);
    let pathFound = false;
    let pageIndex = 0;
    let collected = 0;
    for (let page = 0; page < FUZZY_PROBE_PAGES && !pathFound; page += 1) {
        const result = finder.fileSearch(document, { pageIndex, pageSize: PATH_PROBE_PAGE_SIZE });
        if (!result.ok) fail(`FFF path probe failed: ${result.error}`);
        pathFound = result.value.items.some((item) => item.relativePath === file.copy);
        collected += result.value.items.length;
        pageIndex += 1;
        if (!result.value.items.length || collected >= result.value.totalMatched) break;
    }
    if (!pathFound) fail(`FFF path probe did not discover ${file.copy} from ${document}`);
    console.log(`FFF path probe passed: ${document} discovered ${file.copy}`);
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------

const PATH_FLAGS = ["manifest", "corpus", "context", "prompt"] as const;

function parseOntologyMode(value: string): OntologyMode {
    if (value === "compact" || value === "full") return value;
    fail("--ontology must be compact or full");
}

export function parseArgs(
    args: string[],
    base: Paths = DEFAULT_PATHS,
): { command: "run" | "verify-fff"; paths: Paths; ontology: OntologyMode } {
    const command = args[0];
    if (command !== "run" && command !== "verify-fff") {
        fail(
            "usage: wiki-recall.ts run|verify-fff [--ontology=compact|full] [--manifest=...] [--corpus=...] [--context=...] [--prompt=...]",
        );
    }
    const paths = { ...base };
    let ontology = DEFAULT_ONTOLOGY;
    const seen = new Set<string>();
    for (const arg of args.slice(1)) {
        const match = /^--([a-z]+)=(.*)$/.exec(arg);
        if (!match) fail(`unexpected argument: ${arg}`);
        const key = match[1]!;
        if (key === "ontology") {
            if (seen.has(key)) fail("duplicate option: --ontology");
            seen.add(key);
            ontology = parseOntologyMode(match[2]!);
            continue;
        }
        if (!(PATH_FLAGS as readonly string[]).includes(key)) fail(`unknown option: --${key}`);
        if (seen.has(key)) fail(`duplicate option: --${key}`);
        seen.add(key);
        const value = match[2]!;
        if (!value) fail(`--${key} requires a value`);
        paths[key as keyof Paths] = value;
    }
    return { command, paths, ontology };
}

export async function main(argv: string[] = process.argv.slice(2), base: Paths = DEFAULT_PATHS): Promise<void> {
    const { command, paths, ontology } = parseArgs(argv, base);
    if (command === "verify-fff") {
        await verifyFff(paths);
        return;
    }
    const { runDir, rows } = await run(paths, undefined, { ontology });
    console.log(`saved ${rows.length} question records to ${runDir}`);
}

if (import.meta.main) {
    main().catch((error: unknown) => {
        console.error(redactForLog(messageOf(error), process.env.STRATA_API_KEY ?? null));
        process.exitCode = 1;
    });
}