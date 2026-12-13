import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    buildRuntimeContext,
    buildRuntimeContextFromMarkdown,
    CURRENT_COUNTS,
    deriveExpectedCounts,
    parseCategoryMarkdown,
    parseProjectCardsMarkdown,
    type ProjectCard,
    renderRuntimeContextText,
    RUNTIME_CONTEXT_PATH,
    validateRuntimeContext,
    type WikiCategoryRelation,
    type WikiProject,
    type WikiRuntimeContext,
    type WikiTerm,
    writeRuntimeContextFile,
} from "./build-wiki-runtime-context";

const CATEGORIES_FIXTURE = `# Fixture categories

Status: fixture only.

## 1. Category records

| \`id\` | Label | Scope |
|---|---|---|
| \`services\` | Services | Other system services. |
| \`agents\` | Agents | Agent and host behavior. |
| \`models\` | Models | Portable model facts. |
| \`inference\` | Inference | Model-serving engines. |
| \`extensions\` | Extensions | Plugins and integrations. |

## 3. Category relationship table

| Subject category | Relation | Object category | Routing meaning | Limit |
|---|---|---|---|---|
| \`extensions\` | \`plugin_of\` | \`agents\` | Hint only. | Not a compatibility claim. |
| \`models\` | \`runs_on\` | \`inference\` | Hint only. | Not a compatibility claim. |
`;

const CARDS_FIXTURE = `# Fixture cards

## Beta Project

\`\`\`yaml
id: beta
name: Beta Project
category: extensions
summary: Beta Project is a fixture extension.
aliases: []
source_roots:
  - plugin/beta.md
terms:
  - name: beta_cli
    kind: command
    project: beta
    aliases: []
    evidence: "plugin/beta.md:4"
    status: verified
  - name: beta-config
    kind: config
    project: beta
    aliases:
      - beta.toml
    evidence: "plugin/beta.md:9"
    status: verified
status: candidate
evidence:
  identity:
    - "plugin/beta.md:4"
notes:
  - Fixture note retained outside the projection.
\`\`\`

## Alpha

\`\`\`yaml
id: alpha
name: Alpha
category: agents
summary: Alpha is a fixture agent host.
aliases:
  - alpha
  - alpha-host
terms: []
status: verified
evidence: {}
notes: []
\`\`\`
`;

function fixtureContext(): WikiRuntimeContext {
    return buildRuntimeContextFromMarkdown(CATEGORIES_FIXTURE, CARDS_FIXTURE);
}

function card(overrides: Partial<ProjectCard> = {}): ProjectCard {
    return {
        id: "alpha",
        name: "Alpha",
        category: "agents",
        summary: "Alpha is a fixture agent host.",
        aliases: [],
        terms: [],
        ...overrides,
    };
}

/** The two relations `CATEGORIES.md` §3 approves, as a valid envelope needs them. */
const APPROVED_RELATIONS_FIXTURE: readonly WikiCategoryRelation[] = [
    { subject: "extensions", relation: "plugin_of", object: "agents" },
    { subject: "models", relation: "runs_on", object: "inference" },
];

const temporary: string[] = [];

afterAll(() => {
    for (const path of temporary) rmSync(path, { recursive: true, force: true });
});

describe("parseCategoryMarkdown", () => {
    it("reads the category rows and both relation triples", () => {
        const parsed = parseCategoryMarkdown(CATEGORIES_FIXTURE);

        expect(parsed.categories).toHaveLength(5);
        expect(parsed.categories[0]).toEqual({
            id: "services",
            label: "Services",
            scope: "Other system services.",
        });
        expect(parsed.relations).toEqual([
            { subject: "extensions", relation: "plugin_of", object: "agents" },
            { subject: "models", relation: "runs_on", object: "inference" },
        ]);
    });

    it("fails loudly on a short category row instead of dropping it", () => {
        const broken = CATEGORIES_FIXTURE.replace(
            "| `services` | Services | Other system services. |",
            "| `services` | Services |",
        );
        expect(() => parseCategoryMarkdown(broken)).toThrow(/expected 3 cells, found 2/);
    });

    it("fails when the relation table is missing", () => {
        const broken = CATEGORIES_FIXTURE.slice(0, CATEGORIES_FIXTURE.indexOf("## 3."));
        expect(() => parseCategoryMarkdown(broken)).toThrow(/Subject category .* not found/);
    });

    it("requires the separator row right after each table header", () => {
        const markdown = readFileSync(
            join(import.meta.dir, "../../../assets/wiki/CATEGORIES.md"),
            "utf8",
        );
        const separator = "|---|---|---|\n";
        expect(markdown).toContain(separator);

        // Deleting the separator line together with its newline must fail parsing.
        expect(() => parseCategoryMarkdown(markdown.replace(separator, ""))).toThrow(
            /separator row/,
        );

        // The separator must also be as wide as the header.
        expect(() => parseCategoryMarkdown(markdown.replace(separator, "|---|\n"))).toThrow(
            /expected 3 separator cells, found 1/,
        );
    });

    it("accepts CRLF and CR line endings", () => {
        const crlf = CATEGORIES_FIXTURE.replace(/\n/g, "\r\n");
        const cr = CATEGORIES_FIXTURE.replace(/\n/g, "\r");

        expect(parseCategoryMarkdown(crlf)).toEqual(parseCategoryMarkdown(CATEGORIES_FIXTURE));
        expect(parseCategoryMarkdown(cr)).toEqual(parseCategoryMarkdown(CATEGORIES_FIXTURE));
    });
});

describe("parseProjectCardsMarkdown", () => {
    it("parses projected fields and nested terms, keeping storage fields out", () => {
        const cards = parseProjectCardsMarkdown(CARDS_FIXTURE);

        expect(cards).toEqual([
            {
                id: "beta",
                name: "Beta Project",
                category: "extensions",
                summary: "Beta Project is a fixture extension.",
                aliases: [],
                terms: [
                    { name: "beta_cli", project: "beta", aliases: [] },
                    { name: "beta-config", project: "beta", aliases: ["beta.toml"] },
                ],
            },
            {
                id: "alpha",
                name: "Alpha",
                category: "agents",
                summary: "Alpha is a fixture agent host.",
                aliases: ["alpha", "alpha-host"],
                terms: [],
            },
        ]);
    });

    it("accepts CRLF line endings", () => {
        const crlf = CARDS_FIXTURE.replace(/\n/g, "\r\n");
        expect(parseProjectCardsMarkdown(crlf)).toEqual(parseProjectCardsMarkdown(CARDS_FIXTURE));
    });

    it("rejects an unterminated yaml block", () => {
        const broken = CARDS_FIXTURE.replace("notes: []\n```", "notes: []");
        expect(() => parseProjectCardsMarkdown(broken)).toThrow(/unterminated yaml block/);
    });

    it("rejects invalid yaml instead of skipping the card", () => {
        const broken = CARDS_FIXTURE.replace("category: agents", "category: [agents");
        expect(() => parseProjectCardsMarkdown(broken)).toThrow(/invalid yaml/);
    });

    it("rejects a card without a required field", () => {
        const broken = CARDS_FIXTURE.replace("summary: Alpha is a fixture agent host.\n", "");
        expect(() => parseProjectCardsMarkdown(broken)).toThrow(
            /summary: expected a non-empty string/,
        );
    });

    it("rejects a non-string alias", () => {
        const broken = CARDS_FIXTURE.replace("  - alpha-host", "  - 42");
        expect(() => parseProjectCardsMarkdown(broken)).toThrow(
            /aliases entry: expected a non-empty string/,
        );
    });

    it("rejects an excluded card and an unknown status", () => {
        const excluded = CARDS_FIXTURE.replace(
            "status: verified\nevidence: {}",
            "status: excluded\nevidence: {}",
        );
        expect(() => parseProjectCardsMarkdown(excluded)).toThrow(
            /excluded project cards are not projected/,
        );

        const unknown = CARDS_FIXTURE.replace("status: candidate", "status: rejected");
        expect(() => parseProjectCardsMarkdown(unknown)).toThrow(/unknown status "rejected"/);
    });
});

describe("buildRuntimeContext", () => {
    it("restores the five-schema category order and sorts projects and terms", () => {
        const context = fixtureContext();

        expect(context.schemaVersion).toBe(1);
        expect(context.categories.map(({ id }) => id)).toEqual([
            "agents",
            "models",
            "inference",
            "services",
            "extensions",
        ]);
        expect(context.projects.map(({ id }) => id)).toEqual(["alpha", "beta"]);
        expect(context.terms).toEqual([
            { name: "beta-config", project: "beta", aliases: ["beta.toml"] },
            { name: "beta_cli", project: "beta" },
        ]);
    });

    it("omits aliases entirely when a card or term has none", () => {
        const context = fixtureContext();
        const beta = context.projects.find(({ id }) => id === "beta");
        const alpha = context.projects.find(({ id }) => id === "alpha");

        expect(beta).toEqual({
            id: "beta",
            name: "Beta Project",
            category: "extensions",
            summary: "Beta Project is a fixture extension.",
        });
        expect(Object.keys(beta as WikiProject)).toEqual(["id", "name", "category", "summary"]);
        expect(alpha?.aliases).toEqual(["alpha", "alpha-host"]);
        expect(Object.keys(context.terms[1] as WikiTerm)).toEqual(["name", "project"]);
        expect(renderRuntimeContextText(context)).not.toContain('"aliases": []');
    });

    it("keeps a candidate card candidate and never invents storage fields", () => {
        const context = fixtureContext();
        const beta = context.projects.find(({ id }) => id === "beta");

        expect(beta).not.toHaveProperty("status");
        expect(beta).not.toHaveProperty("evidence");
        expect(beta).not.toHaveProperty("notes");
        expect(beta).not.toHaveProperty("source_roots");
        expect(context.terms[0]).not.toHaveProperty("kind");
        expect(context.terms[0]).not.toHaveProperty("evidence");
        expect(context.terms[0]).not.toHaveProperty("status");
    });

    it("renders identical bytes for identical records", () => {
        const first = renderRuntimeContextText(fixtureContext());
        const second = renderRuntimeContextText(fixtureContext());

        expect(first).toBe(second);
        expect(first.endsWith("}\n")).toBe(true);
        expect(first.split("\n")[1]).toBe('  "schemaVersion": 1,');
        expect(JSON.parse(first)).toEqual(fixtureContext());
    });

    it("fails when a card names an unknown category", () => {
        const broken = CARDS_FIXTURE.replace("category: extensions", "category: extensionz");
        expect(() => buildRuntimeContextFromMarkdown(CATEGORIES_FIXTURE, broken)).toThrow(
            /unknown category "extensionz"/,
        );
    });
});

describe("validateRuntimeContext", () => {
    it("rejects duplicate project ids", () => {
        expect(() =>
            buildRuntimeContext({
                categories: parseCategoryMarkdown(CATEGORIES_FIXTURE).categories,
                relations: APPROVED_RELATIONS_FIXTURE,
                cards: [card(), card({ name: "Alpha Copy" })],
            }),
        ).toThrow(/duplicate project id "alpha"/);
    });

    it("rejects a term whose owning project is missing", () => {
        const context = fixtureContext();
        const orphaned: WikiRuntimeContext = {
            ...context,
            terms: [{ name: "ghost", project: "missing-project" }],
        };
        expect(() => validateRuntimeContext(orphaned)).toThrow(
            /unknown term project "missing-project"/,
        );
    });

    it("rejects an alias that collides with another project's identity", () => {
        expect(() =>
            buildRuntimeContext({
                categories: parseCategoryMarkdown(CATEGORIES_FIXTURE).categories,
                relations: APPROVED_RELATIONS_FIXTURE,
                cards: [
                    card({ id: "alpha", name: "Alpha" }),
                    card({
                        id: "beta",
                        name: "Beta Project",
                        category: "extensions",
                        aliases: ["Alpha"],
                    }),
                ],
            }),
        ).toThrow(/collides with project "alpha"/);
    });

    it("rejects an alias that collides with a later project's name", () => {
        expect(() =>
            buildRuntimeContext({
                categories: parseCategoryMarkdown(CATEGORIES_FIXTURE).categories,
                relations: APPROVED_RELATIONS_FIXTURE,
                cards: [
                    card({ id: "aardvark", name: "Aardvark", aliases: ["Beta Project"] }),
                    card({ id: "beta", name: "Beta Project", category: "extensions" }),
                ],
            }),
        ).toThrow(/alias "Beta Project" collides with project "beta"/);
    });

    it("rejects a duplicate alias inside one card", () => {
        expect(() =>
            buildRuntimeContext({
                categories: parseCategoryMarkdown(CATEGORIES_FIXTURE).categories,
                relations: APPROVED_RELATIONS_FIXTURE,
                cards: [card({ aliases: ["alpha-host", "Alpha-Host"] })],
            }),
        ).toThrow(/duplicate alias "Alpha-Host"/);
    });

    it("rejects a duplicated canonical term, including a case-only variant", () => {
        const context = fixtureContext();
        const duplicated: WikiRuntimeContext = {
            ...context,
            terms: [
                { name: "dup", project: "beta" },
                { name: "dup", project: "beta" },
            ],
        };
        expect(() => validateRuntimeContext(duplicated)).toThrow(
            /duplicates the canonical term "beta\/dup"/,
        );

        const caseOnly: WikiRuntimeContext = {
            ...context,
            terms: [
                { name: "Foo", project: "beta" },
                { name: "foo", project: "beta" },
            ],
        };
        expect(() => validateRuntimeContext(caseOnly)).toThrow(
            /duplicates the canonical term "beta\/Foo"/,
        );
    });

    it("rejects a term alias that collides with a canonical name sorting later", () => {
        const context = fixtureContext();
        const later: WikiRuntimeContext = {
            ...context,
            terms: [
                { name: "alpha", project: "beta", aliases: ["zeta"] },
                { name: "zeta", project: "beta" },
            ],
        };
        expect(() => validateRuntimeContext(later)).toThrow(
            /collides with the canonical term "beta\/zeta"/,
        );

        const caseOnly: WikiRuntimeContext = {
            ...context,
            terms: [
                { name: "PagedAttention", project: "beta" },
                { name: "paged-attention", project: "beta", aliases: ["pagedattention"] },
            ],
        };
        expect(() => validateRuntimeContext(caseOnly)).toThrow(
            /collides with the canonical term "beta\/PagedAttention"/,
        );
    });

    it("rejects a present-but-empty aliases field", () => {
        const context = fixtureContext();
        const mutated: WikiRuntimeContext = {
            ...context,
            projects: context.projects.map((project) =>
                project.id === "beta" ? { ...project, aliases: [] } : project,
            ),
        };
        expect(() => validateRuntimeContext(mutated)).toThrow(
            /omit the field when the card has no aliases/,
        );
    });

    it("rejects records carrying fields outside the contract", () => {
        const context = fixtureContext();
        const mutated = {
            ...context,
            projects: context.projects.map((project) =>
                project.id === "beta" ? { ...project, status: "verified" } : project,
            ),
        } as unknown as WikiRuntimeContext;
        expect(() => validateRuntimeContext(mutated)).toThrow(/unexpected field "status"/);
    });

    it("requires exactly the two approved directed relations", () => {
        const context = fixtureContext();
        const inverted: WikiRuntimeContext = {
            ...context,
            category_relations: [
                { subject: "agents", relation: "plugin_of", object: "extensions" },
                { subject: "models", relation: "runs_on", object: "inference" },
            ],
        };
        // Same count, same vocabulary, same pair: only the direction differs.
        expect(() => validateRuntimeContext(inverted)).toThrow(/is not the approved relation/);

        const reordered: WikiRuntimeContext = {
            ...context,
            category_relations: [
                { subject: "models", relation: "runs_on", object: "inference" },
                { subject: "extensions", relation: "plugin_of", object: "agents" },
            ],
        };
        expect(() => validateRuntimeContext(reordered)).toThrow(/is not the approved relation/);

        const missing: WikiRuntimeContext = {
            ...context,
            category_relations: [
                { subject: "extensions", relation: "plugin_of", object: "agents" },
            ],
        };
        expect(() => validateRuntimeContext(missing)).toThrow(
            /expected the 2 approved relations, found 1/,
        );
    });

    it("enforces the current record counts only when they are supplied", () => {
        const context = fixtureContext();
        expect(() => validateRuntimeContext(context)).not.toThrow();
        expect(() => validateRuntimeContext(context, CURRENT_COUNTS)).toThrow(
            new RegExp(`projects: expected ${CURRENT_COUNTS.projects}, found 2`),
        );
        expect(() => validateRuntimeContext(context, { projects: 2, terms: 2 })).not.toThrow();
    });

    it("derives the expected envelope from the cards instead of a pinned literal", () => {
        expect(deriveExpectedCounts(CARDS_FIXTURE)).toEqual({
            categories: 5,
            categoryRelations: 2,
            projects: 2,
            terms: 2,
        });

        const alphaOnly = CARDS_FIXTURE.slice(CARDS_FIXTURE.indexOf("## Alpha"));
        expect(deriveExpectedCounts(alphaOnly)).toEqual({
            categories: 5,
            categoryRelations: 2,
            projects: 1,
            terms: 0,
        });

        const excluded = CARDS_FIXTURE.replace(
            "status: candidate\nevidence:",
            "status: excluded\nevidence:",
        );
        expect(deriveExpectedCounts(excluded)).toEqual({
            categories: 5,
            categoryRelations: 2,
            projects: 1,
            terms: 0,
        });
    });
});

describe("writeRuntimeContextFile", () => {
    function temporaryRoot(): string {
        const root = mkdtempSync(join(tmpdir(), "wiki-runtime-context-"));
        temporary.push(root);
        return root;
    }

    it("refuses to overwrite an existing artifact without force", async () => {
        const target = join(temporaryRoot(), "runtime-context.json");

        await writeRuntimeContextFile(target, "first\n", { force: false });
        expect(readFileSync(target, "utf8")).toBe("first\n");

        await expect(writeRuntimeContextFile(target, "second\n", { force: false })).rejects.toThrow(
            /without --force/,
        );
        expect(readFileSync(target, "utf8")).toBe("first\n");
    });

    it("replaces an existing artifact with force", async () => {
        const target = join(temporaryRoot(), "runtime-context.json");
        const short = "{}\n";

        await writeRuntimeContextFile(target, "{\n  \"schemaVersion\": 1\n}\n", { force: false });
        await writeRuntimeContextFile(target, short, { force: true });

        expect(readFileSync(target, "utf8")).toBe(short);
    });
});

describe("current ontology records", () => {
    const recordDir = join(import.meta.dir, "../../../assets/wiki");
    const artifactPath = join(recordDir, "runtime-context.json");
    const artifactBefore = existsSync(artifactPath) ? readFileSync(artifactPath, "utf8") : null;

    function buildFromRecords(): WikiRuntimeContext {
        return buildRuntimeContextFromMarkdown(
            readFileSync(join(recordDir, "CATEGORIES.md"), "utf8"),
            readFileSync(join(recordDir, "PROJECT-CARDS.md"), "utf8"),
        );
    }

    it("builds the full projection and validates the current envelope", () => {
        const context = buildFromRecords();

        validateRuntimeContext(context, CURRENT_COUNTS);
        expect(context.categories).toHaveLength(5);
        expect(context.category_relations).toHaveLength(2);
        expect(context.projects).toHaveLength(CURRENT_COUNTS.projects);
        expect(context.terms).toHaveLength(CURRENT_COUNTS.terms);
        expect(context.category_relations).toEqual([
            { subject: "extensions", relation: "plugin_of", object: "agents" },
            { subject: "models", relation: "runs_on", object: "inference" },
        ]);
        expect(context.categories.map(({ id }) => id)).toEqual([
            "agents",
            "models",
            "inference",
            "services",
            "extensions",
        ]);
    });

    it("keeps every candidate card and every canonical term", () => {
        const context = buildFromRecords();
        const ids = context.projects.map(({ id }) => id);

        for (const candidate of [
            "crw",
            "ccteam-creator",
            "cc-switch-cli",
            "cc-switch",
            "rtk",
            "context-mode",
            "kioku",
            "sol-pi",
            "mempalace",
            "code-review-graph",
            "openspec",
            "qwopus-35b-a3b",
            "north-mini-code-1-0",
            "ternary-bonsai-27b",
        ]) {
            expect(ids).toContain(candidate);
        }
        expect(context.projects.find(({ id }) => id === "pi")).toEqual({
            id: "pi",
            name: "Pi",
            category: "agents",
            summary:
                "Pi is a minimal terminal coding-agent harness for interactive and programmatic use, extensible through extensions, skills, prompt templates, and packages.",
            aliases: ["pi", "pi-coding-agent"],
        });
        expect(context.terms).toContainEqual({
            name: "@cortexkit/pi-magic-context",
            project: "magic-context",
        });
        expect(context.terms).toContainEqual({
            name: "aft_callgraph",
            project: "aft",
        });
    });

    it("introduces no excluded record and no storage field", () => {
        const context = buildFromRecords();
        const tokens = context.projects.flatMap((project) => [
            project.id,
            project.name,
            ...(project.aliases ?? []),
        ]);

        for (const excluded of [
            "headroom",
            "localai",
            "milvus",
            "orca",
            "oh-my-opencode-slim",
            "pi-cache-optimizer",
        ]) {
            expect(tokens).not.toContain(excluded);
        }
        for (const project of context.projects) {
            expect(Object.keys(project).sort()).toEqual(
                Object.hasOwn(project, "aliases")
                    ? ["aliases", "category", "id", "name", "summary"]
                    : ["category", "id", "name", "summary"],
            );
        }
        for (const term of context.terms) {
            expect(Object.keys(term).sort()).toEqual(
                Object.hasOwn(term, "aliases") ? ["aliases", "name", "project"] : ["name", "project"],
            );
        }
    });

    it("never writes the live artifact", () => {
        buildFromRecords();
        const after = existsSync(artifactPath) ? readFileSync(artifactPath, "utf8") : null;

        expect(after).toBe(artifactBefore);
        expect(
            RUNTIME_CONTEXT_PATH.endsWith(join("assets/wiki/runtime-context.json")),
        ).toBe(true);
    });
});

/**
 * Independent extraction of the real source records.
 *
 * This deliberately does not reuse the module's parser or projection: it walks
 * the fenced blocks itself, reads them with `Bun.YAML.parse` directly and builds
 * the expected record list field by field, so a projection that drops, swaps or
 * invents a single card field or term fails here.
 */
describe("independent real-source comparison", () => {
    const recordDir = join(import.meta.dir, "../../../assets/wiki");

    function expectedText(value: unknown): string {
        if (typeof value !== "string") throw new Error("expected a yaml string");
        return value;
    }

    function expectedStrings(value: unknown): string[] {
        if (!Array.isArray(value)) throw new Error("expected a yaml list");
        return value.map((entry) => expectedText(entry));
    }

    function rawCards(): Record<string, unknown>[] {
        const lines = readFileSync(join(recordDir, "PROJECT-CARDS.md"), "utf8").split("\n");
        const cards: Record<string, unknown>[] = [];
        let index = 0;
        while (index < lines.length) {
            if (lines[index] !== "```yaml") {
                index++;
                continue;
            }
            const body: string[] = [];
            index++;
            while (index < lines.length && lines[index] !== "```") {
                body.push(lines[index] ?? "");
                index++;
            }
            index++;
            const parsed: unknown = Bun.YAML.parse(body.join("\n"));
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
                throw new Error("expected a yaml mapping per card");
            }
            cards.push(parsed as Record<string, unknown>);
        }
        return cards;
    }

    function sortedProjects(projects: WikiProject[]): WikiProject[] {
        return projects.sort((left, right) =>
            left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
        );
    }

    function sortedTerms(terms: WikiTerm[]): WikiTerm[] {
        return terms.sort((left, right) => {
            if (left.project !== right.project) return left.project < right.project ? -1 : 1;
            if (left.name !== right.name) return left.name < right.name ? -1 : 1;
            return 0;
        });
    }

    function contextFromRecords(): WikiRuntimeContext {
        return buildRuntimeContextFromMarkdown(
            readFileSync(join(recordDir, "CATEGORIES.md"), "utf8"),
            readFileSync(join(recordDir, "PROJECT-CARDS.md"), "utf8"),
        );
    }

    it("projects every field of all recorded cards exactly as the source records state it", () => {
        const context = contextFromRecords();
        const cards = rawCards();

        expect(cards.length).toBeGreaterThan(0);
        expect(cards).toHaveLength(CURRENT_COUNTS.projects);
        const expected = sortedProjects(
            cards.map((record) => {
                const project: WikiProject = {
                    id: expectedText(record.id),
                    name: expectedText(record.name),
                    category: expectedText(record.category),
                    summary: expectedText(record.summary),
                };
                const aliases = expectedStrings(record.aliases);
                if (aliases.length > 0) project.aliases = aliases;
                return project;
            }),
        );

        expect(context.projects).toEqual(expected);
        // `SCHEMA.md` §5: no excluded card may be projected. The source currently
        // carries none; this asserts the record, not the implementation.
        for (const recorded of cards) {
            expect(["verified", "candidate"]).toContain(expectedText(recorded.status));
        }
    });

    it("projects every (project, name, aliases) term of all recorded terms exactly", () => {
        const context = contextFromRecords();
        const expected = sortedTerms(
            rawCards().flatMap((record) => {
                const terms = record.terms;
                if (!Array.isArray(terms)) throw new Error("expected a yaml term list");
                return terms.map((entry: unknown) => {
                    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
                        throw new Error("expected a yaml mapping per term");
                    }
                    const fields = entry as Record<string, unknown>;
                    const term: WikiTerm = {
                        name: expectedText(fields.name),
                        project: expectedText(fields.project),
                    };
                    const aliases = expectedStrings(fields.aliases);
                    if (aliases.length > 0) term.aliases = aliases;
                    return term;
                });
            }),
        );

        expect(expected).toHaveLength(CURRENT_COUNTS.terms);
        expect(context.terms).toEqual(expected);
    });

    it("projects the five categories and both approved relations from the source tables", () => {
        const context = contextFromRecords();

        expect(context.categories).toEqual([
            {
                id: "agents",
                label: "Agents",
                scope: "Agent and host behavior or configuration, including Pi, OpenCode, and Claude Code.",
            },
            {
                id: "models",
                label: "Models",
                scope: "Model identity, weights, capabilities, evaluations, and resource requirements that are portable across serving backends.",
            },
            {
                id: "inference",
                label: "Inference",
                scope: "Model-serving engines and services, including llama.cpp, vLLM, Strata, 9router, runtime APIs, and backend-specific configuration or implementation.",
            },
            {
                id: "services",
                label: "Services",
                scope: "Other system services, such as GBrain, Milvus, and wiki automation.",
            },
            {
                id: "extensions",
                label: "Extensions",
                scope: "Plugins, extensions, MCP, Magic Context, and host integrations.",
            },
        ]);
        expect(context.category_relations).toEqual([
            { subject: "extensions", relation: "plugin_of", object: "agents" },
            { subject: "models", relation: "runs_on", object: "inference" },
        ]);
    });
});