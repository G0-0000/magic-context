#!/usr/bin/env bun
import { constants, existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha256Hex } from "../pi-wiki-recall/lib.ts";
import {
    CHAT_URL, COUNT_TOKENS_URL, DEFAULT_MODEL, EVIDENCE_TYPES, MAX_OUTPUT_TOKENS, REQUEST_TIMEOUT_MS,
    TEMPERATURE, WIKI_ROOT, assertNoSymlinkComponents, checkOmissionCoverage, checkStrataHealth, countTokens,
    defaultRunId, extractLineRange, extractRawByteRange, fillTemplate, indexedHeadings, jsonText, loadVerifiedSource,
    parseQueries, parseSourceManifest, parseTopicMap, renderQueries, renderSlicesMarkdown, resolveSlice, scanHeadings,
    sha256Buffer, sliceCommentOf, validatePromptTemplate, validateRunId, verifySliceIntegrity,
    type HeadingEntry, type ModelUsage, type OmittedSource, type PromptTemplate, type RenderedRequest, type ResolvedSlice,
    type SliceSpec, type StoredSlice, type TopicMapEntry, type TopicSource, type TopicView, type SourceManifest,
} from "../pi-wiki-recall/slice-select.ts";
import {
    applyBlockSelection, blockMapDigest, buildBlockMap, buildBlockTable, parseBlockSelectionOutput,
    parseGoldBlocks, resolveGoldBlockAnchors, segmentTopicSources, verifyBlockSlice,
    type GoldBlockCheck, type SourceSegmentation,
} from "../pi-wiki-recall/block-select.ts";
import { candidateBlocks, renderCandidateRequest, renderGroupedSlices } from "../pi-wiki-recall/fine-block-refine.ts";

const ROOT = import.meta.dir;
const FINE_PROMPT_PATH = join(ROOT, "prompts/stage-one-heading-ids.json");
const REFINE_PROMPT_PATH = join(ROOT, "../pi-wiki-recall/prompts/fine-block-refine.json");
const FIXTURE_NAMES = ["topic.json", "queries.json", "source-manifest.json", "gold-blocks.json"] as const;
const CORPORA = {
    opencode: {
        queryIds: ["q01", "q02"], documents: 37, inventoryDocuments: 37, bytes: 196600, blocks: 1524, gold: [10, 9],
        blockMapSha256: "e275239ba1064ab4af264d7495d9178635359802bef297109e8b871a45aaf3be",
        hashes: ["157b4598e9c867389549196183b9cbc44db1718e3fbf10d70b009f8b4b56cba2", "17f061f74324ac67157dcdf6c16a03b452ef8bc9b5a6148424ca6282caa9df05", "f1c6104cfa4e4908848fc81e2821f4a5f065c706fbe5b29e3a9813c911b959a8", "d4422490dbd2f84418c2cc1e54ef7332f26bf556db3368a700ddc3ef2c2d42aa"],
    },
    kimi: {
        queryIds: ["q01", "q02"], documents: 30, inventoryDocuments: 30, bytes: 88620, blocks: 483, gold: [9, 6],
        blockMapSha256: "ee838dcc811e1ae79fdecf88988515eabd237c4a38c6cb785f2f52f841d0eeb6", hashes: null,
    },
    models: {
        queryIds: ["models-q01", "models-q02"], documents: 3, inventoryDocuments: 24, bytes: null, blocks: null,
        gold: [3, 3], blockMapSha256: null, hashes: null,
    },
    "magic-context": {
        queryIds: ["mc01", "mc02"], documents: 9, inventoryDocuments: 32, bytes: null, blocks: null,
        gold: [2, 2], blockMapSha256: null, hashes: null,
    },
    "9router": {
        queryIds: ["q01", "q02"], documents: 9, inventoryDocuments: 9, bytes: null, blocks: null,
        gold: [12, 8], blockMapSha256: null, hashes: null,
    },
    "pi-subagents": {
        queryIds: ["ps01", "ps02"], documents: 4, inventoryDocuments: 4, bytes: null, blocks: null,
        gold: [5, 4], blockMapSha256: null, hashes: null,
    },
    "llama.cpp": {
        queryIds: ["ll01", "ll02"], documents: 8, inventoryDocuments: 8, bytes: null, blocks: null,
        gold: [3, 4], blockMapSha256: null, hashes: null,
    },
    strata: {
        queryIds: ["st01", "st02"], documents: 9, inventoryDocuments: 9, bytes: null, blocks: null,
        gold: [12, 11], blockMapSha256: null, hashes: null,
    },
    vllm: {
        queryIds: ["vl01", "vl02"], documents: 8, inventoryDocuments: 8, bytes: null, blocks: null,
        gold: [16, 19], blockMapSha256: null, hashes: null,
    },
    crw: {
        queryIds: ["crw01", "crw02"], documents: 3, inventoryDocuments: 3, bytes: 49406, blocks: null,
        gold: [6, 2], blockMapSha256: null, hashes: null,
    },
} as const;
export type Corpus = keyof typeof CORPORA;
export type QueryId = (typeof CORPORA)[Corpus]["queryIds"][number];
type TokenMode = "off" | "count";

function requireThat(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(`[wiki-recall] ${message}`);
}

export type Prepared = {
    topic: TopicMapEntry;
    queryIds: readonly [QueryId, QueryId];
    queries: Record<string, string>;
    sources: TopicSource[];
    inventoryOnly: string[];
    sourcesByPath: Map<string, TopicSource>;
    segmentations: SourceSegmentation[];
    gold: GoldBlockCheck[];
    finePrompt: PromptTemplate;
    blockPrompt: PromptTemplate;
    inputDigests: Record<string, string>;
    blockMapSha256: string;
};

export function loadTopicSources(topic: TopicMapEntry, manifest: SourceManifest, wikiRoot: string) {
    const slugs = topic.primary_source_slugs;
    requireThat(new Set(slugs).size === slugs.length, "duplicate topic source");
    const sources = slugs.map((slug) => loadVerifiedSource(slug, manifest, wikiRoot));
    const selected = new Set(slugs);
    return { sources, inventoryOnly: [...manifest.keys()].filter((slug) => !selected.has(slug)) };
}

/** Hash the fixtures and verify sources and both queries' anchors before either call. */
export function prepareFrozen(corpus: Corpus, wikiRoot = WIKI_ROOT): Prepared {
    const config = CORPORA[corpus];
    requireThat(config !== undefined, "unknown corpus");
    const values: Record<string, unknown> = {};
    const inputDigests: Record<string, string> = {};
    for (const [index, name] of FIXTURE_NAMES.entries()) {
        const buffer = readFileSync(join(ROOT, "fixtures", corpus, name));
        const hash = sha256Buffer(buffer);
        if (config.hashes !== null) requireThat(hash === config.hashes[index], `fixture drift: ${name}`);
        values[name] = JSON.parse(buffer.toString("utf8"));
        inputDigests[name] = hash;
    }
    const topics = parseTopicMap(values["topic.json"]);
    const queries = parseQueries(values["queries.json"]);
    const manifest = parseSourceManifest(values["source-manifest.json"]);
    const manifestFile = values["source-manifest.json"] as { documents: unknown[]; total_documents: unknown; total_bytes: unknown };
    requireThat(manifest.size === config.inventoryDocuments && manifestFile.documents.length === manifest.size &&
        manifestFile.total_documents === manifest.size && [...manifest.values()].every((entry) =>
            entry.slug.length > 0 && Number.isSafeInteger(entry.bytes) && entry.bytes >= 0 && /^[a-f0-9]{64}$/.test(entry.sha256)) &&
        manifestFile.total_bytes === [...manifest.values()].reduce((sum, entry) => sum + entry.bytes, 0), "invalid source manifest");
    requireThat(topics.length === 1 && queries.queries.length === config.queryIds.length &&
        queries.queries.every((query, index) => query.id === config.queryIds[index] && query.query.trim().length > 0),
    "unexpected frozen topics or queries");
    const topic = topics[0]!;
    requireThat(topic.primary_source_slugs.length === config.documents, "topic source count mismatch");
    const selected = new Set(topic.primary_source_slugs);
    requireThat(queries.queries.every((query) => new Set(query.gold).size === query.gold.length &&
        query.gold.every((slug) => selected.has(slug) && manifest.has(slug))), "query gold sources mismatch");
    const { sources, inventoryOnly } = loadTopicSources(topic, manifest, wikiRoot);
    if (config.bytes !== null) requireThat(sources.reduce((sum, source) => sum + source.bytes, 0) === config.bytes, "source byte total mismatch");
    const segmentations = segmentTopicSources(topic, sources);
    const mapDigest = blockMapDigest(buildBlockMap([{ topic, segmentations }]));
    requireThat((config.blocks === null || segmentations.reduce((sum, entry) => sum + entry.blocks.length, 0) === config.blocks) &&
        (config.blockMapSha256 === null || mapDigest === config.blockMapSha256), "block map mismatch");
    const parsedGold = parseGoldBlocks(values["gold-blocks.json"], queries, topics);
    const goldCount = config.gold.reduce<number>((sum, count) => sum + count, 0);
    requireThat(parsedGold.errors.length === 0 && parsedGold.blocks.length === goldCount, `invalid gold: ${parsedGold.errors.join("; ")}`);
    const resolvedGold = resolveGoldBlockAnchors(parsedGold.blocks, topics, manifest, wikiRoot);
    requireThat(resolvedGold.errors.length === 0 && resolvedGold.checks.length === goldCount &&
        new Set(resolvedGold.checks.map((check) => `${check.gold.queryId}\0${check.block.blockId}`)).size === resolvedGold.checks.length &&
        queries.queries.every((query, index) => {
            const checks = resolvedGold.checks.filter((check) => check.gold.queryId === query.id);
            return checks.length === config.gold[index] && query.gold.every((slug) => checks.some((check) => check.gold.source === slug));
        }), `gold anchor mismatch: ${resolvedGold.errors.join("; ")}`);
    const loadPrompt = (path: string, name: string): PromptTemplate => {
        const text = readFileSync(path, "utf8");
        const prompt = JSON.parse(text) as PromptTemplate;
        requireThat(validatePromptTemplate(prompt).length === 0, `invalid prompt: ${name}`);
        inputDigests[name] = sha256Hex(text);
        return prompt;
    };
    return {
        topic, queryIds: config.queryIds, queries: Object.fromEntries(queries.queries.map((query) => [query.id, query.query])),
        sources, inventoryOnly, sourcesByPath: new Map(sources.map((source) => [source.path, source])), segmentations,
        gold: resolvedGold.checks, finePrompt: loadPrompt(FINE_PROMPT_PATH, "fine-prompt"),
        blockPrompt: loadPrompt(REFINE_PROMPT_PATH, "block-prompt"), inputDigests, blockMapSha256: mapDigest,
    };
}

function topicView(topic: TopicMapEntry): TopicView {
    return { topicId: topic.topic_id, title: topic.title, scope: topic.user_question_or_scope };
}
function isQueryId(prepared: Prepared, queryId: unknown): queryId is QueryId {
    return typeof queryId === "string" && prepared.queryIds.some((id) => id === queryId);
}
type PassageSelector = {
    id: number;
    source: TopicSource;
    heading: HeadingEntry | null;
    startLine: number;
    endLine: number;
};

/** The same source-order inventory drives both the displayed IDs and their resolution. */
function passageSelectors(sources: readonly TopicSource[]): PassageSelector[] {
    const selectors: PassageSelector[] = [];
    const add = (source: TopicSource, heading: HeadingEntry | null, startLine: number, endLine: number) => {
        const id = selectors.length + 1;
        requireThat(Number.isSafeInteger(id), "too many passage IDs");
        selectors.push({ id, source, heading, startLine, endLine });
    };
    for (const source of sources) {
        const headings = scanHeadings(source.lines);
        const indexed = indexedHeadings(headings);
        if (indexed.length === 0) {
            add(source, null, 1, source.lines.length);
            continue;
        }
        for (const heading of indexed) {
            // Empty indexed headings still delimit ranges and disallow whole-document selection.
            if (heading.text.length === 0 || /^\s{0,3}#{1,6}[\t ]+#+[\t ]*$/.test(source.lines[heading.line - 1]!)) continue;
            const next = headings.find((other) => other.line > heading.line && other.level <= heading.level);
            add(source, heading, heading.line, next ? next.line - 1 : source.lines.length);
        }
    }
    return selectors;
}

export function fineRequest(prepared: Prepared, queryId: QueryId): RenderedRequest {
    return renderFineRequest(prepared, queryId, passageSelectors(prepared.sources));
}

function renderFineRequest(prepared: Prepared, queryId: QueryId, selectors: readonly PassageSelector[]): RenderedRequest {
    requireThat(isQueryId(prepared, queryId), "unknown query for corpus");
    const materials = [prepared.topic.topic_id, prepared.topic.title, prepared.topic.user_question_or_scope,
        prepared.queries[queryId]!, ...prepared.sources.flatMap((source) => [source.path, source.text])];
    let boundary = "wiki-recall-document";
    while (materials.some((value) => value.includes(`<${boundary}>`) || value.includes(`</${boundary}>`))) boundary += "-";
    const sources = prepared.sources.map((source) => {
        const legend = selectors.filter((selector) => selector.source === source).map((selector) => selector.heading
            ? `${selector.id}: H${selector.heading.level} L${selector.startLine}-L${selector.endLine} ${JSON.stringify(selector.heading.text)}`
            : `${selector.id}: whole document L${selector.startLine}-L${selector.endLine}`);
        return [`Source: ${JSON.stringify(source.path)}`, ...legend, `<${boundary}>`, source.text, `</${boundary}>`].join("\n");
    }).join("\n\n");
    return { system: prepared.finePrompt.system, user: fillTemplate(prepared.finePrompt.userTemplate, {
        topic_id: prepared.topic.topic_id, title: prepared.topic.title, scope: prepared.topic.user_question_or_scope,
        queries: renderQueries([{ id: queryId, text: prepared.queries[queryId]! }]), sources,
    }) };
}

export function resolveFine(prepared: Prepared, queryId: QueryId, raw: string): { slices: ResolvedSlice[]; omitted: OmittedSource[] } {
    return resolveFineSelection(prepared, queryId, raw, passageSelectors(prepared.sources));
}

function resolveFineSelection(prepared: Prepared, queryId: QueryId, raw: string,
    selectors: readonly PassageSelector[]): { slices: ResolvedSlice[]; omitted: OmittedSource[] } {
    requireThat(isQueryId(prepared, queryId), "unknown query for corpus");
    const trimmed = raw.replace(/^(?:[\t ]*\r?\n)+/, "").replace(/(?:\r?\n[\t ]*)+$/, "");
    const fenced = /^ {0,3}(`{3,}|~{3,})[\t ]*(?:json)?[\t ]*\r?\n([\s\S]*?)\r?\n {0,3}(`{3,}|~{3,})[\t ]*$/i.exec(trimmed);
    const text = fenced !== null && fenced[1]![0] === fenced[3]![0] && fenced[3]!.length >= fenced[1]!.length ? fenced[2]! : trimmed;
    try { JSON.parse(text); } catch { throw new Error("[wiki-recall] not_json: fine output must be bare JSON or one complete matching fenced block"); }
    const member = /^\s*\{\s*("(?:[^"\\]|\\.)*")\s*:\s*\[\s*([1-9][0-9]*(?:\s*,\s*[1-9][0-9]*)*)\s*\]\s*\}\s*$/.exec(text);
    requireThat(member !== null && JSON.parse(member[1]!) === "ids", "fine output must contain only ids as positive integer literals");
    const ids = member[2]!.split(",").map((id) => Number(id.trim()));
    requireThat(ids.every((id) => Number.isSafeInteger(id)), "fine ids must be safe integers");
    requireThat(new Set(ids).size === ids.length, "duplicate fine ID");
    const inventory = new Map(selectors.map((selector) => [selector.id, selector]));
    requireThat(ids.every((id) => inventory.has(id)), "unknown fine ID");
    const selected = ids.map((id) => inventory.get(id)!);
    const selectedSources = new Set(selected.map((selector) => selector.source.path));
    const omitted = prepared.sources.filter((source) => !selectedSources.has(source.path))
        .map((source) => ({ source: source.path, reason: "No passage ID selected for this source." }));
    const coverage = checkOmissionCoverage(selected.map((selector) => ({ source: selector.source.path })), omitted,
        prepared.sources.map((source) => source.path));
    requireThat(coverage.length === 0, `fine omission coverage: ${coverage.map((error) => error.message).join("; ")}`);
    const slices = selected.map((selector, index): ResolvedSlice => {
        const source = prepared.sourcesByPath.get(selector.source.path);
        requireThat(source !== undefined && source === selector.source, "fine source mismatch");
        const spec: SliceSpec = { source: source.path, start_heading: selector.heading?.text ?? null,
            end_heading: null, whole_document: selector.heading === null,
            purpose: "Program-selected passage; evidence_type is a schema placeholder.", evidence_type: "hypothesis", query_hints: [queryId] };
        requireThat((EVIDENCE_TYPES as readonly string[]).includes(spec.evidence_type) && spec.purpose.trim().length > 0 &&
            spec.query_hints.every((hint) => hint === queryId), "invalid fine slice metadata");
        let slice: ResolvedSlice;
        const heading = selector.heading;
        if (heading === null) {
            const resolved = resolveSlice(spec, index, prepared.sourcesByPath, new Set([queryId]), "fine");
            requireThat(!("code" in resolved), "code" in resolved ? resolved.message : "invalid fine slice");
            slice = resolved;
        } else {
            const { startLine, endLine } = selector;
            const sliceText = extractLineRange(source.lines, startLine, endLine);
            const textBytes = Buffer.from(sliceText, "utf8");
            const rawBytes = extractRawByteRange(source, startLine, endLine);
            slice = { index, ...spec, startLine, endLine, heading: heading.text, headingLevel: heading.level,
                sliceSha256: sha256Hex(sliceText), sliceBytes: textBytes.length,
                sliceRawSha256: sha256Buffer(rawBytes), sliceRawBytes: rawBytes.length,
                sliceRawStartByte: source.lineSpans[startLine - 1]!.start, sliceRawEndByte: source.lineSpans[endLine - 1]!.end,
                sliceRawMatchesText: rawBytes.equals(textBytes), sourceFileSha256: source.sha256,
                productionBounds: null, reconciled: false, reconciliationNotes: [] };
        }
        requireThat(verifySliceIntegrity(source, slice) === null, "fine slice integrity failure");
        return slice;
    });
    return { slices, omitted };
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
        throw new Error(`[wiki-recall] out-of-candidate IDs: ${JSON.stringify(blocks.map((value, index) => ({ index, value })))}`);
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
    inventoryOnly: string[];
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
        isQueryId(prepared, record.queryId) && record.topicId === prepared.topic.topic_id &&
        record.status === "resolved" && record.fine.status === "resolved" && record.block.status === "resolved" &&
        record.model === DEFAULT_MODEL && record.endpoint === CHAT_URL && record.temperature === TEMPERATURE &&
        record.maxOutputTokens === MAX_OUTPUT_TOKENS && matchingJson(record.inputDigests, prepared.inputDigests) &&
        record.blockMapSha256 === prepared.blockMapSha256 && matchingJson(record.inventoryOnly, prepared.inventoryOnly), "run identity or inputs mismatch");
    const selectors = passageSelectors(prepared.sources);
    const fine = resolveFineSelection(prepared, record.queryId,
        replayStage(root, record, "fine", renderFineRequest(prepared, record.queryId, selectors)), selectors);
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
            if (verified.record.queryId === prepared.queryIds[0]) return entry.name;
        } catch { /* An incomplete or unrelated run is not a gate. */ }
    }
    return null;
}

export async function executeRun(prepared: Prepared, queryId: QueryId, options: {
    runId: string; dryRun: boolean; root?: string; apiKey?: string;
}): Promise<{ status: "dry-run" | "resolved" | "error"; runId: string | null; inputDigests?: Record<string, string>; error?: string }> {
    validateRunId(options.runId);
    const root = options.root ?? ROOT;
    const selectors = passageSelectors(prepared.sources);
    const request = renderFineRequest(prepared, queryId, selectors);
    if (options.dryRun) return { status: "dry-run", runId: null, inputDigests: prepared.inputDigests };
    const firstQueryId = prepared.queryIds[0];
    const q01RunId = queryId === firstQueryId ? null : findQ01Run(prepared, root);
    requireThat(queryId === firstQueryId || q01RunId !== null, `${queryId} requires a protocol-valid resolved ${firstQueryId} run`);
    requireThat(typeof options.apiKey === "string" && options.apiKey.length > 0, "STRATA_API_KEY is not set");
    await checkStrataHealth(options.apiKey, DEFAULT_MODEL);
    const dir = createRunDir(root, options.runId);
    const record: RunRecord = { schemaVersion: 1, runId: options.runId, queryId, topicId: prepared.topic.topic_id,
        status: "running", error: null, startedAt: new Date().toISOString(), finishedAt: null, q01RunId,
        model: DEFAULT_MODEL, endpoint: CHAT_URL, temperature: TEMPERATURE, maxOutputTokens: MAX_OUTPUT_TOKENS,
        inputDigests: prepared.inputDigests, blockMapSha256: prepared.blockMapSha256, inventoryOnly: prepared.inventoryOnly,
        fine: emptyStage(), block: emptyStage(), candidates: null, goldAccessibility: null, groupedBlockOrder: null };
    writeRecord(dir, record);
    let current: "fine" | "block" = "fine";
    try {
        const fine = resolveFineSelection(prepared, queryId, await receiveStage(dir, record, "fine", request, options.apiKey), selectors);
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
    requireThat(record.schemaVersion === 1 && record.runId === runId && isQueryId(prepared, record.queryId) &&
        record.topicId === prepared.topic.topic_id && matchingJson(record.inputDigests, prepared.inputDigests), "invalid run identity or inputs");
    const base = {
        schemaVersion: 1, runId, queryId: record.queryId, status: record.status, error: record.error,
        generationUsage: { fine: record.fine.usage, block: record.block.usage },
        candidateSummary: record.candidates, inventoryOnly: record.inventoryOnly,
        tokenMeasurement: { mode: options.tokenMode, model: DEFAULT_MODEL, endpoint: COUNT_TOKENS_URL,
            note: "Adapter counts, not runner-exact counts. Off means null; body, headers and full are counted separately." },
        manualAssessment: "pending",
        evidenceStatus: "文档快照不等于当前运行状态；未核验上游或当前版本。", 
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
        const match = /^--(corpus|topic|run-id|report|tokens)=(.+)$/.exec(arg);
        requireThat(match !== null && !values.has(match[1]!), `unknown or duplicate argument: ${arg}`);
        values.set(match[1]!, match[2]!);
    }
    const reportId = values.get("report");
    const topic = values.get("topic");
    const tokenMode = values.get("tokens") ?? "off";
    requireThat(tokenMode === "off" || tokenMode === "count", "--tokens must be off or count");
    const corpus = values.get("corpus");
    requireThat(corpus !== undefined && Object.prototype.hasOwnProperty.call(CORPORA, corpus),
        `--corpus must be one of: ${Object.keys(CORPORA).join(", ")}`);
    const prepared = prepareFrozen(corpus as Corpus);
    if (reportId !== undefined) {
        requireThat(!dryRun && topic === undefined && !values.has("run-id"), "--report cannot be combined with run options");
        const report = await reportRun(prepared, reportId, { tokenMode, apiKey: process.env.STRATA_API_KEY });
        console.log(JSON.stringify(report, null, 2));
    } else {
        requireThat(isQueryId(prepared, topic), `--topic must be one of: ${prepared.queryIds.join(", ")}`);
        requireThat(!values.has("tokens"), "--tokens is for --report");
        const result = await executeRun(prepared, topic, { runId: values.get("run-id") ?? defaultRunId(),
            dryRun, apiKey: process.env.STRATA_API_KEY });
        console.log(JSON.stringify(result, null, 2));
        if (result.status === "error") process.exitCode = 1;
    }
}
if (import.meta.main) main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
