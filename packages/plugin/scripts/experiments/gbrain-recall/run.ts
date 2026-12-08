#!/usr/bin/env bun
import { constants, existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha256Hex } from "../pi-wiki-recall/lib.ts";
import {
    CHAT_URL, COUNT_TOKENS_URL, DEFAULT_MODEL, FINE_PROMPT_PATH, MAX_OUTPUT_TOKENS, REQUEST_TIMEOUT_MS,
    TEMPERATURE, WIKI_ROOT, assertNoSymlinkComponents, checkOmissionCoverage, checkStrataHealth, countTokens,
    defaultRunId, extractLineRange, jsonText, loadVerifiedSource, parseQueries, parseSelectionOutput,
    parseSourceManifest, parseTopicMap, renderSliceRequest, renderSlicesMarkdown, resolveSlice, scanHeadings,
    sha256Buffer, sliceCommentOf, validatePromptTemplate, validateRunId, verifySliceIntegrity,
    type ModelUsage, type OmittedSource, type PromptTemplate, type RenderedRequest, type ResolvedSlice,
    type StoredSlice, type TopicMapEntry, type TopicSource, type TopicView,
} from "../pi-wiki-recall/slice-select.ts";
import {
    applyBlockSelection, blockMapDigest, buildBlockMap, buildBlockTable, parseBlockSelectionOutput,
    parseGoldBlocks, resolveGoldBlockAnchors, segmentTopicSources, verifyBlockSlice,
    type GoldBlockCheck, type SourceSegmentation,
} from "../pi-wiki-recall/block-select.ts";
import { candidateBlocks, renderCandidateRequest, renderGroupedSlices } from "../pi-wiki-recall/fine-block-refine.ts";

const ROOT = import.meta.dir;
const REFINE_PROMPT_PATH = join(ROOT, "../pi-wiki-recall/prompts/fine-block-refine.json");
const FIXTURES = {
    "topic.json": [1185, "e0c6cbdf2e8f63135597fcde87c39d264683d5210d34a7b89c68e7e7427e2ff8"],
    "queries.json": [888, "8faefc2b91cac0af0c3ff37bc7fc61286451b342e5cf59c6efb7e76669fa6829"],
    "source-manifest.json": [2956, "f265d4f0268db1e51aeea198fe2a2d441be3f862867edf85d08cfbf92361d38b"],
    "gold-blocks.json": [8291, "624e7aa73ab6051f6f47d7644ad74c394d74788b4315ec0e31517c41681fcebc"],
} as const;
const BLOCK_MAP_SHA256 = "dee27fffb0070052f4b683142a44beba9a1c51987ef780cf6fd4101aab9c4297";
export type QueryId = "q01" | "q02";
type TokenMode = "off" | "count";

function requireThat(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(`[gbrain-recall] ${message}`);
}

export type Prepared = {
    topic: TopicMapEntry;
    queries: Record<QueryId, string>;
    sources: TopicSource[];
    sourcesByPath: Map<string, TopicSource>;
    segmentations: SourceSegmentation[];
    gold: GoldBlockCheck[];
    finePrompt: PromptTemplate;
    blockPrompt: PromptTemplate;
    inputDigests: Record<string, string>;
    blockMapSha256: string;
};

/** Verify the frozen bytes and all anchors, including the other query, before either call. */
export function prepareFrozen(wikiRoot = WIKI_ROOT): Prepared {
    const values: Record<string, unknown> = {};
    const inputDigests: Record<string, string> = {};
    for (const [name, [bytes, hash]] of Object.entries(FIXTURES)) {
        const buffer = readFileSync(join(ROOT, "fixtures", name));
        requireThat(buffer.length === bytes && sha256Buffer(buffer) === hash, `fixture drift: ${name}`);
        values[name] = JSON.parse(buffer.toString("utf8"));
        inputDigests[name] = hash;
    }
    const topics = parseTopicMap(values["topic.json"]);
    const queries = parseQueries(values["queries.json"]);
    const manifest = parseSourceManifest(values["source-manifest.json"]);
    requireThat(topics.length === 1 && queries.queries.length === 2 &&
        queries.queries[0]?.id === "q01" && queries.queries[1]?.id === "q02", "unexpected frozen topics or queries");
    const topic = topics[0]!;
    requireThat(topic.primary_source_slugs.length === 13 && manifest.size === 13 &&
        JSON.stringify([...manifest.keys()]) === JSON.stringify(topic.primary_source_slugs), "source order or count mismatch");
    const sources = topic.primary_source_slugs.map((slug) => loadVerifiedSource(slug, manifest, wikiRoot));
    requireThat(sources.reduce((sum, source) => sum + source.bytes, 0) === 135013, "source byte total mismatch");
    const segmentations = segmentTopicSources(topic, sources);
    const mapDigest = blockMapDigest(buildBlockMap([{ topic, segmentations }]));
    requireThat(segmentations.reduce((sum, entry) => sum + entry.blocks.length, 0) === 628 &&
        mapDigest === BLOCK_MAP_SHA256, "block map mismatch");
    const parsedGold = parseGoldBlocks(values["gold-blocks.json"], queries, topics);
    requireThat(parsedGold.errors.length === 0 && parsedGold.blocks.length === 15, `invalid gold: ${parsedGold.errors.join("; ")}`);
    const resolvedGold = resolveGoldBlockAnchors(parsedGold.blocks, topics, manifest, wikiRoot);
    requireThat(resolvedGold.errors.length === 0 && resolvedGold.checks.length === 15 &&
        new Set(resolvedGold.checks.map((check) => check.block.blockId)).size === 15 &&
        resolvedGold.checks.filter((check) => check.gold.queryId === "q01").length === 5 &&
        resolvedGold.checks.filter((check) => check.gold.queryId === "q02").length === 10,
    `gold anchor mismatch: ${resolvedGold.errors.join("; ")}`);
    const loadPrompt = (path: string, name: string): PromptTemplate => {
        const text = readFileSync(path, "utf8");
        const prompt = JSON.parse(text) as PromptTemplate;
        requireThat(validatePromptTemplate(prompt).length === 0, `invalid prompt: ${name}`);
        inputDigests[name] = sha256Hex(text);
        return prompt;
    };
    return {
        topic, queries: { q01: queries.queries[0]!.query, q02: queries.queries[1]!.query },
        sources, sourcesByPath: new Map(sources.map((source) => [source.path, source])), segmentations,
        gold: resolvedGold.checks, finePrompt: loadPrompt(FINE_PROMPT_PATH, "fine-prompt"),
        blockPrompt: loadPrompt(REFINE_PROMPT_PATH, "block-prompt"), inputDigests, blockMapSha256: mapDigest,
    };
}

function topicView(topic: TopicMapEntry): TopicView {
    return { topicId: topic.topic_id, title: topic.title, scope: topic.user_question_or_scope };
}
export function fineRequest(prepared: Prepared, queryId: QueryId): RenderedRequest {
    return renderSliceRequest(prepared.finePrompt, topicView(prepared.topic),
        [{ id: queryId, text: prepared.queries[queryId] }], prepared.sources, "fine");
}

export function resolveFine(prepared: Prepared, queryId: QueryId, raw: string): { slices: ResolvedSlice[]; omitted: OmittedSource[] } {
    const parsed = parseSelectionOutput(raw);
    requireThat(parsed.ok, parsed.ok ? "" : `${parsed.code}: ${parsed.message}`);
    requireThat(parsed.value.topic_id === prepared.topic.topic_id, "fine topic mismatch");
    const coverage = checkOmissionCoverage(parsed.value.slices, parsed.value.omitted, prepared.sources.map((source) => source.path));
    requireThat(coverage.length === 0, `fine omission coverage: ${coverage.map((error) => error.message).join("; ")}`);
    const slices = parsed.value.slices.map((spec, index) => {
        const slice = resolveSlice(spec, index, prepared.sourcesByPath, new Set([queryId]), "fine");
        requireThat(!("code" in slice), "code" in slice ? slice.message : "invalid fine slice");
        const source = prepared.sourcesByPath.get(slice.source);
        requireThat(source !== undefined && verifySliceIntegrity(source, slice) === null, "fine slice integrity failure");
        return slice;
    });
    return { slices, omitted: parsed.value.omitted };
}

/** No question or gold input: union of complete fine-contained blocks and every source's preamble. */
export function buildCandidates(segmentations: readonly SourceSegmentation[], slices: readonly StoredSlice[]) {
    const contained = new Map(candidateBlocks(segmentations, slices).map((entry) => [entry.block.blockId, entry.parentSliceIndexes]));
    return segmentations.flatMap((segmentation) => {
        const firstH2 = scanHeadings(segmentation.source.lines).find((heading) => heading.level === 2)?.line ?? Infinity;
        return segmentation.blocks.map((block) => ({
            block, parentSliceIndexes: contained.get(block.blockId) ?? [], preamble: block.endLine < firstH2,
        })).filter((entry) => entry.preamble || entry.parentSliceIndexes.length > 0);
    });
}

export function candidateSummary(entries: ReturnType<typeof buildCandidates>, segmentations: readonly SourceSegmentation[]) {
    const ids = entries.map((entry) => entry.block.blockId);
    return {
        ids, count: ids.length, sha256: sha256Hex(jsonText(ids)),
        preambleCount: entries.filter((entry) => entry.preamble).length,
        fineContainedCount: entries.filter((entry) => entry.parentSliceIndexes.length > 0).length,
        perSource: segmentations.map((entry) => ({ source: entry.source.path,
            count: entries.filter((candidate) => candidate.block.source === entry.source.path).length })),
    };
}

export function resolveBlocks(prepared: Prepared, candidates: ReturnType<typeof buildCandidates>, raw: string) {
    const table = buildBlockTable(prepared.segmentations);
    const ids = new Set(candidates.map((entry) => entry.block.blockId));
    const parsed = parseBlockSelectionOutput(raw, prepared.topic.topic_id, ids);
    if (!parsed.ok && parsed.code === "empty_selection" && parsed.message.startsWith("none of the ")) {
        const trimmed = raw.trim();
        const fenced = /^ {0,3}(`{3,}|~{3,})[\t ]*(?:json)?[\t ]*\r?\n([\s\S]*?)\r?\n {0,3}(`{3,}|~{3,})[\t ]*$/i.exec(trimmed);
        const text = fenced !== null && fenced[1]![0] === fenced[3]![0] && fenced[3]!.length >= fenced[1]!.length ? fenced[2]! : trimmed;
        const blocks = (JSON.parse(text) as { blocks: string[] }).blocks;
        throw new Error(`[gbrain-recall] out-of-candidate IDs: ${JSON.stringify(blocks.map((value, index) => ({ index, value })))}`);
    }
    requireThat(parsed.ok, parsed.ok ? "" : `${parsed.code}: ${parsed.message}`);
    requireThat(parsed.value.invalid.length === 0, `out-of-candidate IDs: ${JSON.stringify(parsed.value.invalid)}`);
    const result = applyBlockSelection(parsed.value, table);
    requireThat(result.errors.length === 0 && result.slices.length === parsed.value.blocks.length, "block selection could not be applied");
    for (const slice of result.slices) {
        const source = prepared.sourcesByPath.get(slice.source);
        const segmentation = prepared.segmentations.find((entry) => entry.source.path === slice.source);
        requireThat(source !== undefined && verifySliceIntegrity(source, slice) === null &&
            verifyBlockSlice(segmentation, slice) === null && ids.has(slice.blockId!), "block integrity failure");
    }
    return { slices: result.slices, omitted: result.omitted };
}

function renderAdjacentSlices(slices: readonly StoredSlice[], sources: ReadonlyMap<string, TopicSource>) {
    const runs: StoredSlice[][] = [];
    let previous: string | undefined;
    for (const slice of slices) {
        const key = JSON.stringify([slice.source, slice.headingPath]);
        if (key !== previous) runs.push([]);
        runs[runs.length - 1]!.push(slice);
        previous = key;
    }
    const rendered = runs.map((run) => renderGroupedSlices(run, sources));
    return { full: rendered.map((run) => run.full.slice(0, -1)).join("\n\n") + (rendered.length ? "\n" : "") };
}

/** Freeze source-derived expectations before rendering and check the complete output. */
export function verifiedGrouped(slices: readonly StoredSlice[], sources: ReadonlyMap<string, TopicSource>,
    render = renderAdjacentSlices) {
    const entries: { key: string; groupHeader: string; id: string; header: string; body: string }[] = [];
    for (const slice of slices) {
        const source = sources.get(slice.source);
        requireThat(source !== undefined && verifySliceIntegrity(source, slice) === null &&
            typeof slice.blockId === "string" && Array.isArray(slice.headingPath), "grouped slice integrity failure");
        const heading = slice.headingPath.filter((part) => part.length > 0).join(" > ");
        entries.push({ key: JSON.stringify([slice.source, slice.headingPath]),
            groupHeader: `<!-- source: ${slice.source}${heading ? ` | heading: ${heading}` : ""} -->`,
            id: slice.blockId, header: `<!-- ${slice.blockId}#L${slice.startLine}-L${slice.endLine} -->`,
            body: extractLineRange(source.lines, slice.startLine, slice.endLine) });
    }
    const fullParts: string[] = [];
    const headers: string[] = [];
    entries.forEach((entry, index) => {
        if (index === 0 || entry.key !== entries[index - 1]!.key) {
            fullParts.push(entry.groupHeader);
            headers.push(entry.groupHeader);
        }
        fullParts.push(`${entry.header}\n${entry.body}`);
        headers.push(entry.header);
    });
    const expected = fullParts.length ? `${fullParts.join("\n\n")}\n` : "";
    const grouped = render(slices, sources);
    requireThat(grouped.full === expected, "grouped output order or body mismatch");
    return { full: grouped.full, body: entries.map((entry) => entry.body).join("\n\n"),
        headers: headers.join("\n\n"), blockOrder: entries.map((entry) => entry.id) };
}

function fineTexts(slices: readonly ResolvedSlice[], sources: ReadonlyMap<string, TopicSource>) {
    return { body: slices.map((slice) => extractLineRange(sources.get(slice.source)!.lines, slice.startLine, slice.endLine)).join("\n\n"),
        headers: slices.map(sliceCommentOf).join("\n\n"), full: renderSlicesMarkdown(slices, sources) };
}

type Stage = {
    status: "pending" | "received" | "resolved" | "error";
    error: string | null;
    httpStatus: number | null;
    responseSha256: string | null;
    responseModel: string | null;
    finishReason: string | null;
    usage: ModelUsage | null;
    rawModelOutput: string | null;
    slices: ResolvedSlice[];
    omitted: OmittedSource[];
};
type RunRecord = {
    schemaVersion: 1;
    runId: string;
    queryId: QueryId;
    topicId: string;
    status: "running" | "resolved" | "error";
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
    q01RunId: string | null;
    model: string;
    endpoint: string;
    temperature: number;
    maxOutputTokens: number;
    inputDigests: Record<string, string>;
    blockMapSha256: string;
    fine: Stage;
    block: Stage;
    candidates: ReturnType<typeof candidateSummary> | null;
    goldAccessibility: { ids: string[]; count: number; denominator: number } | null;
    groupedBlockOrder: string[] | null;
};

function emptyStage(): Stage {
    return { status: "pending", error: null, httpStatus: null, responseSha256: null, responseModel: null,
        finishReason: null, usage: null, rawModelOutput: null, slices: [], omitted: [] };
}

function recordsRoot(root: string): string { return join(root, "records"); }
function recordDir(root: string, runId: string): string {
    validateRunId(runId);
    const base = realpathSync(root);
    const dir = join(base, "records", runId);
    assertNoSymlinkComponents(base, dir, "run directory");
    return dir;
}
function createRunDir(root: string, runId: string): string {
    const dir = recordDir(root, runId);
    mkdirSync(recordsRoot(root), { recursive: true });
    assertNoSymlinkComponents(realpathSync(root), dirname(dir), "records directory");
    mkdirSync(dir);
    return dir;
}
function writeArtifact(dir: string, name: string, content: string): void {
    requireThat(/^[a-z0-9.-]+$/.test(name), "invalid artifact name");
    const path = join(dir, name);
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o644);
    try { writeFileSync(fd, content, "utf8"); } finally { closeSync(fd); }
}
function readArtifact(root: string, runId: string, name: string): string {
    requireThat(/^[a-z0-9.-]+$/.test(name), "invalid artifact name");
    const dir = recordDir(root, runId);
    const path = join(dir, name);
    assertNoSymlinkComponents(dir, path, "run artifact");
    requireThat(lstatSync(path).isFile(), `not a file: ${name}`);
    return readFileSync(path, "utf8");
}
function writeRecord(dir: string, record: RunRecord): void { writeArtifact(dir, "run.json", jsonText(record)); }

function observeResponse(body: Buffer): Pick<Stage, "responseModel" | "finishReason" | "usage" | "rawModelOutput"> {
    const empty = { responseModel: null, finishReason: null, usage: null, rawModelOutput: null };
    let value: any;
    try { value = JSON.parse(body.toString("utf8")); } catch { return empty; }
    if (value === null || typeof value !== "object" || Array.isArray(value)) return empty;
    const choice = Array.isArray(value.choices) ? value.choices[0] : null;
    const usage = value.usage;
    const number = (item: unknown): number | null => typeof item === "number" && Number.isFinite(item) && item >= 0 ? item : null;
    return {
        responseModel: typeof value.model === "string" ? value.model : null,
        finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
        rawModelOutput: typeof choice?.message?.content === "string" ? choice.message.content : null,
        usage: usage && typeof usage === "object" && !Array.isArray(usage) ? {
            promptTokens: number(usage.prompt_tokens), completionTokens: number(usage.completion_tokens), totalTokens: number(usage.total_tokens),
        } : null,
    };
}

function validateResponse(stage: Stage): string {
    requireThat(stage.httpStatus !== null && stage.httpStatus >= 200 && stage.httpStatus < 300, `HTTP ${stage.httpStatus ?? "unknown"}`);
    requireThat(stage.responseModel === DEFAULT_MODEL, "response model mismatch or missing");
    requireThat(stage.finishReason === "stop", "response did not finish normally");
    requireThat(stage.rawModelOutput !== null, "response content is missing");
    return stage.rawModelOutput;
}

async function receiveStage(dir: string, record: RunRecord, name: "fine" | "block", request: RenderedRequest, apiKey: string): Promise<string> {
    const stage = record[name];
    writeArtifact(dir, `${name}-request.json`, jsonText(request));
    const response = await fetch(CHAT_URL, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: DEFAULT_MODEL, messages: [
            { role: "system", content: request.system }, { role: "user", content: request.user },
        ], temperature: TEMPERATURE, max_tokens: MAX_OUTPUT_TOKENS, stream: false }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = Buffer.from(await response.arrayBuffer());
    const responseSha256 = sha256Buffer(body);
    // The raw bytes are durable before any model, finish, schema or selection validation.
    writeArtifact(dir, `${name}-response.raw.json`, jsonText({ httpStatus: response.status,
        bodyBase64: body.toString("base64"), bodySha256: responseSha256 }));
    stage.httpStatus = response.status;
    stage.responseSha256 = responseSha256;
    Object.assign(stage, observeResponse(body));
    stage.status = "received";
    writeRecord(dir, record);
    return validateResponse(stage);
}

function goldAccessibility(prepared: Prepared, queryId: QueryId, candidates: ReturnType<typeof buildCandidates>) {
    const goldIds = prepared.gold.filter((check) => check.gold.queryId === queryId).map((check) => check.block.blockId);
    const candidateIds = new Set(candidates.map((entry) => entry.block.blockId));
    const ids = goldIds.filter((id) => candidateIds.has(id));
    return { ids, count: ids.length, denominator: goldIds.length };
}

function matchingJson(left: unknown, right: unknown): boolean { return jsonText(left) === jsonText(right); }
function replayStage(root: string, record: RunRecord, name: "fine" | "block", request: RenderedRequest): string {
    requireThat(readArtifact(root, record.runId, `${name}-request.json`) === jsonText(request), `${name} request mismatch`);
    const raw = JSON.parse(readArtifact(root, record.runId, `${name}-response.raw.json`)) as {
        httpStatus: number; bodyBase64: string; bodySha256: string;
    };
    const body = Buffer.from(raw.bodyBase64, "base64");
    const observed = observeResponse(body);
    const stage = record[name];
    requireThat(sha256Buffer(body) === raw.bodySha256 && raw.bodySha256 === stage.responseSha256 &&
        raw.httpStatus === stage.httpStatus && matchingJson(observed, {
            responseModel: stage.responseModel, finishReason: stage.finishReason, rawModelOutput: stage.rawModelOutput, usage: stage.usage,
        }), `${name} response mismatch`);
    return validateResponse(stage);
}

/** Re-resolve both persisted replies, rather than trusting a status flag or gold score. */
export function verifyResolvedRun(prepared: Prepared, root: string, runId: string) {
    const record = JSON.parse(readArtifact(root, runId, "run.json")) as RunRecord;
    requireThat(record.schemaVersion === 1 && record.runId === runId &&
        (record.queryId === "q01" || record.queryId === "q02") && record.topicId === prepared.topic.topic_id &&
        record.status === "resolved" && record.fine.status === "resolved" && record.block.status === "resolved" &&
        record.model === DEFAULT_MODEL && record.endpoint === CHAT_URL && record.temperature === TEMPERATURE &&
        record.maxOutputTokens === MAX_OUTPUT_TOKENS && matchingJson(record.inputDigests, prepared.inputDigests) &&
        record.blockMapSha256 === prepared.blockMapSha256, "run identity or inputs mismatch");
    const fine = resolveFine(prepared, record.queryId, replayStage(root, record, "fine", fineRequest(prepared, record.queryId)));
    requireThat(matchingJson(fine.slices, record.fine.slices) && matchingJson(fine.omitted, record.fine.omitted), "fine record mismatch");
    const candidates = buildCandidates(prepared.segmentations, fine.slices);
    requireThat(matchingJson(candidateSummary(candidates, prepared.segmentations), record.candidates), "candidate record mismatch");
    const request = renderCandidateRequest(prepared.blockPrompt, topicView(prepared.topic), prepared.queries[record.queryId],
        candidates.map((entry) => entry.block));
    const block = resolveBlocks(prepared, candidates, replayStage(root, record, "block", request));
    requireThat(matchingJson(block.slices, record.block.slices) && matchingJson(block.omitted, record.block.omitted) &&
        matchingJson(goldAccessibility(prepared, record.queryId, candidates), record.goldAccessibility), "block record mismatch");
    const grouped = verifiedGrouped(block.slices, prepared.sourcesByPath);
    requireThat(matchingJson(grouped.blockOrder, record.groupedBlockOrder) &&
        readArtifact(root, runId, "fine.md") === fineTexts(fine.slices, prepared.sourcesByPath).full &&
        readArtifact(root, runId, "grouped.md") === grouped.full, "retrieval artifact mismatch");
    return { record, fine, candidates, block, grouped };
}

export function findQ01Run(prepared: Prepared, root: string): string | null {
    if (!existsSync(recordsRoot(root))) return null;
    assertNoSymlinkComponents(realpathSync(root), recordsRoot(root), "records directory");
    for (const entry of readdirSync(recordsRoot(root), { withFileTypes: true }).filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
        try {
            const verified = verifyResolvedRun(prepared, root, entry.name);
            if (verified.record.queryId === "q01") return entry.name;
        } catch { /* An incomplete or unrelated run is not a gate. */ }
    }
    return null;
}

export async function executeRun(prepared: Prepared, queryId: QueryId, options: {
    runId: string; dryRun: boolean; root?: string; apiKey?: string;
}): Promise<{ status: "dry-run" | "resolved" | "error"; runId: string | null; error?: string }> {
    validateRunId(options.runId);
    const root = options.root ?? ROOT;
    const request = fineRequest(prepared, queryId);
    if (options.dryRun) return { status: "dry-run", runId: null };
    const q01RunId = queryId === "q02" ? findQ01Run(prepared, root) : null;
    requireThat(queryId !== "q02" || q01RunId !== null, "q02 requires a protocol-valid resolved q01 run");
    requireThat(typeof options.apiKey === "string" && options.apiKey.length > 0, "STRATA_API_KEY is not set");
    await checkStrataHealth(options.apiKey, DEFAULT_MODEL);
    const dir = createRunDir(root, options.runId);
    const record: RunRecord = { schemaVersion: 1, runId: options.runId, queryId, topicId: prepared.topic.topic_id,
        status: "running", error: null, startedAt: new Date().toISOString(), finishedAt: null, q01RunId,
        model: DEFAULT_MODEL, endpoint: CHAT_URL, temperature: TEMPERATURE, maxOutputTokens: MAX_OUTPUT_TOKENS,
        inputDigests: prepared.inputDigests, blockMapSha256: prepared.blockMapSha256,
        fine: emptyStage(), block: emptyStage(), candidates: null, goldAccessibility: null, groupedBlockOrder: null };
    writeRecord(dir, record);
    let current: "fine" | "block" = "fine";
    try {
        const fine = resolveFine(prepared, queryId, await receiveStage(dir, record, "fine", request, options.apiKey));
        Object.assign(record.fine, { status: "resolved", slices: fine.slices, omitted: fine.omitted });
        writeArtifact(dir, "fine.md", fineTexts(fine.slices, prepared.sourcesByPath).full);
        const candidates = buildCandidates(prepared.segmentations, fine.slices);
        record.candidates = candidateSummary(candidates, prepared.segmentations);
        writeRecord(dir, record);
        current = "block";
        const blockRequest = renderCandidateRequest(prepared.blockPrompt, topicView(prepared.topic), prepared.queries[queryId],
            candidates.map((entry) => entry.block));
        const block = resolveBlocks(prepared, candidates, await receiveStage(dir, record, "block", blockRequest, options.apiKey));
        const grouped = verifiedGrouped(block.slices, prepared.sourcesByPath);
        writeArtifact(dir, "grouped.md", grouped.full);
        Object.assign(record.block, { status: "resolved", slices: block.slices, omitted: block.omitted });
        record.goldAccessibility = goldAccessibility(prepared, queryId, candidates);
        record.groupedBlockOrder = grouped.blockOrder;
        record.status = "resolved";
    } catch (error) {
        const message = error instanceof Error ? error.message : "selection failed";
        record[current].status = "error";
        record[current].error = message;
        record.status = "error";
        record.error = message;
    }
    record.finishedAt = new Date().toISOString();
    writeRecord(dir, record);
    return { status: record.status, runId: options.runId, ...(record.error ? { error: record.error } : {}) };
}

export async function measureTexts(texts: { body: string; headers: string; full: string }, mode: TokenMode,
    counter?: (text: string) => Promise<number>) {
    const measure = async (text: string) => {
        let tokens: number | null = null;
        let error: string | null = null;
        if (mode === "count") {
            try {
                requireThat(counter !== undefined, "token counter unavailable");
                tokens = await counter(text);
            } catch { error = "token count failed"; }
        }
        return { sha256: sha256Hex(text), bytes: Buffer.byteLength(text, "utf8"), tokens, error };
    };
    return { body: await measure(texts.body), headers: await measure(texts.headers), full: await measure(texts.full) };
}

export async function reportRun(prepared: Prepared, runId: string, options: {
    root?: string; tokenMode: TokenMode; apiKey?: string; counter?: (text: string) => Promise<number>;
}) {
    const root = options.root ?? ROOT;
    const record = JSON.parse(readArtifact(root, runId, "run.json")) as RunRecord;
    requireThat(record.schemaVersion === 1 && record.runId === runId &&
        (record.queryId === "q01" || record.queryId === "q02"), "invalid run identity");
    const base = {
        schemaVersion: 1, runId, queryId: record.queryId, status: record.status, error: record.error,
        generationUsage: { fine: record.fine.usage, block: record.block.usage },
        candidateSummary: record.candidates,
        tokenMeasurement: { mode: options.tokenMode, model: DEFAULT_MODEL, endpoint: COUNT_TOKENS_URL,
            note: "Adapter counts, not runner-exact counts. Off means null; body, headers and full are counted separately." },
        manualAssessment: "pending",
        evidenceStatus: "历史文献不等于当前部署状态；未检查 GitHub 或本机当前版本、配置和补丁。#4874 的 Open 与 2026-09-15 已关闭未合并为不同来源的历史记录，均须保留，不推断实时状态。",
    };
    if (record.status !== "resolved") {
        const report = { ...base, retrieval: null, gold: null, groupedBlockOrder: null };
        const dir = recordDir(root, runId);
        writeArtifact(dir, "report.json", jsonText(report));
        writeArtifact(dir, "report.md", `# ${record.queryId}（人工待审）\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`);
        return report;
    }
    const verified = verifyResolvedRun(prepared, root, runId);
    const counter = options.counter ?? (options.apiKey ? (text: string) => countTokens(options.apiKey!, DEFAULT_MODEL, text) : undefined);
    const fine = await measureTexts(fineTexts(verified.fine.slices, prepared.sourcesByPath), options.tokenMode, counter);
    const grouped = await measureTexts(verified.grouped, options.tokenMode, counter);
    const goldIds = prepared.gold.filter((check) => check.gold.queryId === record.queryId).map((check) => check.block.blockId);
    const candidateIds = new Set(verified.candidates.map((entry) => entry.block.blockId));
    const selectedIds = new Set(verified.block.slices.map((slice) => slice.blockId));
    const accessible = goldIds.filter((id) => candidateIds.has(id));
    const hits = goldIds.filter((id) => selectedIds.has(id));
    const report = {
        ...base,
        retrieval: { fine, grouped },
        gold: { denominator: goldIds.length, ids: goldIds,
            accessible: { ids: accessible, count: accessible.length, denominator: goldIds.length, fraction: accessible.length / goldIds.length },
            hits: { ids: hits, count: hits.length, denominator: goldIds.length, fraction: hits.length / goldIds.length },
            accessibleRecall: accessible.length === 0 ? null : hits.length / accessible.length },
        selectedBlockOrder: verified.block.slices.map((slice) => slice.blockId),
        groupedBlockOrder: verified.grouped.blockOrder,
        groupedBodyVerifiedAgainstSources: true,
        bodyEncoding: "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice.",
    };
    const dir = recordDir(root, runId);
    writeArtifact(dir, "report.json", jsonText(report));
    writeArtifact(dir, "report.md", `# ${record.queryId}（人工待审）\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`);
    return report;
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const values = new Map<string, string>();
    let dryRun = false;
    for (const arg of args) {
        if (arg === "--dry-run") {
            requireThat(!dryRun, "duplicate --dry-run");
            dryRun = true;
            continue;
        }
        const match = /^--(topic|run-id|report|tokens)=(.+)$/.exec(arg);
        requireThat(match !== null && !values.has(match[1]!), `unknown or duplicate argument: ${arg}`);
        values.set(match[1]!, match[2]!);
    }
    const reportId = values.get("report");
    const topic = values.get("topic");
    const tokenMode = values.get("tokens") ?? "off";
    requireThat(tokenMode === "off" || tokenMode === "count", "--tokens must be off or count");
    const prepared = prepareFrozen();
    if (reportId !== undefined) {
        requireThat(!dryRun && topic === undefined && !values.has("run-id"), "--report cannot be combined with run options");
        const report = await reportRun(prepared, reportId, { tokenMode, apiKey: process.env.STRATA_API_KEY });
        console.log(JSON.stringify(report, null, 2));
    } else {
        requireThat(topic === "q01" || topic === "q02", "--topic=q01 or --topic=q02 is required");
        requireThat(!values.has("tokens"), "--tokens is for --report");
        const result = await executeRun(prepared, topic, { runId: values.get("run-id") ?? defaultRunId(),
            dryRun, apiKey: process.env.STRATA_API_KEY });
        console.log(JSON.stringify(result, null, 2));
        if (result.status === "error") process.exitCode = 1;
    }
}
if (import.meta.main) main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
