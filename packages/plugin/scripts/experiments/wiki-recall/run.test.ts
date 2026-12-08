import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { WIKI_ROOT, extractLineRange, parseQueries, parseSourceManifest, parseTopicMap, resolveSlice, scanHeadings, sha256Buffer,
    sliceCommentOf, topicSourceFromText, verifySliceIntegrity,
    type PromptTemplate, type StoredSlice, type TopicMapEntry } from "../pi-wiki-recall/slice-select.ts";
import { blockIdOf, parseGoldBlocks, segmentTopicSources } from "../pi-wiki-recall/block-select.ts";
import { renderCandidateRequest, renderGroupedSlices } from "../pi-wiki-recall/fine-block-refine.ts";
import { buildCandidates, candidateSummary, executeRun, fineRequest, findQ01Run, measureTexts, prepareFrozen,
    reportRun, resolveBlocks, resolveFine, verifiedGrouped, verifyResolvedRun, loadTopicSources, type Corpus, type Prepared, type QueryId } from "./run.ts";

const here = import.meta.dir;
const additionalCorpora = [
    ["magic-context", ["mc01", "mc02"], 9, 32, [2, 2]],
    ["9router", ["q01", "q02"], 9, 9, [12, 8]],
    ["pi-subagents", ["ps01", "ps02"], 4, 4, [5, 4]],
    ["llama.cpp", ["ll01", "ll02"], 8, 8, [3, 4]],
    ["strata", ["st01", "st02"], 9, 9, [12, 11]],
    ["vllm", ["vl01", "vl02"], 8, 8, [16, 19]],
    ["crw", ["crw01", "crw02"], 3, 3, [6, 2]],
] as const;
const originalFetch = globalThis.fetch;
let temp = "";
let calls: { url: string; body: any }[] = [];
let replies: string[] = [];

function prompt(name: string): PromptTemplate {
    return JSON.parse(readFileSync(join(here, "../pi-wiki-recall/prompts", name), "utf8"));
}
const finePromptPath = join(here, "prompts/stage-one-heading-ids.json");
function fixture(): Prepared {
    const sources = [
        topicSourceFromText("a.md", "---\nsecret: FRONTMATTER_SECRET\n---\n# A\nPreamble A\n## Section A\nAlpha one\n\nAlpha two\n## Section B\nBeta one\n## Hidden A\nHIDDEN_A_SECRET\n"),
        topicSourceFromText("b.md", "# B\nPreamble B\n## Hidden B\nGOLD_SECRET\n"),
        topicSourceFromText("c.md", "# C\nPreamble C\n## Hidden C\nHIDDEN_C_SECRET\n```\nfenced\ncontent\n```\n"),
    ];
    const topic: TopicMapEntry = { topic_id: "test-topic", title: "Test", user_question_or_scope: "Scope",
        global_category: "test", primary_source_slugs: sources.map((source) => source.path) };
    const segmentations = segmentTopicSources(topic, sources);
    const goldBlock = segmentations[1]!.blocks.find((block) => block.text === "GOLD_SECRET")!;
    const gold = (["q01", "q02"] as const).map((queryId) => ({
        gold: { queryId, topicId: topic.topic_id, source: "b.md", headingPath: goldBlock.headingPath,
            anchor: goldBlock.text, note: "not model input", anchorIndex: 0, anchorCount: 1 },
        source: sources[1]!, segmentation: segmentations[1]!, block: goldBlock,
    }));
    return { topic, sources, segmentations, gold, inventoryOnly: [], sourcesByPath: new Map(sources.map((source) => [source.path, source])),
        queryIds: ["q01", "q02"], queries: { q01: "Question one?", q02: "Question two?" },
        finePrompt: JSON.parse(readFileSync(finePromptPath, "utf8")), blockPrompt: prompt("fine-block-refine.json"),
        inputDigests: { fixture: "test", "fine-prompt": sha256Buffer(readFileSync(finePromptPath)) }, blockMapSha256: "test-map" };
}
function fineOutput(): string {
    return JSON.stringify({ ids: [1, 2] });
}
function blockOutput(prepared: Prepared, ids: string[], extra = {}): string {
    return JSON.stringify({ topic_id: prepared.topic.topic_id, blocks: ids, ...extra });
}
function envelope(content: string, overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({ model: "qwen3.8-flash-next-nvfp4", choices: [{ finish_reason: "stop", message: { content } }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, ...overrides });
}
function selectedIds(prepared: Prepared): string[] {
    const blocks = prepared.segmentations[0]!.blocks;
    return ["Alpha one", "Beta one", "Alpha two"].map((text) => blocks.find((block) => block.text === text)!.blockId);
}
function record(runId: string): any { return JSON.parse(readFileSync(join(temp, "records", runId, "run.json"), "utf8")); }
function useMockFetch(): void {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        calls.push({ url, body });
        if (url.endsWith("/health")) return Response.json({ service: "strata", loaded: true, model: "qwen3.8-flash-next-nvfp4" });
        if (url.endsWith("/chat/completions")) {
            const reply = replies.shift();
            if (reply === undefined) throw new Error("unexpected chat request");
            return new Response(reply, { status: 200 });
        }
        if (url.endsWith("/messages/count_tokens")) return Response.json({ input_tokens: body.messages[0].content.length });
        throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;
}
async function runValid(prepared: Prepared, queryId: QueryId, runId: string) {
    replies.push(envelope(fineOutput()), envelope(blockOutput(prepared, selectedIds(prepared))));
    return executeRun(prepared, queryId, { root: temp, runId, dryRun: false, apiKey: "test-key" });
}
function prepareWithoutReports(corpus: Corpus, wikiRoot?: string): Prepared {
    const read = spyOn(fs, "readFileSync");
    try {
        const prepared = prepareFrozen(corpus, wikiRoot);
        const paths = read.mock.calls.map(([path]) => String(path));
        expect(paths.some((path) => path.startsWith("/home/g0/ttt/") || /(?:^|\/)scout-[^/]*\.md$/.test(path))).toBe(false);
        for (const name of ["topic.json", "queries.json", "source-manifest.json", "gold-blocks.json"])
            expect(paths).toContain(join(here, "fixtures", corpus, name));
        return prepared;
    } finally {
        read.mockRestore();
    }
}

beforeEach(() => { temp = mkdtempSync(join(tmpdir(), "wiki-recall-")); calls = []; replies = []; useMockFetch(); });
afterEach(() => { globalThis.fetch = originalFetch; rmSync(temp, { recursive: true, force: true }); });

describe("frozen Wiki inputs", () => {
    it("parses frozen fixtures without a scout report dependency", () => {
        const hashes = ["157b4598e9c867389549196183b9cbc44db1718e3fbf10d70b009f8b4b56cba2", "17f061f74324ac67157dcdf6c16a03b452ef8bc9b5a6148424ca6282caa9df05", "f1c6104cfa4e4908848fc81e2821f4a5f065c706fbe5b29e3a9813c911b959a8", "d4422490dbd2f84418c2cc1e54ef7332f26bf556db3368a700ddc3ef2c2d42aa"];
        const names = ["topic.json", "queries.json", "source-manifest.json", "gold-blocks.json"];
        const runner = readFileSync(join(here, "run.ts"), "utf8");
        expect(runner).not.toContain("/home/g0/ttt/");
        expect(runner).not.toContain("scout-");
        for (const [corpus, queryIds, goldCount] of [
            ["opencode", ["q01", "q02"], 19], ["kimi", ["q01", "q02"], 15],
            ["models", ["models-q01", "models-q02"], 6],
        ] as const) {
            const values = names.map((name, index) => {
                const buffer = readFileSync(join(here, "fixtures", corpus, name));
                if (corpus === "opencode") expect(sha256Buffer(buffer)).toBe(hashes[index]);
                return JSON.parse(buffer.toString("utf8"));
            });
            const topics = parseTopicMap(values[0]);
            const queries = parseQueries(values[1]);
            const manifest = parseSourceManifest(values[2]);
            const gold = parseGoldBlocks(values[3], queries, topics);
            expect(queries.queries.map((query) => query.id)).toEqual(queryIds);
            expect(topics).toHaveLength(1);
            expect(topics[0]!.primary_source_slugs.every((slug) => manifest.has(slug))).toBe(true);
            expect(gold.errors).toEqual([]);
            expect(gold.blocks).toHaveLength(goldCount);
        }
    });
    for (const [corpus, queryIds, documents, inventoryDocuments, goldCounts] of additionalCorpora) {
        const readFixture = (name: string) => JSON.parse(readFileSync(join(here, "fixtures", corpus, name), "utf8"));
        const topics = parseTopicMap(readFixture("topic.json"));
        const queries = parseQueries(readFixture("queries.json"));
        const manifest = parseSourceManifest(readFixture("source-manifest.json"));
        const gold = parseGoldBlocks(readFixture("gold-blocks.json"), queries, topics);
        it(`checks ${corpus} fixture inventory and query gold counts`, () => {
            expect(topics).toHaveLength(1);
            expect(topics[0]!.primary_source_slugs).toHaveLength(documents);
            expect(manifest.size).toBe(inventoryDocuments);
            expect(topics[0]!.primary_source_slugs.every((slug) => manifest.has(slug))).toBe(true);
            expect(queries.queries.map((query) => query.id)).toEqual(queryIds);
            expect(gold.errors).toEqual([]);
            expect(queryIds.map((id) => gold.blocks.filter((block) => block.queryId === id).length)).toEqual(goldCounts);
            expect(gold.blocks).toHaveLength(goldCounts[0] + goldCounts[1]);
        });
        it.skipIf(!topics[0]!.primary_source_slugs.every((slug) => existsSync(join(WIKI_ROOT, slug))))(
            `prepares and dry-runs both ${corpus} queries`, async () => {
                const prepared = prepareWithoutReports(corpus);
                expect(prepared.queryIds).toEqual(queryIds);
                expect(prepared.sources).toHaveLength(documents);
                expect(prepared.inventoryOnly).toHaveLength(inventoryDocuments - documents);
                expect(queryIds.map((id) => prepared.gold.filter((entry) => entry.gold.queryId === id).length)).toEqual(goldCounts);
                for (const queryId of queryIds) {
                    const result = await executeRun(prepared, queryId, { root: temp, runId: `dry-${queryId}`, dryRun: true });
                    expect(result).toEqual({ status: "dry-run", runId: null, inputDigests: prepared.inputDigests });
                }
                expect(calls).toEqual([]);
                expect(existsSync(join(temp, "records"))).toBe(false);
            },
        );
    }
    for (const [corpus, source, documents, blocks, digest, goldCounts] of [
        ["opencode", "/home/g0/wiki-sources/agent/opencode/acp.md", 37, 1524, "e275239ba1064ab4af264d7495d9178635359802bef297109e8b871a45aaf3be", [10, 9]],
        ["kimi", "/home/g0/wiki-sources/agent/kimi/00-kimi-code-overview.md", 30, 483, "ee838dcc811e1ae79fdecf88988515eabd237c4a38c6cb785f2f52f841d0eeb6", [9, 6]],
    ] as const) {
        it.skipIf(!existsSync(source))(`verifies ${corpus} frozen sources and gold`, () => {
            const prepared = prepareWithoutReports(corpus);
            expect(prepared.sources.length).toBe(documents);
            expect(prepared.segmentations.flatMap((entry) => entry.blocks).length).toBe(blocks);
            expect(prepared.blockMapSha256).toBe(digest);
            expect(prepared.inventoryOnly).toEqual([]);
            for (const name of ["topic.json", "queries.json", "source-manifest.json", "gold-blocks.json"])
                expect(prepared.inputDigests[name]).toBe(sha256Buffer(readFileSync(join(here, "fixtures", corpus, name))));
            expect(prepared.inputDigests["fine-prompt"]).toBe(sha256Buffer(readFileSync(finePromptPath)));
            expect(prepared.gold.filter((entry) => entry.gold.queryId === "q01").length).toBe(goldCounts[0]);
            expect(prepared.gold.filter((entry) => entry.gold.queryId === "q02").length).toBe(goldCounts[1]);
            const preamble = new Set(buildCandidates(prepared.segmentations, []).map((entry) => entry.block.blockId));
            for (const segmentation of prepared.segmentations) {
                const firstH2 = scanHeadings(segmentation.source.lines).find((heading) => heading.level === 2)?.line ?? Infinity;
                for (const block of segmentation.blocks) expect(preamble.has(block.blockId)).toBe(block.endLine < firstH2);
            }
            for (const queryId of ["q01", "q02"] as const) {
                const request = fineRequest(prepared, queryId);
                for (const entry of prepared.sources) expect(request.user).toContain(entry.text);
            }
        });
    }
    const modelsTopic = parseTopicMap(JSON.parse(readFileSync(join(here, "fixtures/models/topic.json"), "utf8")))[0]!;
    it.skipIf(!modelsTopic.primary_source_slugs.every((slug) => existsSync(join(WIKI_ROOT, slug))))(
        "prepares Models with only its three topic sources and preserves the shared gold block", async () => {
            for (const slug of modelsTopic.primary_source_slugs) {
                const path = join(temp, slug);
                mkdirSync(dirname(path), { recursive: true });
                copyFileSync(join(WIKI_ROOT, slug), path);
            }
            const prepared = prepareWithoutReports("models", temp);
            const manifest = parseSourceManifest(JSON.parse(readFileSync(join(here, "fixtures/models/source-manifest.json"), "utf8")));
            const selected = new Set(modelsTopic.primary_source_slugs);
            expect(manifest.size).toBe(24);
            expect(prepared.queryIds).toEqual(["models-q01", "models-q02"]);
            expect(prepared.sources.map((source) => source.path)).toEqual(modelsTopic.primary_source_slugs);
            expect(prepared.inventoryOnly).toEqual([...manifest.keys()].filter((slug) => !selected.has(slug)));
            expect(prepared.inventoryOnly).toHaveLength(21);
            expect(existsSync(join(temp, prepared.inventoryOnly[0]!))).toBe(false);
            expect(buildCandidates(prepared.segmentations, []).every((entry) => selected.has(entry.block.source))).toBe(true);
            const first = prepared.gold.filter((entry) => entry.gold.queryId === "models-q01").map((entry) => entry.block.blockId);
            const second = prepared.gold.filter((entry) => entry.gold.queryId === "models-q02").map((entry) => entry.block.blockId);
            expect(first).toHaveLength(3);
            expect(second).toHaveLength(3);
            expect(first.filter((id) => second.includes(id))).toEqual(["S03B001"]);
            for (const name of ["topic.json", "queries.json", "source-manifest.json", "gold-blocks.json"])
                expect(prepared.inputDigests[name]).toBe(sha256Buffer(readFileSync(join(here, "fixtures/models", name))));
            const result = await executeRun(prepared, "models-q02", { root: temp, runId: "models-dry", dryRun: true });
            expect(result.inputDigests).toEqual(prepared.inputDigests);
            expect(calls).toEqual([]);
            expect(existsSync(join(temp, "records"))).toBe(false);
            const candidates = buildCandidates(prepared.segmentations, []);
            expect(candidates.length).toBeGreaterThan(0);
            replies.push(envelope(JSON.stringify({ ids: [1] })),
                envelope(blockOutput(prepared, [candidates[0]!.block.blockId])));
            expect((await executeRun(prepared, "models-q01", { root: temp, runId: "models-fixture", dryRun: false, apiKey: "key" })).status)
                .toBe("resolved");
            expect(record("models-fixture").inputDigests).toEqual(prepared.inputDigests);
            expect(verifyResolvedRun(prepared, temp, "models-fixture").record.queryId).toBe("models-q01");
            writeFileSync(join(temp, modelsTopic.primary_source_slugs[0]!), "tampered");
            expect(() => prepareFrozen("models", temp)).toThrow();
        },
    );
    it("loads topic sources in topic order and leaves manifest extras inventory-only", () => {
        const prepared = fixture();
        const sources = ["b.md", "a.md", "extra.md"].map((path) => {
            const text = `# ${path}\nsource body\n`;
            writeFileSync(join(temp, path), text);
            const bytes = Buffer.from(text);
            return [path, { slug: path, bytes: bytes.length, sha256: sha256Buffer(bytes) }] as const;
        });
        const topic = { ...prepared.topic, primary_source_slugs: ["a.md", "b.md"] };
        const result = loadTopicSources(topic, new Map(sources), temp);
        expect(result.sources.map((source) => source.path)).toEqual(["a.md", "b.md"]);
        expect(result.inventoryOnly).toEqual(["extra.md"]);
        const selected = { ...prepared, topic, sources: result.sources, inventoryOnly: result.inventoryOnly };
        expect(fineRequest(selected, "q01").user).not.toContain("extra.md");
        expect(buildCandidates(segmentTopicSources(topic, result.sources), []).every((entry) => entry.block.source !== "extra.md")).toBe(true);
        writeFileSync(join(temp, "a.md"), "tampered");
        expect(() => loadTopicSources(topic, new Map(sources), temp)).toThrow();
    });
});

describe("numbered fine selection", () => {
    it("uses deterministic IDs to resolve repeated headings to their exact independent ranges", () => {
        const prepared = fixture();
        const repeated = topicSourceFromText("repeat.md", ["---", "## FakeFront", "---", "# root", "## Parent One",
            "### Pricing", "Alpha 中文 <wiki-recall-document>", "#### Detail", "Details", "### Next", "N",
            "## Parent Two", "### Pricing", "Beta", "## End", "E", "```", "### FakeFence", "```", ""].join("\r\n"));
        const other = topicSourceFromText("other.md", "# Other\n### Pricing\nOther\n##### Detail\nMore\n# Next\nAfter\n");
        prepared.sources = [repeated, other];
        prepared.sourcesByPath = new Map(prepared.sources.map((source) => [source.path, source]));
        prepared.topic = { ...prepared.topic, primary_source_slugs: prepared.sources.map((source) => source.path) };
        const originalBytes = prepared.sources.map((source) => sha256Buffer(source.buffer));
        const request = fineRequest(prepared, "q01");
        expect(fineRequest(prepared, "q01")).toEqual(request);
        expect(request.user).toContain('2: H3 L6-L9 "Pricing"');
        expect(request.user).toContain('6: H3 L13-L14 "Pricing"');
        expect(request.user).toContain('8: H3 L2-L5 "Pricing"');
        expect(request.user).not.toMatch(/^\d+:.*(?:FakeFront|FakeFence)/m);
        expect(request.user.match(/<wiki-recall-document->/g)).toHaveLength(2);
        expect(request.user.match(/<\/wiki-recall-document->/g)).toHaveLength(2);
        for (const source of prepared.sources) expect(request.user.split(source.text)).toHaveLength(2);
        prepared.gold = [];
        expect(fineRequest(prepared, "q01")).toEqual(request);

        const result = resolveFine(prepared, "q01", JSON.stringify({ ids: [6, 2, 8] }));
        expect(result.slices.map((slice) => [slice.index, slice.source, slice.heading, slice.headingLevel, slice.startLine, slice.endLine]))
            .toEqual([[0, "repeat.md", "Pricing", 3, 13, 14], [1, "repeat.md", "Pricing", 3, 6, 9],
                [2, "other.md", "Pricing", 3, 2, 5]]);
        expect(result.omitted).toEqual([]);
        expect(extractLineRange(repeated.lines, 6, 9)).toBe("### Pricing\nAlpha 中文 <wiki-recall-document>\n#### Detail\nDetails");
        expect(extractLineRange(repeated.lines, 13, 14)).toBe("### Pricing\nBeta");
        for (const slice of result.slices) {
            const source = prepared.sourcesByPath.get(slice.source)!;
            expect(verifySliceIntegrity(source, slice)).toBeNull();
            expect(slice.productionBounds).toBeNull();
            expect(slice.query_hints).toEqual(["q01"]);
            expect(slice.evidence_type).toBe("hypothesis");
            expect(slice.purpose).toContain("placeholder");
        }
        expect(result.slices[0]!.sliceRawMatchesText).toBe(false);
        expect(sliceCommentOf(result.slices[0]!)).toBe("<!-- source: repeat.md#L13-L14 Pricing -->");
        expect(verifySliceIntegrity(repeated, { ...result.slices[0]!, sliceRawSha256: "bad" })).not.toBeNull();
        expect(resolveFine(prepared, "q01", JSON.stringify({ ids: [6, 2] })).omitted)
            .toEqual([{ source: "other.md", reason: "No passage ID selected for this source." }]);
        expect(prepared.sources.map((source) => sha256Buffer(source.buffer))).toEqual(originalBytes);
        const reordered = { ...prepared, sources: [other, repeated] };
        expect(fineRequest(reordered, "q01").user).toContain('1: H3 L2-L5 "Pricing"');
        expect(resolveFine(reordered, "q01", JSON.stringify({ ids: [1] })).slices[0]!.source).toBe("other.md");

        const unique = resolveFine(prepared, "q01", JSON.stringify({ ids: [5] })).slices[0]!;
        const shared = resolveSlice({ source: unique.source, start_heading: unique.start_heading, end_heading: unique.end_heading,
            whole_document: unique.whole_document, purpose: unique.purpose, evidence_type: unique.evidence_type,
            query_hints: unique.query_hints }, 0, prepared.sourcesByPath, new Set(["q01"]), "fine");
        expect(unique).toEqual(shared);
    });

    it("does not number closing-hash-only headings, but retains them as range boundaries", () => {
        const prepared = fixture();
        const source = topicSourceFromText("hashes.md", "## First\nEvidence\n## ###\nUnselectable\n## Actual #\nText\n### #tag\nMore\n## ### ###\nLast");
        prepared.sources = [source, topicSourceFromText("only-hashes.md", "## ###\n### \t# \n####\t######\n"),
            topicSourceFromText("plain.md", "Whole document")];
        prepared.sourcesByPath = new Map(prepared.sources.map((item) => [item.path, item]));
        prepared.topic = { ...prepared.topic, primary_source_slugs: prepared.sources.map((item) => item.path) };
        expect(scanHeadings(source.lines).map((heading) => heading.line)).toEqual([1, 3, 5, 7, 9]);
        const request = fineRequest(prepared, "q01");
        for (const entry of ['1: H2 L1-L2 "First"', '2: H2 L5-L8 "Actual"',
            '3: H3 L7-L8 "#tag"', '4: H2 L9-L10 "###"', '5: whole document L1-L1'])
            expect(request.user).toContain(entry);
        expect(request.user).not.toMatch(/^\d+: H2 L3-/m);
        const onlyHashes = request.user.split('Source: "only-hashes.md"')[1]!.split('Source: "plain.md"')[0]!;
        expect(onlyHashes).not.toMatch(/^\d+:/m);
        const result = resolveFine(prepared, "q01", JSON.stringify({ ids: [1, 2, 3, 4, 5] }));
        expect(result.slices.map((slice) => [slice.source, slice.startLine, slice.endLine])).toEqual([
            ["hashes.md", 1, 2], ["hashes.md", 5, 8], ["hashes.md", 7, 8], ["hashes.md", 9, 10], ["plain.md", 1, 1],
        ]);
        expect(verifySliceIntegrity(source, result.slices[0]!)).toBeNull();
        expect(() => resolveFine(prepared, "q01", JSON.stringify({ ids: [6] }))).toThrow("unknown fine ID");
    });

    it("derives omissions from selected sources in source order and uses the current query hint", () => {
        const prepared = fixture();
        const result = resolveFine(prepared, "q02", JSON.stringify({ ids: [4] }));
        expect(result.slices.map((slice) => slice.source)).toEqual(["b.md"]);
        expect(result.slices[0]!.query_hints).toEqual(["q02"]);
        expect(result.omitted.map((item) => item.source)).toEqual(["a.md", "c.md"]);
        expect(result.omitted.every((item) => item.reason.length > 0)).toBe(true);
        expect(resolveFine(prepared, "q01", JSON.stringify({ ids: [5, 1, 4] })).omitted).toEqual([]);
    });

    it("offers whole documents only when the shared fine resolver permits them", () => {
        const prepared = fixture();
        prepared.sources = [
            topicSourceFromText("h3.md", "# Title\nPreamble\n### Child\nContent\n"),
            topicSourceFromText("whole.md", "single line"),
            topicSourceFromText("single-heading.md", "## Alone"),
            topicSourceFromText("empty-heading.md", "## \nNot selectable"),
            topicSourceFromText("hidden.md", "---\n## Frontmatter\n---\n```\n### Code\n```\nBody"),
        ];
        prepared.sourcesByPath = new Map(prepared.sources.map((source) => [source.path, source]));
        prepared.topic = { ...prepared.topic, primary_source_slugs: prepared.sources.map((source) => source.path) };
        const request = fineRequest(prepared, "q01");
        expect(request.user).toContain('1: H3 L3-L5 "Child"');
        expect(request.user).toContain("2: whole document L1-L1");
        expect(request.user).toContain('3: H2 L1-L1 "Alone"');
        expect(request.user).toContain("4: whole document L1-L7");
        const emptySource = request.user.split('Source: "empty-heading.md"')[1]!.split('Source: "hidden.md"')[0]!;
        expect(emptySource).not.toMatch(/^\d+:/m);
        const result = resolveFine(prepared, "q01", JSON.stringify({ ids: [2, 1, 3, 4] }));
        expect(result.slices.map((slice) => [slice.source, slice.whole_document])).toEqual([
            ["whole.md", true], ["h3.md", false], ["single-heading.md", false], ["hidden.md", true],
        ]);
        expect(result.omitted.map((item) => item.source)).toEqual(["empty-heading.md"]);
        for (const slice of result.slices) {
            expect(verifySliceIntegrity(prepared.sourcesByPath.get(slice.source)!, slice)).toBeNull();
            if (slice.whole_document) expect(slice.productionBounds).not.toBeNull();
        }
        expect(() => resolveFine(prepared, "q01", JSON.stringify({ ids: [5] }))).toThrow("unknown fine ID");
        const segmentations = segmentTopicSources(prepared.topic, prepared.sources);
        const h3Blocks = segmentations[0]!.blocks;
        expect(buildCandidates(segmentations, []).filter((entry) => entry.block.source === "h3.md")).toHaveLength(h3Blocks.length);
    });
});

describe("candidate and retrieval protocol", () => {
    it("supplements every source preamble without gold and excludes partially contained blocks", () => {
        const prepared = fixture();
        const fine = resolveFine(prepared, "q01", fineOutput());
        const candidates = buildCandidates(prepared.segmentations, fine.slices);
        for (const segmentation of prepared.segmentations) {
            const preamble = segmentation.blocks.find((block) => block.text.startsWith("Preamble"))!;
            expect(candidates.some((entry) => entry.block.blockId === preamble.blockId && entry.preamble)).toBe(true);
        }
        expect(candidates.some((entry) => entry.block.text === "Alpha one")).toBe(true);
        expect(candidates.some((entry) => entry.block.text === "GOLD_SECRET")).toBe(false);
        const fence = prepared.segmentations[2]!.blocks.find((block) => block.type === "code")!;
        const partial = [{ index: 0, source: fence.source, startLine: fence.startLine, endLine: fence.endLine - 1 }] as StoredSlice[];
        expect(buildCandidates(prepared.segmentations, partial).some((entry) => entry.block.blockId === fence.blockId)).toBe(false);
        const full = [{ ...partial[0]!, endLine: fence.endLine }] as StoredSlice[];
        expect(buildCandidates(prepared.segmentations, full).some((entry) => entry.block.blockId === fence.blockId)).toBe(true);
        expect(candidateSummary(candidates, prepared.segmentations).count).toBe(candidates.length);
    });
    it("supplies all sources in fine, but only candidates and no gold to block refinement", () => {
        const prepared = fixture();
        for (const queryId of ["q01", "q02"] as const) {
            const request = fineRequest(prepared, queryId);
            for (const source of prepared.sources) expect(request.user).toContain(source.text);
            expect(request.user).toContain(prepared.queries[queryId]);
            expect(request.user).not.toContain(prepared.queries[queryId === "q01" ? "q02" : "q01"]);
        }
        const fine = resolveFine(prepared, "q01", fineOutput());
        const candidates = buildCandidates(prepared.segmentations, fine.slices);
        const fineBefore = fineRequest(prepared, "q01");
        prepared.gold = [];
        expect(fineRequest(prepared, "q01")).toEqual(fineBefore);
        expect(buildCandidates(prepared.segmentations, fine.slices)).toEqual(candidates);
        const request = renderCandidateRequest(prepared.blockPrompt, { topicId: prepared.topic.topic_id,
            title: prepared.topic.title, scope: prepared.topic.user_question_or_scope }, prepared.queries.q01,
        candidates.map((entry) => entry.block));
        for (const entry of candidates) expect(request.user).toContain(entry.block.text);
        for (const secret of ["FRONTMATTER_SECRET", "HIDDEN_A_SECRET", "GOLD_SECRET", "HIDDEN_C_SECRET", "not model input"])
            expect(request.user).not.toContain(secret);
    });
    it("accepts only the exact block schema, known candidate IDs and at most 40 distinct IDs", () => {
        const prepared = fixture();
        const fine = resolveFine(prepared, "q01", fineOutput());
        const candidates = buildCandidates(prepared.segmentations, fine.slices);
        const ids = selectedIds(prepared);
        expect(resolveBlocks(prepared, candidates, blockOutput(prepared, ids)).slices.length).toBe(3);
        const outside = prepared.gold[0]!.block.blockId;
        expect(() => resolveBlocks(prepared, candidates, blockOutput(prepared, [ids[0]!, outside]))).toThrow();
        expect(() => resolveBlocks(prepared, candidates, blockOutput(prepared, [ids[0]!, ids[0]!]))).toThrow();
        expect(() => resolveBlocks(prepared, candidates, blockOutput(prepared, ids, { omitted: [] }))).toThrow();
        expect(() => resolveBlocks(prepared, candidates, blockOutput(prepared, Array.from({ length: 41 }, (_, i) => blockIdOf(1, i + 1))))).toThrow();
    });
    it("verifies actual grouped A-B-A order and each source body", () => {
        const prepared = fixture();
        const fine = resolveFine(prepared, "q01", fineOutput());
        const candidates = buildCandidates(prepared.segmentations, fine.slices);
        const ids = selectedIds(prepared);
        const blocks = resolveBlocks(prepared, candidates, blockOutput(prepared, ids));
        const grouped = verifiedGrouped(blocks.slices, prepared.sourcesByPath);
        expect(grouped.blockOrder).toEqual(ids);
        expect(grouped.body).toBe("Alpha one\n\nBeta one\n\nAlpha two");
        expect(grouped.full.indexOf("Alpha one")).toBeLessThan(grouped.full.indexOf("Beta one"));
        expect(grouped.full.indexOf("Beta one")).toBeLessThan(grouped.full.indexOf("Alpha two"));
        expect(() => verifiedGrouped(blocks.slices, prepared.sourcesByPath, renderGroupedSlices)).toThrow("grouped output order or body mismatch");
        const adjacent = verifiedGrouped([blocks.slices[0]!, blocks.slices[2]!], prepared.sourcesByPath);
        expect(adjacent.full.match(/<!-- source:/g)?.length).toBe(1);
        expect(() => verifiedGrouped([{ ...blocks.slices[0]!, sliceSha256: "wrong" }], prepared.sourcesByPath)).toThrow();
    });
});

describe("runs, gating and accounting", () => {
    it("dry-run reads no network and creates no run directory", async () => {
        const prepared = fixture();
        const result = await executeRun(prepared, "q02", { root: temp, runId: "dry", dryRun: true });
        expect(result).toEqual({ status: "dry-run", runId: null, inputDigests: prepared.inputDigests });
        expect(calls.length).toBe(0);
        expect(existsSync(join(temp, "records"))).toBe(false);
    });
    it("persists fine raw, model, finish and usage even when validation fails", async () => {
        const prepared = fixture();
        replies.push(envelope("not JSON"));
        const result = await executeRun(prepared, "q01", { root: temp, runId: "bad-fine", dryRun: false, apiKey: "key" });
        expect(result.status).toBe("error");
        expect(existsSync(join(temp, "records/bad-fine/fine-response.raw.json"))).toBe(true);
        const saved = record("bad-fine");
        expect(saved.fine.responseModel).toBe("qwen3.8-flash-next-nvfp4");
        expect(saved.fine.finishReason).toBe("stop");
        expect(saved.fine.usage).toEqual({ promptTokens: 100, completionTokens: 20, totalTokens: 120 });
        expect(saved.fine.rawModelOutput).toBe("not JSON");
        expect(saved.block.status).toBe("pending");
        const report = await reportRun(prepared, "bad-fine", { root: temp, tokenMode: "off" });
        expect(report.retrieval).toBeNull();
        expect(report.gold).toBeNull();
        expect(report.generationUsage.fine?.totalTokens).toBe(120);
    });
    it("rejects stale failed-run reports before creating or overwriting artifacts", async () => {
        const prepared = fixture();
        replies.push(envelope("not JSON"));
        expect((await executeRun(prepared, "q01", { root: temp, runId: "failed-report", dryRun: false, apiKey: "key" })).status)
            .toBe("error");
        const dir = join(temp, "records/failed-report");
        const saved = record("failed-report");
        const paths = [join(dir, "report.json"), join(dir, "report.md")];
        const oldDigest = sha256Buffer(readFileSync(join(here, "../pi-wiki-recall/prompts/slice-select-fine.json")));
        saved.inputDigests["fine-prompt"] = oldDigest;
        writeFileSync(join(dir, "run.json"), JSON.stringify(saved));
        const callCount = calls.length;
        await expect(reportRun(prepared, "failed-report", { root: temp, tokenMode: "off" })).rejects.toThrow("invalid run identity or inputs");
        for (const path of paths) expect(existsSync(path)).toBe(false);
        const sentinels = ["sentinel-json\n", "sentinel-markdown\n"];
        paths.forEach((path, index) => writeFileSync(path, sentinels[index]!));
        await expect(reportRun(prepared, "failed-report", { root: temp, tokenMode: "off" })).rejects.toThrow("invalid run identity or inputs");
        paths.forEach((path, index) => expect(readFileSync(path, "utf8")).toBe(sentinels[index]!));

        saved.inputDigests = { ...prepared.inputDigests };
        saved.topicId = "another-topic";
        writeFileSync(join(dir, "run.json"), JSON.stringify(saved));
        await expect(reportRun(prepared, "failed-report", { root: temp, tokenMode: "off" })).rejects.toThrow("invalid run identity or inputs");
        paths.forEach((path, index) => expect(readFileSync(path, "utf8")).toBe(sentinels[index]!));
        saved.topicId = prepared.topic.topic_id;
        writeFileSync(join(dir, "run.json"), JSON.stringify(saved));
        const report = await reportRun(prepared, "failed-report", { root: temp, tokenMode: "off" });
        expect(report.status).toBe("error");
        expect(report.retrieval).toBeNull();
        expect(JSON.parse(readFileSync(paths[0]!, "utf8")).status).toBe("error");
        expect(readFileSync(paths[1]!, "utf8")).not.toBe(sentinels[1]);
        expect(calls.length).toBe(callCount);
    });
    it("replays repeated-heading IDs through the same materialization path as the run", async () => {
        const prepared = fixture();
        prepared.sources = [topicSourceFromText("repeat.md", "# Root\n## One\n### Pricing\nPrice one\n## Two\n### Pricing\nPrice two\n")];
        prepared.sourcesByPath = new Map(prepared.sources.map((source) => [source.path, source]));
        prepared.topic = { ...prepared.topic, primary_source_slugs: prepared.sources.map((source) => source.path) };
        prepared.segmentations = segmentTopicSources(prepared.topic, prepared.sources);
        prepared.gold = [];
        const blocks = prepared.segmentations[0]!.blocks;
        const ids = ["Price two", "Price one"].map((text) => blocks.find((block) => block.text === text)!.blockId);
        replies.push(envelope(JSON.stringify({ ids: [4, 2] })), envelope(blockOutput(prepared, ids)));
        expect((await executeRun(prepared, "q01", { root: temp, runId: "repeated", dryRun: false, apiKey: "key" })).status)
            .toBe("resolved");
        const verified = verifyResolvedRun(prepared, temp, "repeated");
        expect(verified.fine.slices.map((slice) => [slice.heading, slice.startLine, slice.endLine]))
            .toEqual([["Pricing", 6, 8], ["Pricing", 3, 4]]);
        expect(verified.block.slices.map((slice) => slice.blockId)).toEqual(ids);
        expect(findQ01Run(prepared, temp)).toBe("repeated");
    });
    it("retains each invalid numbered reply and never sends stage two", async () => {
        const prepared = fixture();
        const invalid = [
            '{"ids":[999]}', '{"ids":[1,1]}', '{"ids":[]}', '{"ids":[0]}', '{"ids":[-1]}',
            '{"ids":[1.5]}', '{"ids":[1.0]}', '{"ids":[2e0]}', '{"ids":[1.0000000000000001]}',
            '{"ids":[9007199254740992]}', '{"ids":["1"]}', '{"ids":[null]}',
            '{"ids":[true]}', '{"ids":[1],"extra":true}', '{"ids":[1],"ids":[2]}',
            '{"ids":[1],"\\u0069ds":[2]}', '{"ids":"1"}', '{}', '[]', 'null', '{"ids":[1]',
            '    ```json\n{"ids":[1]}\n```', '```json\n{"ids":[1]}\n    ```',
            '\t```json\n{"ids":[1]}\n```', '```json\n{"ids":[1]}\n\t```',
            ' \n    ```json\n{"ids":[1]}\n```\n',
        ];
        for (const [index, output] of invalid.entries()) {
            const runId = `invalid-${index}`;
            const response = envelope(output);
            replies.push(response);
            const result = await executeRun(prepared, "q01", { root: temp, runId, dryRun: false, apiKey: "key" });
            expect(result.status).toBe("error");
            const saved = record(runId);
            expect(saved.fine.status).toBe("error");
            expect(saved.fine.rawModelOutput).toBe(output);
            expect(saved.fine.usage.totalTokens).toBe(120);
            expect(saved.block.status).toBe("pending");
            const raw = JSON.parse(readFileSync(join(temp, "records", runId, "fine-response.raw.json"), "utf8"));
            expect(Buffer.from(raw.bodyBase64, "base64").toString("utf8")).toBe(response);
            expect(raw.bodySha256).toBe(sha256Buffer(Buffer.from(response)));
            expect(saved.fine.responseSha256).toBe(raw.bodySha256);
            expect(existsSync(join(temp, "records", runId, "block-request.json"))).toBe(false);
            expect(calls.filter((call) => call.url.endsWith("/chat/completions"))).toHaveLength(index + 1);
        }
        expect(findQ01Run(prepared, temp)).toBeNull();
        const callCount = calls.length;
        await expect(executeRun(prepared, "q02", { root: temp, runId: "invalid-q02", dryRun: false, apiKey: "key" }))
            .rejects.toThrow("q02 requires a protocol-valid resolved q01 run");
        expect(calls.length).toBe(callCount);
        expect(resolveFine(prepared, "q01", '{"\\u0069ds":[1,2]}')).toEqual(resolveFine(prepared, "q01", fineOutput()));
    });
    it("keeps raw output and usage when the model does not finish normally", async () => {
        const prepared = fixture();
        replies.push(envelope(fineOutput(), { choices: [{ finish_reason: "length", message: { content: "partial" } }] }));
        const result = await executeRun(prepared, "q01", { root: temp, runId: "truncated", dryRun: false, apiKey: "key" });
        expect(result.status).toBe("error");
        expect(existsSync(join(temp, "records/truncated/fine-response.raw.json"))).toBe(true);
        expect(record("truncated").fine.finishReason).toBe("length");
        expect(record("truncated").fine.usage.totalTokens).toBe(120);
        expect(record("truncated").fine.rawModelOutput).toBe("partial");
    });
    it("persists block raw and both costs on an out-of-candidate response without gold metrics", async () => {
        const prepared = fixture();
        replies.push(envelope(fineOutput(), { usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 } }),
            envelope(blockOutput(prepared, [selectedIds(prepared)[0]!, prepared.gold[0]!.block.blockId])));
        const result = await executeRun(prepared, "q01", { root: temp, runId: "bad-block", dryRun: false, apiKey: "key" });
        expect(result.status).toBe("error");
        expect(existsSync(join(temp, "records/bad-block/fine-response.raw.json"))).toBe(true);
        expect(existsSync(join(temp, "records/bad-block/block-response.raw.json"))).toBe(true);
        const saved = record("bad-block");
        expect(saved.fine.status).toBe("resolved");
        expect(saved.fine.usage.totalTokens).toBe(55);
        expect(saved.block.status).toBe("error");
        expect(saved.block.usage.totalTokens).toBe(120);
        expect(saved.candidates.count).toBeGreaterThan(0);
        expect(saved.candidates.sha256).toBeString();
        const report = await reportRun(prepared, "bad-block", { root: temp, tokenMode: "off" });
        expect(report.retrieval).toBeNull();
        expect(report.gold).toBeNull();
        expect(report.generationUsage.block?.totalTokens).toBe(120);
        expect(findQ01Run(prepared, temp)).toBeNull();
        const blockRequest = calls.find((call) => call.url.endsWith("/chat/completions") &&
            call.body.messages[1].content.includes("CANDIDATE BLOCKS"));
        expect(blockRequest.body.messages[1].content).not.toContain("GOLD_SECRET");
    });
    it("records and reports every invalid ID when no candidate is selected", async () => {
        const prepared = fixture();
        const invalid = [prepared.gold[0]!.block.blockId, "not-an-id"];
        replies.push(envelope(fineOutput()), envelope(blockOutput(prepared, invalid)));
        const result = await executeRun(prepared, "q01", { root: temp, runId: "all-invalid", dryRun: false, apiKey: "key" });
        expect(result.status).toBe("error");
        const saved = record("all-invalid");
        expect(saved.block.status).toBe("error");
        for (const id of invalid) expect(saved.block.error).toContain(id);
        const report = await reportRun(prepared, "all-invalid", { root: temp, tokenMode: "off" });
        for (const id of invalid) expect(report.error).toContain(id);
        expect(report.retrieval).toBeNull();
        expect(findQ01Run(prepared, temp)).toBeNull();
    });
    for (const queryIds of [["q01", "q02"], ["models-q01", "models-q02"], ["mc01", "mc02"]] as const) {
        it(`rejects half-fenced ${queryIds[0]} responses without unlocking ${queryIds[1]}`, async () => {
            const [first, second] = queryIds;
            const prepared = fixture();
            prepared.queryIds = queryIds;
            prepared.queries = { [first]: "Question one?", [second]: "Question two?" };
            prepared.gold = prepared.gold.map((entry) => ({ ...entry,
                gold: { ...entry.gold, queryId: entry.gold.queryId === "q01" ? first : second } }));
            const bare = fineOutput();
            for (const [name, output] of [["opening", `\`\`\`json\n${bare}`], ["closing", `${bare}\n\`\`\``]] as const) {
                const runId = `${first}-${name}`;
                const response = envelope(output);
                const chatCount = calls.filter((call) => call.url.endsWith("/chat/completions")).length;
                replies.push(response);
                const result = await executeRun(prepared, first, { root: temp, runId, dryRun: false, apiKey: "key" });
                expect(result.status).toBe("error");
                const saved = record(runId);
                expect(saved.status).toBe("error");
                expect(saved.fine.status).toBe("error");
                expect(saved.fine.error).toContain("not_json");
                expect(saved.fine.rawModelOutput).toBe(output);
                expect(saved.block.status).toBe("pending");
                const raw = JSON.parse(readFileSync(join(temp, "records", runId, "fine-response.raw.json"), "utf8"));
                expect(raw.httpStatus).toBe(200);
                expect(Buffer.from(raw.bodyBase64, "base64").toString("utf8")).toBe(response);
                expect(raw.bodySha256).toBe(sha256Buffer(Buffer.from(response)));
                expect(saved.fine.responseSha256).toBe(raw.bodySha256);
                expect(existsSync(join(temp, "records", runId, "block-request.json"))).toBe(false);
                expect(calls.filter((call) => call.url.endsWith("/chat/completions"))).toHaveLength(chatCount + 1);
                expect(findQ01Run(prepared, temp)).toBeNull();
                const callCount = calls.length;
                await expect(executeRun(prepared, second, { root: temp, runId: `${second}-${name}`, dryRun: false, apiKey: "key" }))
                    .rejects.toThrow(`${second} requires a protocol-valid resolved ${first} run`);
                expect(calls.length).toBe(callCount);
            }
            const resolvedBare = resolveFine(prepared, first, bare);
            for (const output of [`\`\`\`json\n${bare}\n\`\`\``, `\`\`\`\`json\n${bare}\n\`\`\`\`\``, `~~~json\n${bare}\n~~~~`,
                ` \t\r\n   \`\`\`json\r\n${bare}\r\n   \`\`\`\r\n\t\r\n`, ` \t${bare}  `])
                expect(resolveFine(prepared, first, output)).toEqual(resolvedBare);
            for (const output of [`\`\`\`json\n${bare}\n~~~`, `\`\`\`\`json\n${bare}\n\`\`\``,
                `    \`\`\`json\n${bare}\n\`\`\``, `\`\`\`json\n${bare}\n    \`\`\``])
                expect(() => resolveFine(prepared, first, output)).toThrow("not_json");
            const complete = `\`\`\`json\n${bare}\n\`\`\``;
            replies.push(envelope(complete), envelope(blockOutput(prepared, selectedIds(prepared))));
            const completeRun = `${first}-complete`;
            expect((await executeRun(prepared, first, { root: temp, runId: completeRun, dryRun: false, apiKey: "key" })).status).toBe("resolved");
            expect(verifyResolvedRun(prepared, temp, completeRun).record.fine.rawModelOutput).toBe(complete);
            expect(findQ01Run(prepared, temp)).toBe(completeRun);
            expect((await runValid(prepared, second, `${second}-complete`)).status).toBe("resolved");

            // A previously resolved record with a half fence must not pass replay either.
            const dir = join(temp, "records", completeRun);
            const legacy = record(completeRun);
            const raw = JSON.parse(readFileSync(join(dir, "fine-response.raw.json"), "utf8"));
            const legacyOutput = `\`\`\`json\n${bare}`;
            const legacyBody = Buffer.from(envelope(legacyOutput));
            raw.bodyBase64 = legacyBody.toString("base64");
            raw.bodySha256 = sha256Buffer(legacyBody);
            legacy.fine.rawModelOutput = legacyOutput;
            legacy.fine.responseSha256 = raw.bodySha256;
            writeFileSync(join(dir, "fine-response.raw.json"), JSON.stringify(raw));
            writeFileSync(join(dir, "run.json"), JSON.stringify(legacy));
            expect(legacy.status).toBe("resolved");
            expect(() => verifyResolvedRun(prepared, temp, completeRun)).toThrow("not_json");
            expect(findQ01Run(prepared, temp)).toBeNull();
            const callCount = calls.length;
            await expect(executeRun(prepared, second, { root: temp, runId: `${second}-legacy`, dryRun: false, apiKey: "key" }))
                .rejects.toThrow(`${second} requires a protocol-valid resolved ${first} run`);
            expect(calls.length).toBe(callCount);
        });
    }
    it("does not let an old prompt digest or old reply unlock a new q02", async () => {
        const prepared = fixture();
        const oldDigest = sha256Buffer(readFileSync(join(here, "../pi-wiki-recall/prompts/slice-select-fine.json")));
        expect(prepared.inputDigests["fine-prompt"]).toBe(sha256Buffer(readFileSync(finePromptPath)));
        expect(prepared.inputDigests["fine-prompt"]).not.toBe(oldDigest);
        expect((await runValid(prepared, "q01", "old-first")).status).toBe("resolved");
        const dir = join(temp, "records/old-first");
        const legacy = record("old-first");
        legacy.inputDigests["fine-prompt"] = oldDigest;
        writeFileSync(join(dir, "run.json"), JSON.stringify(legacy));
        expect(() => verifyResolvedRun(prepared, temp, "old-first")).toThrow("run identity or inputs mismatch");
        expect(findQ01Run(prepared, temp)).toBeNull();
        let callCount = calls.length;
        await expect(executeRun(prepared, "q02", { root: temp, runId: "old-digest-q02", dryRun: false, apiKey: "key" }))
            .rejects.toThrow("q02 requires a protocol-valid resolved q01 run");
        expect(calls.length).toBe(callCount);

        legacy.inputDigests["fine-prompt"] = prepared.inputDigests["fine-prompt"];
        const oldOutput = JSON.stringify({ topic_id: prepared.topic.topic_id, slices: [{ source: "a.md", start_heading: "Section A",
            end_heading: null, whole_document: false, purpose: "evidence", evidence_type: "version-limited", query_hints: ["q01"] }],
        omitted: [{ source: "b.md", reason: "not selected" }, { source: "c.md", reason: "not selected" }] });
        const raw = JSON.parse(readFileSync(join(dir, "fine-response.raw.json"), "utf8"));
        const oldBody = Buffer.from(envelope(oldOutput));
        raw.bodyBase64 = oldBody.toString("base64");
        raw.bodySha256 = sha256Buffer(oldBody);
        legacy.fine.rawModelOutput = oldOutput;
        legacy.fine.responseSha256 = raw.bodySha256;
        writeFileSync(join(dir, "fine-response.raw.json"), JSON.stringify(raw));
        writeFileSync(join(dir, "run.json"), JSON.stringify(legacy));
        expect(() => verifyResolvedRun(prepared, temp, "old-first")).toThrow("fine output must contain only ids");
        expect(findQ01Run(prepared, temp)).toBeNull();
        callCount = calls.length;
        await expect(executeRun(prepared, "q02", { root: temp, runId: "old-reply-q02", dryRun: false, apiKey: "key" }))
            .rejects.toThrow("q02 requires a protocol-valid resolved q01 run");
        expect(calls.length).toBe(callCount);
        expect((await runValid(prepared, "q01", "new-first")).status).toBe("resolved");
        expect(findQ01Run(prepared, temp)).toBe("new-first");
        expect((await runValid(prepared, "q02", "new-second")).status).toBe("resolved");
        expect(record("new-second").q01RunId).toBe("new-first");
    });
    it("rechecks the new first-query request, response, candidates, slices and artifacts", async () => {
        const prepared = fixture();
        expect((await runValid(prepared, "q01", "integrity-first")).status).toBe("resolved");
        const dir = join(temp, "records/integrity-first");
        const names = ["run.json", "fine-request.json", "fine-response.raw.json", "fine.md"];
        const originals = new Map(names.map((name) => [name, readFileSync(join(dir, name), "utf8")]));
        const changes: [string, (value: string) => string][] = [
            ["fine-request.json", (value) => `${value} `],
            ["fine-response.raw.json", (value) => JSON.stringify({ ...JSON.parse(value), bodySha256: "bad" })],
            ["run.json", (value) => { const item = JSON.parse(value); item.candidates.sha256 = "bad"; return JSON.stringify(item); }],
            ["run.json", (value) => { const item = JSON.parse(value); item.fine.slices[0].sliceRawSha256 = "bad"; return JSON.stringify(item); }],
            ["run.json", (value) => { const item = JSON.parse(value); item.model = "wrong"; return JSON.stringify(item); }],
            ["fine.md", () => "tampered"],
        ];
        for (const [name, change] of changes) {
            writeFileSync(join(dir, name), change(originals.get(name)!));
            expect(() => verifyResolvedRun(prepared, temp, "integrity-first")).toThrow();
            expect(findQ01Run(prepared, temp)).toBeNull();
            writeFileSync(join(dir, name), originals.get(name)!);
        }
        expect(findQ01Run(prepared, temp)).toBe("integrity-first");
    });
    it("rejects q02 before a verified q01, permits a q01 gold miss and rechecks artifacts", async () => {
        const prepared = fixture();
        await expect(executeRun(prepared, "q02", { root: temp, runId: "too-early", dryRun: false, apiKey: "key" })).rejects.toThrow();
        expect(calls.length).toBe(0);
        expect((await runValid(prepared, "q01", "first")).status).toBe("resolved");
        expect(record("first").inputDigests).toEqual(prepared.inputDigests);
        const report = await reportRun(prepared, "first", { root: temp, tokenMode: "off" });
        expect(report.gold!.hits.count).toBe(0);
        expect(report.gold!.hits.denominator).toBe(1);
        expect(findQ01Run(prepared, temp)).toBe("first");
        expect((await runValid(prepared, "q02", "second")).status).toBe("resolved");
        expect(record("second").q01RunId).toBe("first");
        writeFileSync(join(temp, "records/first/grouped.md"), "tampered");
        expect(() => verifyResolvedRun(prepared, temp, "first")).toThrow();
        expect(findQ01Run(prepared, temp)).toBeNull();
        await expect(executeRun(prepared, "q02", { root: temp, runId: "after-tamper", dryRun: false, apiKey: "key" })).rejects.toThrow();
    });
    it("gates Models' second query on its own verified first query", async () => {
        const other = fixture();
        expect((await runValid(other, "q01", "other-first")).status).toBe("resolved");
        const sameIds = fixture();
        expect(sameIds.queryIds).toEqual(other.queryIds);
        const foreignTopic = { ...sameIds, topic: { ...sameIds.topic, topic_id: "different-corpus-topic" } };
        const foreignInputs = { ...sameIds, inputDigests: { ...sameIds.inputDigests, fixture: "different-corpus" } };
        for (const [name, corpus] of [["topic", foreignTopic], ["inputs", foreignInputs]] as const) {
            expect(findQ01Run(corpus, temp)).toBeNull();
            const before = calls.length;
            await expect(executeRun(corpus, "q02", { root: temp, runId: `same-ids-${name}`, dryRun: false, apiKey: "key" }))
                .rejects.toThrow("q02 requires a protocol-valid resolved q01 run");
            expect(calls.length).toBe(before);
        }
        const prepared = fixture();
        prepared.queryIds = ["models-q01", "models-q02"];
        prepared.queries = { "models-q01": "Question one?", "models-q02": "Question two?" };
        prepared.gold = prepared.gold.map((entry) => ({ ...entry,
            gold: { ...entry.gold, queryId: entry.gold.queryId === "q01" ? "models-q01" : "models-q02" } }));
        expect(findQ01Run(prepared, temp)).toBeNull();
        const callCount = calls.length;
        await expect(executeRun(prepared, "models-q02", { root: temp, runId: "too-early-models", dryRun: false, apiKey: "key" }))
            .rejects.toThrow("models-q02 requires a protocol-valid resolved models-q01 run");
        await expect(executeRun(prepared, "q01", { root: temp, runId: "wrong-query", dryRun: true })).rejects.toThrow("unknown query");
        expect(calls.length).toBe(callCount);
        expect((await runValid(prepared, "models-q01", "models-first")).status).toBe("resolved");
        expect(findQ01Run(prepared, temp)).toBe("models-first");
        expect((await runValid(prepared, "models-q02", "models-second")).status).toBe("resolved");
        expect(record("models-second").q01RunId).toBe("models-first");
        expect(verifyResolvedRun(prepared, temp, "models-second").record.queryId).toBe("models-q02");
        expect((await reportRun(prepared, "models-second", { root: temp, tokenMode: "off" })).queryId).toBe("models-q02");
        writeFileSync(join(temp, "records/models-first/grouped.md"), "tampered");
        expect(findQ01Run(prepared, temp)).toBeNull();
        await expect(executeRun(prepared, "models-q02", { root: temp, runId: "tampered-models", dryRun: false, apiKey: "key" }))
            .rejects.toThrow("models-q02 requires a protocol-valid resolved models-q01 run");
    });
    it("reports separate fine and grouped counts, costs, accessibility, actual order and manual pending", async () => {
        const prepared = fixture();
        expect((await runValid(prepared, "q01", "reportable")).status).toBe("resolved");
        let measured = 0;
        const counter = async (text: string) => { measured++; return text.length; };
        const off = await reportRun(prepared, "reportable", { root: temp, tokenMode: "off", counter });
        expect(measured).toBe(0);
        expect(off.retrieval!.fine.body.tokens).toBeNull();
        expect(off.retrieval!.grouped.headers.tokens).toBeNull();
        const report = await reportRun(prepared, "reportable", { root: temp, tokenMode: "count", counter });
        expect(measured).toBe(6);
        expect(report.retrieval!.grouped.body.tokens).toBe("Alpha one\n\nBeta one\n\nAlpha two".length);
        expect(report.retrieval!.fine.full.tokens).toBeGreaterThan(0);
        expect(report.retrieval!.grouped.full.tokens).toBeGreaterThan(0);
        expect(report.generationUsage.fine?.totalTokens).toBe(120);
        expect(report.generationUsage.block?.totalTokens).toBe(120);
        expect(report.gold!.accessible.count).toBe(0);
        expect(report.gold!.accessible.denominator).toBe(1);
        expect(report.gold!.hits.denominator).toBe(1);
        const ids = selectedIds(prepared);
        expect(report.groupedBlockOrder).toEqual(ids);
        expect(report.manualAssessment).toBe("pending");
        expect(report.evidenceStatus).toContain("文档快照");
        await reportRun(prepared, "reportable", { root: temp, tokenMode: "count", apiKey: "key" });
        expect(calls.filter((call) => call.url.endsWith("/messages/count_tokens")).length).toBe(6);
        const measuredOff = await measureTexts({ body: "b", headers: "h", full: "f" }, "off", counter);
        expect(measuredOff.full.tokens).toBeNull();
        expect(measured).toBe(6);
    });
    it("keeps the full 5 and 10 gold denominators despite inaccessible blocks", async () => {
        const prepared = fixture();
        const exemplar = prepared.gold[0]!;
        const all = prepared.segmentations.flatMap((entry) => entry.blocks);
        expect(all.length).toBeGreaterThanOrEqual(10);
        prepared.gold = [...all.slice(0, 5).map((block) => ({ ...exemplar,
            gold: { ...exemplar.gold, queryId: "q01" }, block })),
        ...all.slice(0, 10).map((block) => ({ ...exemplar,
            gold: { ...exemplar.gold, queryId: "q02" }, block }))];
        expect((await runValid(prepared, "q01", "five")).status).toBe("resolved");
        expect((await runValid(prepared, "q02", "ten")).status).toBe("resolved");
        for (const [runId, denominator] of [["five", 5], ["ten", 10]] as const) {
            const report = await reportRun(prepared, runId, { root: temp, tokenMode: "off" });
            expect(report.gold!.denominator).toBe(denominator);
            expect(report.gold!.accessible.denominator).toBe(denominator);
            expect(report.gold!.hits.denominator).toBe(denominator);
            expect(report.gold!.accessible.count).toBeLessThan(denominator);
            expect(record(runId).goldAccessibility.denominator).toBe(denominator);
        }
    });
});
