import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanHeadings, sha256Buffer, topicSourceFromText, type PromptTemplate, type StoredSlice, type TopicMapEntry } from "../pi-wiki-recall/slice-select.ts";
import { blockIdOf, segmentTopicSources } from "../pi-wiki-recall/block-select.ts";
import { renderCandidateRequest, renderGroupedSlices } from "../pi-wiki-recall/fine-block-refine.ts";
import { buildCandidates, candidateSummary, executeRun, fineRequest, findQ01Run, measureTexts, prepareFrozen,
    reportRun, resolveBlocks, resolveFine, verifiedGrouped, verifyResolvedRun, type Prepared, type QueryId } from "./run.ts";

const here = import.meta.dir;
const originalFetch = globalThis.fetch;
let temp = "";
let calls: { url: string; body: any }[] = [];
let replies: string[] = [];

function prompt(name: string): PromptTemplate {
    return JSON.parse(readFileSync(join(here, "../pi-wiki-recall/prompts", name), "utf8"));
}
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
    return { topic, sources, segmentations, gold, sourcesByPath: new Map(sources.map((source) => [source.path, source])),
        queries: { q01: "Question one?", q02: "Question two?" }, finePrompt: prompt("slice-select-fine.json"),
        blockPrompt: prompt("fine-block-refine.json"), inputDigests: { fixture: "test" }, blockMapSha256: "test-map" };
}
function fineOutput(prepared: Prepared, queryId: QueryId): string {
    return JSON.stringify({ topic_id: prepared.topic.topic_id, slices: ["Section A", "Section B"].map((heading) => ({
        source: "a.md", start_heading: heading, end_heading: null, whole_document: false,
        purpose: "evidence", evidence_type: "version-limited", query_hints: [queryId],
    })), omitted: [{ source: "b.md", reason: "not selected" }, { source: "c.md", reason: "not selected" }] });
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
    replies.push(envelope(fineOutput(prepared, queryId)), envelope(blockOutput(prepared, selectedIds(prepared))));
    return executeRun(prepared, queryId, { root: temp, runId, dryRun: false, apiKey: "test-key" });
}

beforeEach(() => { temp = mkdtempSync(join(tmpdir(), "gbrain-recall-")); calls = []; replies = []; useMockFetch(); });
afterEach(() => { globalThis.fetch = originalFetch; rmSync(temp, { recursive: true, force: true }); });

describe("frozen GBrain inputs", () => {
    it("matches all four exact fixture bytes and digests", () => {
        const expected: Record<string, [number, string]> = {
            "topic.json": [1185, "e0c6cbdf2e8f63135597fcde87c39d264683d5210d34a7b89c68e7e7427e2ff8"],
            "queries.json": [888, "8faefc2b91cac0af0c3ff37bc7fc61286451b342e5cf59c6efb7e76669fa6829"],
            "source-manifest.json": [2956, "f265d4f0268db1e51aeea198fe2a2d441be3f862867edf85d08cfbf92361d38b"],
            "gold-blocks.json": [8291, "624e7aa73ab6051f6f47d7644ad74c394d74788b4315ec0e31517c41681fcebc"],
        };
        for (const [name, [length, hash]] of Object.entries(expected)) {
            const bytes = readFileSync(join(here, "fixtures", name));
            expect(bytes.length).toBe(length);
            expect(sha256Buffer(bytes)).toBe(hash);
        }
        const gold = JSON.parse(readFileSync(join(here, "fixtures/gold-blocks.json"), "utf8"));
        expect(gold.blocks.length).toBe(15);
        expect(gold.blocks.every((entry: Record<string, unknown>) => !("blockId" in entry))).toBe(true);
    });
    it.skipIf(!existsSync("/home/g0/wiki-sources/backend/gbrain/v0-48-4-0-upstream-ranker-wave.md"))(
        "verifies all 13 sources, 628-block digest and 15 unique anchors", () => {
            const prepared = prepareFrozen();
            expect(prepared.sources.length).toBe(13);
            expect(prepared.segmentations.flatMap((entry) => entry.blocks).length).toBe(628);
            expect(prepared.blockMapSha256).toBe("dee27fffb0070052f4b683142a44beba9a1c51987ef780cf6fd4101aab9c4297");
            expect(prepared.gold.filter((entry) => entry.gold.queryId === "q01").length).toBe(5);
            expect(prepared.gold.filter((entry) => entry.gold.queryId === "q02").length).toBe(10);
            const critical = prepared.gold.find((entry) => entry.gold.anchor.includes("旧补丁⑤"))!;
            expect(critical.block.blockId).toBe(blockIdOf(11, 1));
            const preamble = new Set(buildCandidates(prepared.segmentations, []).map((entry) => entry.block.blockId));
            expect(preamble.has(critical.block.blockId)).toBe(true);
            for (const segmentation of prepared.segmentations) {
                const firstH2 = scanHeadings(segmentation.source.lines).find((heading) => heading.level === 2)?.line ?? Infinity;
                for (const block of segmentation.blocks) {
                    expect(preamble.has(block.blockId)).toBe(block.endLine < firstH2);
                }
            }
            for (const queryId of ["q01", "q02"] as const) {
                const request = fineRequest(prepared, queryId);
                for (const source of prepared.sources) expect(request.user).toContain(source.text);
            }
        },
    );
});

describe("candidate and retrieval protocol", () => {
    it("supplements every source preamble without gold and excludes partially contained blocks", () => {
        const prepared = fixture();
        const fine = resolveFine(prepared, "q01", fineOutput(prepared, "q01"));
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
        const fine = resolveFine(prepared, "q01", fineOutput(prepared, "q01"));
        const candidates = buildCandidates(prepared.segmentations, fine.slices);
        const request = renderCandidateRequest(prepared.blockPrompt, { topicId: prepared.topic.topic_id,
            title: prepared.topic.title, scope: prepared.topic.user_question_or_scope }, prepared.queries.q01,
        candidates.map((entry) => entry.block));
        for (const entry of candidates) expect(request.user).toContain(entry.block.text);
        for (const secret of ["FRONTMATTER_SECRET", "HIDDEN_A_SECRET", "GOLD_SECRET", "HIDDEN_C_SECRET", "not model input"])
            expect(request.user).not.toContain(secret);
    });
    it("accepts only the exact block schema, known candidate IDs and at most 40 distinct IDs", () => {
        const prepared = fixture();
        const fine = resolveFine(prepared, "q01", fineOutput(prepared, "q01"));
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
        const fine = resolveFine(prepared, "q01", fineOutput(prepared, "q01"));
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
        expect(result).toEqual({ status: "dry-run", runId: null });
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
    it("keeps raw output and usage when the model does not finish normally", async () => {
        const prepared = fixture();
        replies.push(envelope(fineOutput(prepared, "q01"), { choices: [{ finish_reason: "length", message: { content: "partial" } }] }));
        const result = await executeRun(prepared, "q01", { root: temp, runId: "truncated", dryRun: false, apiKey: "key" });
        expect(result.status).toBe("error");
        expect(existsSync(join(temp, "records/truncated/fine-response.raw.json"))).toBe(true);
        expect(record("truncated").fine.finishReason).toBe("length");
        expect(record("truncated").fine.usage.totalTokens).toBe(120);
        expect(record("truncated").fine.rawModelOutput).toBe("partial");
    });
    it("persists block raw and both costs on an out-of-candidate response without gold metrics", async () => {
        const prepared = fixture();
        replies.push(envelope(fineOutput(prepared, "q01"), { usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 } }),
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
        replies.push(envelope(fineOutput(prepared, "q01")), envelope(blockOutput(prepared, invalid)));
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
    it("rejects q02 before a verified q01, permits a q01 gold miss and rechecks artifacts", async () => {
        const prepared = fixture();
        await expect(executeRun(prepared, "q02", { root: temp, runId: "too-early", dryRun: false, apiKey: "key" })).rejects.toThrow();
        expect(calls.length).toBe(0);
        expect((await runValid(prepared, "q01", "first")).status).toBe("resolved");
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
        expect(report.evidenceStatus).toContain("#4874");
        expect(report.evidenceStatus).toContain("Open");
        expect(report.evidenceStatus).toContain("已关闭未合并");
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
