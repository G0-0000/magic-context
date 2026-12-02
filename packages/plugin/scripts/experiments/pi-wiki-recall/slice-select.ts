#!/usr/bin/env bun
/**
 * Stage 3: source-slicing arm of the Pi wiki comparison experiment.
 *
 * One local-model call per selected topic. The model returns exact heading
 * anchors (never line numbers) at the granularity chosen by
 * `--granularity=h2|fine`. The default `h2` (also what every older run without
 * a granularity field recorded) accepts a unique H2 and reconciles the range
 * against the production section reader (`findSectionBounds` from
 * `src/features/magic-context/wiki-section.ts`). `fine` accepts a unique
 * H2/H3/H4 and uses the generic section bounds — through the line before the
 * next heading of the same or higher level (lower numeric level), or EOF —
 * without expanding an H3/H4 selection to its parent H2. Either way the source
 * lines are extracted verbatim and each slice records two distinct digests:
 * the raw source byte digest and the LF-normalized slice-text digest.
 *
 * The prompt always carries the full text of every supplied source. There is
 * no outline mode and no retry: a failed model reply, unknown or ambiguous
 * anchor, or invalid slice is recorded and the topic is marked `error`
 * (resolved slices are still recorded; `slices.md` is written only for a
 * resolved topic).
 *
 * Read-only inputs: /home/g0/wiki-sources (real path verified inside the
 * corpus root), topic-map.json, source-manifest.json, queries.json,
 * gold-passages.json and the prompt of the selected granularity
 * (prompts/slice-select.json or prompts/slice-select-fine.json). No gold
 * passage data enters either prompt. Every source is checked against
 * `source-manifest.json` by raw byte length and SHA-256, and decoded as strict
 * UTF-8, before any model call; drift is fatal. Generated writes are confined
 * to a freshly and atomically created records/pi-slice-compare/<runId>/
 * directory: symlinked path components and symlinked artifact files are
 * rejected, and every run-artifact read/write is bounded by that run
 * directory. `STRATA_API_KEY` is read from the environment only.
 */
import { createHash } from "node:crypto";
import {
    closeSync,
    constants,
    existsSync,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    realpathSync,
    readdirSync,
    statSync,
    writeFileSync,
    type Dirent,
} from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { findSectionBounds, resolveCorpusPath } from "../../../src/features/magic-context/wiki-section.ts";
import { normalizeSlug, sha256Hex, type QueriesFile, type QueryFixture } from "./lib.ts";
import { experimentPath, pathArgument } from "./paths.ts";

export const WIKI_ROOT = "/home/g0/wiki-sources";
export const HERE = import.meta.dir;
export const PROMPT_PATH = join(HERE, "prompts", "slice-select.json");
export const FINE_PROMPT_PATH = join(HERE, "prompts", "slice-select-fine.json");
export const BLOCK_PROMPT_PATH = join(HERE, "prompts", "block-select.json");
export const TOPIC_MAP_PATH = join(HERE, "records", "pi-recompile", "topic-map.json");
export const SOURCE_MANIFEST_PATH = join(HERE, "records", "pi-recompile", "source-manifest.json");
export const RECOMPILE_ROOT = join(HERE, "records", "pi-recompile");
export const QUERIES_PATH = join(HERE, "fixtures", "queries.json");
export const GOLD_PASSAGES_PATH = join(HERE, "fixtures", "gold-passages.json");
export const GOLD_BLOCKS_PATH = join(HERE, "fixtures", "gold-blocks.json");
export const SLICE_RECORDS_ROOT = "records/pi-slice-compare";
export const BASE_URL = "http://127.0.0.1:8080";
export const CHAT_URL = `${BASE_URL}/v1/chat/completions`;
export const COUNT_TOKENS_URL = `${BASE_URL}/v1/messages/count_tokens`;
export const DEFAULT_MODEL = "qwen3.8-flash-next-nvfp4";
export const MAX_OUTPUT_TOKENS = 4096;
export const TEMPERATURE = 0;
export const REQUEST_TIMEOUT_MS = 180_000;
export const FRONTMATTER_MAX_LINES = 40;
export const EVIDENCE_TYPES = [
    "source-code",
    "runtime-observation",
    "proposal",
    "hypothesis",
    "version-limited",
] as const;

/** Heading levels a fine-granularity anchor may start at. */
export const INDEXED_HEADING_LEVELS = [2, 3, 4] as const;

/**
 * `h2` selects whole H2 sections (the default and every older run); `fine`
 * selects a unique H2, H3 or H4 section.
 */
export type SliceGranularity = "h2" | "fine";

/**
 * `blocks` is the deterministic block arm (block-select.ts): it assigns block
 * IDs `S<source>B<block>` and never uses the heading-anchor protocol.
 */
export type RunGranularity = SliceGranularity | "blocks";

/** The prompt file for a granularity; `h2` is the default. */
export function promptPathFor(granularity: RunGranularity = "h2"): string {
    if (granularity === "blocks") return BLOCK_PROMPT_PATH;
    return granularity === "fine" ? FINE_PROMPT_PATH : PROMPT_PATH;
}

/** The experiment-relative prompt path recorded in run.json. */
export function promptRelativePathFor(granularity: RunGranularity = "h2"): string {
    if (granularity === "blocks") return "prompts/block-select.json";
    return granularity === "fine" ? "prompts/slice-select-fine.json" : "prompts/slice-select.json";
}

/** `--granularity` accepts exactly `h2` or `fine`; nothing else is repaired. */
export function parseGranularity(raw: string): SliceGranularity {
    if (raw === "h2" || raw === "fine") return raw;
    throw new Error(`--granularity must be h2 or fine, got ${JSON.stringify(raw)}`);
}

export function isIndexedHeadingLevel(level: number): boolean {
    return (INDEXED_HEADING_LEVELS as readonly number[]).includes(level);
}

/** SHA-256 over raw bytes, never over decoded or normalized text. */
export function sha256Buffer(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex");
}

// ---------------------------------------------------------------------------
// Heading scanning (the same rules as wiki-section.ts, kept local because the
// production internals are not exported; reconciliation uses findSectionBounds)
// ---------------------------------------------------------------------------

export interface HeadingEntry {
    /** 1-based line. */
    line: number;
    level: number;
    text: string;
}

export function frontmatterContentStart(lines: readonly string[]): number {
    const first = lines[0]?.replace(/^\uFEFF/, "");
    if (first !== "---") return 0;
    const end = Math.min(lines.length, FRONTMATTER_MAX_LINES);
    for (let index = 1; index < end; index++) {
        if (lines[index]?.trim() === "---") return index + 1;
    }
    return 0;
}

export function headingAt(line: string): { level: number; text: string } | null {
    const match = /^\s{0,3}(#{1,6})[\t ]+(.*)$/.exec(line);
    if (!match) return null;
    return {
        level: match[1]!.length,
        text: (match[2] ?? "").replace(/[\t ]+#+[\t ]*$/, "").trim(),
    };
}

/** ATX headings outside YAML frontmatter and fenced code blocks. */
export function scanHeadings(lines: readonly string[]): HeadingEntry[] {
    const headings: HeadingEntry[] = [];
    let fence: { char: "`" | "~"; length: number } | null = null;
    for (let index = frontmatterContentStart(lines); index < lines.length; index++) {
        const line = lines[index]!;
        if (fence) {
            const closing = /^\s{0,3}(`{3,}|~{3,})[\t ]*$/.exec(line)?.[1];
            if (closing && closing[0] === fence.char && closing.length >= fence.length) {
                fence = null;
            }
            continue;
        }
        const opening = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (opening) {
            fence = { char: opening[0] as "`" | "~", length: opening.length };
            continue;
        }
        const heading = headingAt(line);
        if (heading) headings.push({ line: index + 1, ...heading });
    }
    return headings;
}

export function h2Headings(headings: readonly HeadingEntry[]): HeadingEntry[] {
    return headings.filter((heading) => heading.level === 2);
}

/** Headings a fine-granularity anchor may name: H2, H3 and H4, in file order. */
export function indexedHeadings(headings: readonly HeadingEntry[]): HeadingEntry[] {
    return headings.filter((heading) => isIndexedHeadingLevel(heading.level));
}

export type HeadingMatch =
    | { ok: true; heading: HeadingEntry }
    | { ok: false; code: "heading_not_found" | "ambiguous_heading"; message: string };

/** Exact, case-sensitive, unique heading text match. No fuzzy repair. */
export function matchHeading(headings: readonly HeadingEntry[], text: string): HeadingMatch {
    const matches = headings.filter((heading) => heading.text === text);
    if (matches.length === 0) {
        return { ok: false, code: "heading_not_found", message: `heading not found verbatim: ${JSON.stringify(text)}` };
    }
    if (matches.length > 1) {
        const lines = matches.map((heading) => heading.line).join(", ");
        return {
            ok: false,
            code: "ambiguous_heading",
            message: `heading appears ${matches.length} times (lines ${lines}): ${JSON.stringify(text)}`,
        };
    }
    return { ok: true, heading: matches[0]! };
}

// ---------------------------------------------------------------------------
// Anchors -> line ranges, reconciled with the production section reader
// ---------------------------------------------------------------------------

export interface SliceAnchorSpec {
    start_heading: string | null;
    end_heading: string | null;
    whole_document: boolean;
}

export interface ProductionBounds {
    headingLine: number | null;
    headingLevel: number | null;
    startLine: number;
    endLine: number;
}

export interface RangeResolution {
    startLine: number;
    endLine: number;
    heading: string | null;
    headingLevel: number | null;
    /** The production reader's bounds; null in fine granularity, which it does not reconcile. */
    productionBounds: ProductionBounds | null;
    reconciled: boolean;
    reconciliationNotes: string[];
}

export interface RangeError {
    ok: false;
    code: string;
    message: string;
}

export type AnchorResolution = { ok: true; range: RangeResolution } | RangeError;

export interface ComputedRange {
    startLine: number;
    endLine: number;
    hasExplicitEnd: boolean;
}

export interface ReconcileResult {
    startLine: number;
    endLine: number;
    reconciled: boolean;
    notes: string[];
}

/**
 * The production section reader is authoritative for an H2 start and for a
 * range that ends at the next peer heading. Any start or end difference is
 * resolved to the production bounds and recorded with the original computed
 * range, so a cross-section request can never bypass the production boundary.
 */
export function reconcileSliceRange(
    computed: ComputedRange,
    production: { startLine: number; endLine: number },
): ReconcileResult {
    if (computed.startLine !== production.startLine || computed.endLine !== production.endLine) {
        const differences: string[] = [];
        if (computed.startLine !== production.startLine) {
            differences.push(`start computed L${computed.startLine}, production L${production.startLine}`);
        }
        if (computed.endLine !== production.endLine) {
            differences.push(
                `end computed L${computed.endLine}${computed.hasExplicitEnd ? " (explicit end heading)" : ""}, production L${production.endLine}`,
            );
        }
        return {
            startLine: production.startLine,
            endLine: production.endLine,
            reconciled: true,
            notes: [`production_bounds_override: ${differences.join("; ")}`],
        };
    }
    return { startLine: computed.startLine, endLine: computed.endLine, reconciled: false, notes: [] };
}

/** Resolve exact heading anchors to 1-based inclusive line ranges. */
export function resolveAnchorRange(
    lines: readonly string[],
    spec: SliceAnchorSpec,
    granularity: SliceGranularity = "h2",
): AnchorResolution {
    const headings = scanHeadings(lines);
    if (spec.whole_document) {
        if (spec.start_heading !== null || spec.end_heading !== null) {
            return {
                ok: false,
                code: "whole_document_with_headings",
                message: "whole_document=true requires start_heading and end_heading to be null",
            };
        }
        const usable = granularity === "fine" ? indexedHeadings(headings) : h2Headings(headings);
        if (usable.length > 0) {
            return {
                ok: false,
                code: "whole_document_disallowed",
                message:
                    granularity === "fine"
                        ? "whole_document is only allowed for a source with no usable H2/H3/H4 heading"
                        : "whole_document is only allowed for a source with no usable H2 heading",
            };
        }
        return {
            ok: true,
            range: {
                startLine: 1,
                endLine: lines.length,
                heading: null,
                headingLevel: null,
                productionBounds: {
                    headingLine: null,
                    headingLevel: null,
                    startLine: 1,
                    endLine: lines.length,
                },
                reconciled: false,
                reconciliationNotes: [],
            },
        };
    }
    if (spec.start_heading === null || spec.start_heading.length === 0) {
        return { ok: false, code: "missing_start_heading", message: "start_heading is required unless whole_document=true" };
    }
    if (granularity === "fine") {
        return resolveFineAnchorRange(lines, headings, spec.start_heading, spec.end_heading);
    }
    const start = matchHeading(headings, spec.start_heading);
    if (!start.ok) return start;
    if (start.heading.level !== 2) {
        return {
            ok: false,
            code: "start_not_h2",
            message: `start_heading must be an H2; ${JSON.stringify(spec.start_heading)} is H${start.heading.level}`,
        };
    }
    let endLine: number;
    let hasExplicitEnd = false;
    if (spec.end_heading !== null) {
        const end = matchHeading(headings, spec.end_heading);
        if (!end.ok) return end;
        if (end.heading.level !== 2) {
            return {
                ok: false,
                code: "end_not_h2",
                message: `end_heading must be an H2; ${JSON.stringify(spec.end_heading)} is H${end.heading.level}`,
            };
        }
        if (end.heading.line <= start.heading.line) {
            return {
                ok: false,
                code: "end_not_after_start",
                message: `end_heading (line ${end.heading.line}) must come after start_heading (line ${start.heading.line})`,
            };
        }
        endLine = end.heading.line - 1;
        hasExplicitEnd = true;
    } else {
        const next = headings.find((heading) => heading.line > start.heading.line && heading.level <= 2);
        endLine = next ? next.line - 1 : lines.length;
    }
    const production = findSectionBounds(lines, start.heading.line);
    const reconciled = reconcileSliceRange(
        { startLine: start.heading.line, endLine, hasExplicitEnd },
        { startLine: production.startLine, endLine: production.endLine },
    );
    return {
        ok: true,
        range: {
            startLine: reconciled.startLine,
            endLine: reconciled.endLine,
            heading: start.heading.text,
            headingLevel: start.heading.level,
            productionBounds: production,
            reconciled: reconciled.reconciled,
            reconciliationNotes: reconciled.notes,
        },
    };
}

/**
 * Fine granularity: a name unique among the indexed H2/H3/H4 headings starts
 * the range (an H1/H5 of the same text does not collide with it), and it ends
 * at the line before the next heading of the same or a higher level (lower
 * numeric level), or at EOF. End bounds come from the complete heading list. An
 * H3/H4 selection is never expanded to its parent H2, and there is no
 * end_heading and no production reconciliation.
 */
function resolveFineAnchorRange(
    lines: readonly string[],
    headings: readonly HeadingEntry[],
    startHeading: string,
    endHeading: string | null,
): AnchorResolution {
    const start = matchHeading(indexedHeadings(headings), startHeading);
    if (!start.ok) {
        // A name carried only by non-indexed headings keeps its specific refusal;
        // an ambiguity among those names keeps the plain ambiguity report.
        const anywhere = matchHeading(headings, startHeading);
        if (anywhere.ok) {
            return {
                ok: false,
                code: "start_level_not_indexed",
                message: `start_heading must be an H2, H3 or H4; ${JSON.stringify(startHeading)} is H${anywhere.heading.level}`,
            };
        }
        return start.code === "heading_not_found" ? anywhere : start;
    }
    if (endHeading !== null) {
        return {
            ok: false,
            code: "end_heading_not_supported",
            message: "fine granularity selects one heading section; end_heading must be null",
        };
    }
    const next = headings.find(
        (heading) => heading.line > start.heading.line && heading.level <= start.heading.level,
    );
    return {
        ok: true,
        range: {
            startLine: start.heading.line,
            endLine: next ? next.line - 1 : lines.length,
            heading: start.heading.text,
            headingLevel: start.heading.level,
            productionBounds: null,
            reconciled: false,
            reconciliationNotes: [],
        },
    };
}

// ---------------------------------------------------------------------------
// Sources, slices, extraction and hash integrity
// ---------------------------------------------------------------------------

/** Raw byte span of one logical line in the source buffer (end excludes the terminator). */
export interface LineSpan {
    start: number;
    end: number;
}

export interface TopicSource {
    /** Root-relative source path, exactly as in topic-map.json. */
    path: string;
    text: string;
    lines: string[];
    /** SHA-256 over the raw file bytes, verified against source-manifest.json. */
    sha256: string;
    /** Raw byte length of the file. */
    bytes: number;
    /** Physical content lines; a trailing line terminator does not add a line. */
    contentLineCount: number;
    h2Count: number;
    /** Raw bytes of the file, kept for raw-byte slice spans and digests. */
    buffer: Buffer;
    /** 1-based logical line index -> raw byte span. */
    lineSpans: LineSpan[];
}

export interface SourceManifestEntry {
    slug: string;
    bytes: number;
    sha256: string;
}

export type SourceManifest = Map<string, SourceManifestEntry>;

export interface OmittedSource {
    source: string;
    reason: string;
}

export interface SliceSpec extends SliceAnchorSpec {
    source: string;
    purpose: string;
    evidence_type: string;
    query_hints: string[];
}

export interface ResolvedSlice {
    index: number;
    source: string;
    start_heading: string | null;
    end_heading: string | null;
    whole_document: boolean;
    purpose: string;
    evidence_type: string;
    query_hints: string[];
    startLine: number;
    endLine: number;
    heading: string | null;
    headingLevel: number | null;
    /** SHA-256 of the LF-normalized slice text; never a claim of raw-byte equality. */
    sliceSha256: string;
    /** UTF-8 byte length of the LF-normalized slice text. */
    sliceBytes: number;
    /** SHA-256 of the raw source bytes spanned by the slice lines. */
    sliceRawSha256: string;
    /** Raw byte length of the slice span. */
    sliceRawBytes: number;
    sliceRawStartByte: number;
    sliceRawEndByte: number;
    /** True only when the raw slice bytes equal UTF-8 of the normalized text. */
    sliceRawMatchesText: boolean;
    /** Raw file-byte SHA-256 of the whole source. */
    sourceFileSha256: string;
    /** The production reader's bounds; null in fine granularity, which it does not reconcile. */
    productionBounds: ProductionBounds | null;
    reconciled: boolean;
    reconciliationNotes: string[];
    /** Block-arm fields; absent on h2/fine slices. */
    blockId?: string | null;
    headingPath?: string[] | null;
    blockType?: string | null;
}

export interface SliceError {
    index: number;
    code: string;
    source: string | null;
    heading: string | null;
    message: string;
}

/** Strict UTF-8 decode that rejects malformed or non-round-tripping bytes. */
export function decodeSourceUtf8(buffer: Buffer): string {
    let text: string;
    try {
        // ignoreBOM keeps a leading BOM in the text, so re-encoding round-trips.
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer);
    } catch {
        throw new Error("source is not valid UTF-8");
    }
    if (!Buffer.from(text, "utf8").equals(buffer)) {
        throw new Error("source bytes do not round-trip through UTF-8");
    }
    return text;
}

/** Split raw bytes into the same logical lines as /\r\n?|\n/ on the decoded text. */
export function scanPhysicalLines(buffer: Buffer): { lines: string[]; spans: LineSpan[] } {
    const lines: string[] = [];
    const spans: LineSpan[] = [];
    let lineStart = 0;
    let index = 0;
    while (index < buffer.length) {
        const byte = buffer[index]!;
        let separatorLength = 0;
        if (byte === 0x0d) separatorLength = buffer[index + 1] === 0x0a ? 2 : 1;
        else if (byte === 0x0a) separatorLength = 1;
        if (separatorLength === 0) {
            index++;
            continue;
        }
        lines.push(buffer.subarray(lineStart, index).toString("utf8"));
        spans.push({ start: lineStart, end: index });
        index += separatorLength;
        lineStart = index;
    }
    lines.push(buffer.subarray(lineStart, buffer.length).toString("utf8"));
    spans.push({ start: lineStart, end: buffer.length });
    return { lines, spans };
}

function contentLineCountOf(buffer: Buffer, lines: readonly string[]): number {
    if (buffer.length === 0) return 0;
    const last = buffer[buffer.length - 1]!;
    return last === 0x0a || last === 0x0d ? lines.length - 1 : lines.length;
}

export function topicSourceFromBuffer(path: string, buffer: Buffer): TopicSource {
    const text = decodeSourceUtf8(buffer);
    const { lines, spans } = scanPhysicalLines(buffer);
    return {
        path,
        text,
        lines,
        sha256: sha256Buffer(buffer),
        bytes: buffer.length,
        contentLineCount: contentLineCountOf(buffer, lines),
        h2Count: h2Headings(scanHeadings(lines)).length,
        buffer,
        lineSpans: spans,
    };
}

export function topicSourceFromText(path: string, text: string): TopicSource {
    return topicSourceFromBuffer(path, Buffer.from(text, "utf8"));
}

/** Load one root-relative corpus file and verify its raw bytes against the manifest. */
export function loadVerifiedSource(
    slug: string,
    manifest: SourceManifest,
    wikiRoot: string = WIKI_ROOT,
): TopicSource {
    const entry = manifest.get(slug);
    if (!entry) throw new Error(`source is not in source-manifest.json: ${slug}`);
    const absolute = resolveCorpusPath(wikiRoot, slug);
    if (!absolute) throw new Error(`source path escapes the wiki root: ${slug}`);
    // Lexical containment is not enough: a symlink inside the corpus could
    // point outside it. Resolve both sides and require a regular file.
    const actualRoot = realpathSync(wikiRoot);
    const actual = realpathSync(absolute);
    const rel = relative(actualRoot, actual);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        throw new Error(`source resolves outside the wiki root: ${slug}`);
    }
    if (!statSync(actual).isFile()) throw new Error(`source is not a regular file: ${slug}`);
    const buffer = readFileSync(actual);
    const sha256 = sha256Buffer(buffer);
    if (sha256 !== entry.sha256 || buffer.length !== entry.bytes) {
        throw new Error(
            `source drifted from source-manifest.json: ${slug} (manifest sha256 ${entry.sha256}, ${entry.bytes} bytes; disk sha256 ${sha256}, ${buffer.length} bytes)`,
        );
    }
    const text = decodeSourceUtf8(buffer);
    const { lines, spans } = scanPhysicalLines(buffer);
    return {
        path: slug,
        text,
        lines,
        sha256,
        bytes: buffer.length,
        contentLineCount: contentLineCountOf(buffer, lines),
        h2Count: h2Headings(scanHeadings(lines)).length,
        buffer,
        lineSpans: spans,
    };
}

export function extractLineRange(lines: readonly string[], startLine: number, endLine: number): string {
    if (!Number.isInteger(startLine) || !Number.isInteger(endLine)) {
        throw new Error("line range bounds must be integers");
    }
    if (startLine < 1 || endLine < startLine || endLine > lines.length) {
        throw new Error(`line range L${startLine}-L${endLine} is outside a ${lines.length}-line source`);
    }
    return lines.slice(startLine - 1, endLine).join("\n");
}

/** Raw bytes spanned by the same 1-based inclusive line range (terminators kept). */
export function extractRawByteRange(source: TopicSource, startLine: number, endLine: number): Buffer {
    if (!Number.isInteger(startLine) || !Number.isInteger(endLine)) {
        throw new Error("line range bounds must be integers");
    }
    if (startLine < 1 || endLine < startLine || endLine > source.lineSpans.length) {
        throw new Error(`line range L${startLine}-L${endLine} is outside a ${source.lineSpans.length}-line source`);
    }
    const start = source.lineSpans[startLine - 1]!.start;
    const end = source.lineSpans[endLine - 1]!.end;
    return source.buffer.subarray(start, end);
}

/**
 * Re-extract a recorded slice and verify both digests separately: the raw
 * source bytes and the LF-normalized slice text. A raw/text mismatch must be
 * recorded honestly by `sliceRawMatchesText`; it is never treated as a
 * raw-byte identity claim.
 */
export function verifySliceIntegrity(
    source: TopicSource,
    slice: Pick<
        ResolvedSlice,
        | "startLine"
        | "endLine"
        | "sliceSha256"
        | "sliceBytes"
        | "sliceRawSha256"
        | "sliceRawBytes"
        | "sliceRawStartByte"
        | "sliceRawEndByte"
        | "sliceRawMatchesText"
        | "sourceFileSha256"
    >,
): string | null {
    if (source.sha256 !== slice.sourceFileSha256) {
        return `source file sha256 ${slice.sourceFileSha256} does not match the verified source (${source.sha256})`;
    }
    let text: string;
    let raw: Buffer;
    try {
        text = extractLineRange(source.lines, slice.startLine, slice.endLine);
        raw = extractRawByteRange(source, slice.startLine, slice.endLine);
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
    if (slice.sliceRawStartByte !== source.lineSpans[slice.startLine - 1]!.start) {
        return `raw slice start byte ${slice.sliceRawStartByte} does not match the source line span`;
    }
    if (slice.sliceRawEndByte !== source.lineSpans[slice.endLine - 1]!.end) {
        return `raw slice end byte ${slice.sliceRawEndByte} does not match the source line span`;
    }
    const textSha = sha256Hex(text);
    if (textSha !== slice.sliceSha256) {
        return `LF-normalized slice sha256 ${slice.sliceSha256} does not match the extracted lines (${textSha})`;
    }
    const textBytes = Buffer.byteLength(text, "utf8");
    if (textBytes !== slice.sliceBytes) {
        return `LF-normalized slice byte count ${slice.sliceBytes} does not match the extracted lines (${textBytes})`;
    }
    const rawSha = sha256Buffer(raw);
    if (rawSha !== slice.sliceRawSha256) {
        return `raw slice sha256 ${slice.sliceRawSha256} does not match the raw byte range (${rawSha})`;
    }
    if (raw.length !== slice.sliceRawBytes) {
        return `raw slice byte count ${slice.sliceRawBytes} does not match the raw byte range (${raw.length})`;
    }
    const rawMatchesText = raw.equals(Buffer.from(text, "utf8"));
    if (rawMatchesText !== slice.sliceRawMatchesText) {
        return `raw/text identity flag ${String(slice.sliceRawMatchesText)} does not match the re-extracted bytes (${String(rawMatchesText)})`;
    }
    return null;
}

function validateSliceSpec(
    spec: SliceSpec,
    index: number,
    allowedSources: ReadonlySet<string>,
    allowedQueryIds: ReadonlySet<string>,
): SliceError | null {
    const base = { index, source: spec.source, heading: spec.start_heading };
    if (!allowedSources.has(spec.source)) {
        return {
            ...base,
            code: "unknown_source",
            message: `source is not among the supplied sources: ${JSON.stringify(spec.source)}`,
        };
    }
    if (!(EVIDENCE_TYPES as readonly string[]).includes(spec.evidence_type)) {
        return {
            ...base,
            code: "unknown_evidence_type",
            message: `evidence_type ${JSON.stringify(spec.evidence_type)} is outside the fixed enum`,
        };
    }
    if (spec.purpose.trim().length === 0) {
        return { ...base, code: "missing_purpose", message: "purpose is empty" };
    }
    for (const hint of spec.query_hints) {
        if (!allowedQueryIds.has(hint)) {
            return {
                ...base,
                code: "unknown_query_hint",
                message: `query_hint ${JSON.stringify(hint)} is not a supplied query id`,
            };
        }
    }
    return null;
}

/** Resolve one model slice into a verbatim line range, or record why it failed. */
export function resolveSlice(
    spec: SliceSpec,
    index: number,
    sourcesByPath: ReadonlyMap<string, TopicSource>,
    allowedQueryIds: ReadonlySet<string>,
    granularity: SliceGranularity = "h2",
): ResolvedSlice | SliceError {
    const validation = validateSliceSpec(spec, index, new Set(sourcesByPath.keys()), allowedQueryIds);
    if (validation) return validation;
    const source = sourcesByPath.get(spec.source)!;
    const anchors = resolveAnchorRange(source.lines, spec, granularity);
    if (!anchors.ok) {
        return {
            index,
            code: anchors.code,
            source: spec.source,
            heading: spec.start_heading,
            message: anchors.message,
        };
    }
    const { range } = anchors;
    let sliceText: string;
    let rawBytes: Buffer;
    try {
        sliceText = extractLineRange(source.lines, range.startLine, range.endLine);
        rawBytes = extractRawByteRange(source, range.startLine, range.endLine);
    } catch (error) {
        return {
            index,
            code: "range_out_of_bounds",
            source: spec.source,
            heading: spec.start_heading,
            message: error instanceof Error ? error.message : String(error),
        };
    }
    return {
        index,
        source: spec.source,
        start_heading: spec.start_heading,
        end_heading: spec.end_heading,
        whole_document: spec.whole_document,
        purpose: spec.purpose,
        evidence_type: spec.evidence_type,
        query_hints: spec.query_hints,
        startLine: range.startLine,
        endLine: range.endLine,
        heading: range.heading,
        headingLevel: range.headingLevel,
        sliceSha256: sha256Hex(sliceText),
        sliceBytes: Buffer.byteLength(sliceText, "utf8"),
        sliceRawSha256: sha256Buffer(rawBytes),
        sliceRawBytes: rawBytes.length,
        sliceRawStartByte: source.lineSpans[range.startLine - 1]!.start,
        sliceRawEndByte: source.lineSpans[range.endLine - 1]!.end,
        sliceRawMatchesText: rawBytes.equals(Buffer.from(sliceText, "utf8")),
        sourceFileSha256: source.sha256,
        productionBounds: range.productionBounds,
        reconciled: range.reconciled,
        reconciliationNotes: range.reconciliationNotes,
    };
}

// ---------------------------------------------------------------------------
// Model reply parsing
// ---------------------------------------------------------------------------

export interface SelectionOutput {
    topic_id: string;
    slices: SliceSpec[];
    omitted: OmittedSource[];
}

export type SelectionParse =
    | { ok: true; value: SelectionOutput }
    | { ok: false; code: "not_json" | "bad_shape" | "bad_slice"; message: string };

const INVALID_PREVIEW_CHARS = 200;

function preview(value: string): string {
    return value.length > INVALID_PREVIEW_CHARS ? `${value.slice(0, INVALID_PREVIEW_CHARS)}…` : value;
}

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}

const SELECTION_TOP_LEVEL_FIELDS = new Set(["topic_id", "slices", "omitted"]);
const SELECTION_SLICE_FIELDS = new Set([
    "source",
    "start_heading",
    "end_heading",
    "whole_document",
    "purpose",
    "evidence_type",
    "query_hints",
]);
const SELECTION_OMITTED_FIELDS = new Set(["source", "reason"]);

function unknownField(record: Record<string, unknown>, allowed: ReadonlySet<string>): string | null {
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) return key;
    }
    return null;
}

/** Parse the one JSON object the prompt asks for; one Markdown fence may wrap it. */
export function parseSelectionOutput(raw: string): SelectionParse {
    const unfenced = raw
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");
    let parsed: unknown;
    try {
        parsed = JSON.parse(unfenced);
    } catch {
        return { ok: false, code: "not_json", message: `model output is not JSON: ${preview(raw.trim())}` };
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return { ok: false, code: "bad_shape", message: "model output is not a JSON object" };
    }
    const record = parsed as Record<string, unknown>;
    const extraTopLevel = unknownField(record, SELECTION_TOP_LEVEL_FIELDS);
    if (extraTopLevel !== null) {
        return { ok: false, code: "bad_shape", message: `model output has an unexpected field: ${extraTopLevel}` };
    }
    if (typeof record.topic_id !== "string" || record.topic_id.length === 0) {
        return { ok: false, code: "bad_shape", message: "topic_id is missing or not a string" };
    }
    if (!Array.isArray(record.slices)) {
        return { ok: false, code: "bad_shape", message: "slices is missing or not an array" };
    }
    const slices: SliceSpec[] = [];
    for (const [index, item] of record.slices.entries()) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
            return { ok: false, code: "bad_slice", message: `slice ${index} is not an object` };
        }
        const slice = item as Record<string, unknown>;
        const extraSliceField = unknownField(slice, SELECTION_SLICE_FIELDS);
        if (extraSliceField !== null) {
            return { ok: false, code: "bad_slice", message: `slice ${index} has an unexpected field: ${extraSliceField}` };
        }
        const startHeading = slice.start_heading;
        // The protocol allows end_heading to be omitted; it normalizes to null.
        const endHeading = slice.end_heading === undefined ? null : slice.end_heading;
        if (typeof slice.source !== "string" || slice.source.length === 0) {
            return { ok: false, code: "bad_slice", message: `slice ${index} source is missing or not a string` };
        }
        if (!(startHeading === null || typeof startHeading === "string")) {
            return { ok: false, code: "bad_slice", message: `slice ${index} start_heading must be a string or null` };
        }
        if (!(endHeading === null || typeof endHeading === "string")) {
            return { ok: false, code: "bad_slice", message: `slice ${index} end_heading must be a string or null` };
        }
        if (typeof slice.whole_document !== "boolean") {
            return { ok: false, code: "bad_slice", message: `slice ${index} whole_document must be a boolean` };
        }
        if (typeof slice.purpose !== "string") {
            return { ok: false, code: "bad_slice", message: `slice ${index} purpose is missing or not a string` };
        }
        if (typeof slice.evidence_type !== "string") {
            return { ok: false, code: "bad_slice", message: `slice ${index} evidence_type is missing or not a string` };
        }
        if (!isStringArray(slice.query_hints) || slice.query_hints.length === 0) {
            return { ok: false, code: "bad_slice", message: `slice ${index} query_hints must be a non-empty string array` };
        }
        slices.push({
            source: slice.source,
            start_heading: startHeading,
            end_heading: endHeading,
            whole_document: slice.whole_document,
            purpose: slice.purpose,
            evidence_type: slice.evidence_type,
            query_hints: slice.query_hints,
        });
    }
    // The prompt requires `omitted` to list every unselected source, so the field
    // itself is mandatory; its coverage of the supplied sources is checked against
    // the concrete source list by `checkOmissionCoverage`.
    if (!Array.isArray(record.omitted)) {
        return { ok: false, code: "bad_shape", message: "omitted is missing or not an array" };
    }
    const omitted: OmittedSource[] = [];
    for (const [index, item] of record.omitted.entries()) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
            return { ok: false, code: "bad_shape", message: `omitted ${index} is not an object` };
        }
        const entry = item as Record<string, unknown>;
        const extraOmittedField = unknownField(entry, SELECTION_OMITTED_FIELDS);
        if (extraOmittedField !== null) {
            return { ok: false, code: "bad_shape", message: `omitted ${index} has an unexpected field: ${extraOmittedField}` };
        }
        if (typeof entry.source !== "string" || typeof entry.reason !== "string") {
            return {
                ok: false,
                code: "bad_shape",
                message: `omitted ${index} must carry string source and reason`,
            };
        }
        omitted.push({ source: entry.source, reason: entry.reason });
    }
    return { ok: true, value: { topic_id: record.topic_id, slices, omitted } };
}

/**
 * The reply must account for every supplied source exactly once: either a slice
 * selects it or `omitted` names it with a reason. A source listed twice, a
 * source both selected and omitted, and a source that is neither are all
 * errors. A reply that is complete but simply misses a gold passage is not: that
 * is a mechanical miss recorded by the comparison, never a response failure.
 */
export function checkOmissionCoverage(
    slices: readonly Pick<SliceSpec, "source">[],
    omitted: readonly OmittedSource[],
    suppliedSources: readonly string[],
): SliceError[] {
    const errors: SliceError[] = [];
    const selected = new Set(slices.map((slice) => slice.source));
    const supplied = new Set(suppliedSources);
    const seenOmitted = new Set<string>();
    for (const [index, item] of omitted.entries()) {
        const base = { index: -1, source: item.source, heading: null };
        if (!supplied.has(item.source)) {
            errors.push({
                ...base,
                code: "unknown_omitted_source",
                message: `omitted ${index} names a source that was not supplied`,
            });
            continue;
        }
        if (seenOmitted.has(item.source)) {
            errors.push({
                ...base,
                code: "duplicate_omitted_source",
                message: `omitted ${index} lists ${item.source} a second time`,
            });
            continue;
        }
        seenOmitted.add(item.source);
        if (selected.has(item.source)) {
            errors.push({
                ...base,
                code: "omitted_selected_source",
                message: `omitted ${index} lists ${item.source}, which a slice also selects`,
            });
            continue;
        }
        if (item.reason.trim().length === 0) {
            errors.push({
                ...base,
                code: "missing_omitted_reason",
                message: `omitted ${index} has an empty reason`,
            });
        }
    }
    for (const source of suppliedSources) {
        if (selected.has(source) || seenOmitted.has(source)) continue;
        errors.push({
            index: -1,
            source,
            heading: null,
            code: "missing_omission",
            message: `source ${source} is neither selected nor listed in omitted`,
        });
    }
    return errors;
}

// ---------------------------------------------------------------------------
// Fixtures: topic map, manifest, queries, gold passages
// ---------------------------------------------------------------------------

export interface TopicMapEntry {
    topic_id: string;
    title: string;
    user_question_or_scope: string;
    global_category: string;
    primary_source_slugs: string[];
}

export function parseTopicMap(value: unknown): TopicMapEntry[] {
    let items: unknown[];
    if (Array.isArray(value)) {
        items = value;
    } else if (
        typeof value === "object" &&
        value !== null &&
        Array.isArray((value as Record<string, unknown>).canonical_topics)
    ) {
        items = (value as Record<string, unknown>).canonical_topics as unknown[];
    } else {
        throw new Error("topic-map.json has no canonical_topics array");
    }
    return items.map((item, index) => {
        if (typeof item !== "object" || item === null) throw new Error(`topic-map entry ${index} is not an object`);
        const entry = item as Record<string, unknown>;
        const slugs = entry.primary_source_slugs;
        if (typeof entry.topic_id !== "string" || entry.topic_id.length === 0) {
            throw new Error(`topic-map entry ${index} has no topic_id`);
        }
        if (typeof entry.title !== "string") throw new Error(`topic ${entry.topic_id} has no title`);
        if (typeof entry.user_question_or_scope !== "string") {
            throw new Error(`topic ${entry.topic_id} has no user_question_or_scope`);
        }
        if (typeof entry.global_category !== "string") {
            throw new Error(`topic ${entry.topic_id} has no global_category`);
        }
        if (!isStringArray(slugs) || slugs.length === 0) {
            throw new Error(`topic ${entry.topic_id} has no primary_source_slugs`);
        }
        return {
            topic_id: entry.topic_id,
            title: entry.title,
            user_question_or_scope: entry.user_question_or_scope,
            global_category: entry.global_category,
            primary_source_slugs: slugs,
        };
    });
}

export function parseSourceManifest(value: unknown): SourceManifest {
    if (typeof value !== "object" || value === null) throw new Error("source-manifest.json is not an object");
    const documents = (value as Record<string, unknown>).documents;
    if (!Array.isArray(documents)) throw new Error("source-manifest.json has no documents array");
    const manifest: SourceManifest = new Map();
    for (const [index, item] of documents.entries()) {
        if (typeof item !== "object" || item === null) {
            throw new Error(`source-manifest document ${index} is not an object`);
        }
        const entry = item as Record<string, unknown>;
        if (typeof entry.slug !== "string" || typeof entry.sha256 !== "string" || typeof entry.bytes !== "number") {
            throw new Error(`source-manifest document ${index} lacks slug/sha256/bytes`);
        }
        manifest.set(entry.slug, { slug: entry.slug, bytes: entry.bytes, sha256: entry.sha256 });
    }
    return manifest;
}

export function parseQueries(value: unknown): QueriesFile {
    if (typeof value !== "object" || value === null) throw new Error("queries.json is not an object");
    const record = value as Record<string, unknown>;
    if (record.schemaVersion !== 1) throw new Error("queries.json schemaVersion is not 1");
    if (!Array.isArray(record.queries)) throw new Error("queries.json has no queries array");
    const queries: QueryFixture[] = record.queries.map((item, index) => {
        if (typeof item !== "object" || item === null) throw new Error(`query ${index} is not an object`);
        const entry = item as Record<string, unknown>;
        if (typeof entry.id !== "string" || typeof entry.query !== "string") {
            throw new Error(`query ${index} lacks id/query`);
        }
        if (!isStringArray(entry.gold) || entry.gold.length === 0) {
            throw new Error(`query ${entry.id} has no gold`);
        }
        if (entry.kind !== "single" && entry.kind !== "multi" && entry.kind !== "cross") {
            throw new Error(`query ${entry.id} has an unknown kind`);
        }
        const kind = entry.kind;
        return {
            id: entry.id,
            kind,
            query: entry.query,
            gold: entry.gold,
            ...(isStringArray(entry.extraCandidates) ? { extraCandidates: entry.extraCandidates } : {}),
        };
    });
    return { schemaVersion: 1, queries };
}

export interface GoldPassage {
    queryId: string;
    topicId: string;
    source: string;
    heading: string | null;
    /** Derived: a null heading targets the whole (headingless) document. */
    wholeDocument: boolean;
    note: string;
    /** 0-based position of this anchor among the query's required anchors. */
    anchorIndex: number;
    anchorCount: number;
}

/** Validate the gold fixture against queries.json and topic-map.json. */
export function parseGoldPassages(
    value: unknown,
    queries: QueriesFile,
    topics: readonly TopicMapEntry[],
): { passages: GoldPassage[]; errors: string[] } {
    const errors: string[] = [];
    if (typeof value !== "object" || value === null) {
        return { passages: [], errors: ["gold-passages.json is not an object"] };
    }
    const record = value as Record<string, unknown>;
    if (record.schemaVersion !== 1) errors.push("gold-passages.json schemaVersion is not 1");
    if (!Array.isArray(record.passages)) {
        errors.push("gold-passages.json has no passages array");
        return { passages: [], errors };
    }
    const queriesById = new Map(queries.queries.map((query) => [query.id, query]));
    const topicsById = new Map(topics.map((topic) => [topic.topic_id, topic]));
    const passages: GoldPassage[] = [];
    const seenAnchors = new Set<string>();
    for (const [index, item] of record.passages.entries()) {
        if (typeof item !== "object" || item === null) {
            errors.push(`passage ${index} is not an object`);
            continue;
        }
        const entry = item as Record<string, unknown>;
        const queryId = entry.queryId;
        const topicId = entry.topicId;
        const source = entry.source;
        const heading = entry.heading;
        const note = entry.note;
        if (typeof queryId !== "string" || queryId.length === 0) {
            errors.push(`passage ${index} has no queryId`);
            continue;
        }
        if (typeof topicId !== "string" || topicId.length === 0) {
            errors.push(`${queryId}: no topicId`);
            continue;
        }
        if (typeof source !== "string" || source.length === 0) {
            errors.push(`${queryId}: no source`);
            continue;
        }
        if (!(heading === null || (typeof heading === "string" && heading.length > 0))) {
            errors.push(`${queryId}: heading must be a non-empty string or null`);
            continue;
        }
        if (typeof note !== "string" || note.trim().length === 0) {
            errors.push(`${queryId}: note is empty`);
            continue;
        }
        const anchorKey = `${queryId}\u0000${source}\u0000${heading ?? ""}`;
        if (seenAnchors.has(anchorKey)) {
            errors.push(`${queryId}: duplicate gold anchor ${source} ${JSON.stringify(heading)}`);
            continue;
        }
        seenAnchors.add(anchorKey);
        const query = queriesById.get(queryId);
        if (!query) {
            errors.push(`${queryId}: not in queries.json`);
            continue;
        }
        const topic = topicsById.get(topicId);
        if (!topic) {
            errors.push(`${queryId}: topic ${topicId} is not in topic-map.json`);
            continue;
        }
        if (!topic.primary_source_slugs.includes(source)) {
            errors.push(`${queryId}: source ${source} is not a primary source of topic ${topicId}`);
            continue;
        }
        const goldSlugs = new Set(query.gold.map((slug) => normalizeSlug(slug)));
        if (!goldSlugs.has(normalizeSlug(source))) {
            errors.push(`${queryId}: source ${source} is not one of the query's gold documents`);
            continue;
        }
        passages.push({
            queryId,
            topicId,
            source,
            heading,
            wholeDocument: heading === null,
            note,
            anchorIndex: 0,
            anchorCount: 1,
        });
    }
    // A query may require several anchors (a multi-source answer is not hit
    // unless every anchor is contained). Number them in fixture order.
    const anchorCounts = new Map<string, number>();
    for (const passage of passages) {
        anchorCounts.set(passage.queryId, (anchorCounts.get(passage.queryId) ?? 0) + 1);
    }
    const anchorPositions = new Map<string, number>();
    for (const passage of passages) {
        const position = anchorPositions.get(passage.queryId) ?? 0;
        passage.anchorIndex = position;
        passage.anchorCount = anchorCounts.get(passage.queryId)!;
        anchorPositions.set(passage.queryId, position + 1);
    }
    return { passages, errors };
}

export interface GoldRange {
    startLine: number;
    endLine: number;
    headingLevel: number | null;
}

export type GoldRangeResolution = { ok: true; range: GoldRange } | RangeError;

/** Resolve a gold passage to the line range of its own section (any heading level). */
export function resolveGoldRange(lines: readonly string[], passage: Pick<GoldPassage, "heading" | "wholeDocument">): GoldRangeResolution {
    if (passage.wholeDocument) {
        return { ok: true, range: { startLine: 1, endLine: lines.length, headingLevel: null } };
    }
    if (passage.heading === null) {
        return { ok: false, code: "missing_heading", message: "gold passage has no heading and is not whole-document" };
    }
    const headings = scanHeadings(lines);
    const match = matchHeading(headings, passage.heading);
    if (!match.ok) return match;
    const next = headings.find((heading) => heading.line > match.heading.line && heading.level <= match.heading.level);
    return {
        ok: true,
        range: {
            startLine: match.heading.line,
            endLine: next ? next.line - 1 : lines.length,
            headingLevel: match.heading.level,
        },
    };
}

export interface GoldAnchorCheck {
    passage: GoldPassage;
    range: GoldRange;
    source: TopicSource;
}

/**
 * Resolve every gold anchor against the frozen corpus. A source hash or path
 * drift throws (fatal); an unresolved or ambiguous heading is collected.
 */
export function checkGoldAnchors(
    passages: readonly GoldPassage[],
    manifest: SourceManifest,
    wikiRoot: string = WIKI_ROOT,
): { checks: GoldAnchorCheck[]; errors: string[] } {
    const checks: GoldAnchorCheck[] = [];
    const errors: string[] = [];
    for (const passage of passages) {
        const source = loadVerifiedSource(passage.source, manifest, wikiRoot);
        if (passage.wholeDocument && h2Headings(scanHeadings(source.lines)).length > 0) {
            errors.push(
                `${passage.queryId}: whole-document anchor on ${passage.source}, which has H2 headings; give an exact heading`,
            );
            continue;
        }
        const resolved = resolveGoldRange(source.lines, passage);
        if (!resolved.ok) {
            errors.push(`${passage.queryId}: ${passage.source} ${JSON.stringify(passage.heading)} -> ${resolved.code}: ${resolved.message}`);
            continue;
        }
        checks.push({ passage, range: resolved.range, source });
    }
    return { checks, errors };
}

// ---------------------------------------------------------------------------
// Prompt rendering
// ---------------------------------------------------------------------------

export interface PromptTemplate {
    system: string;
    userTemplate: string;
}

export interface TopicView {
    topicId: string;
    title: string;
    scope: string;
}

export interface QueryLine {
    id: string;
    text: string;
}

export function fillTemplate(template: string, values: Record<string, string>): string {
    // Single pass: an inserted value is never rescanned for placeholders.
    return template.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (match, key: string) => values[key] ?? match);
}

export function validatePromptTemplate(prompt: PromptTemplate): string[] {
    const errors: string[] = [];
    if (typeof prompt.system !== "string" || prompt.system.trim().length === 0) {
        errors.push("prompt system is empty");
    }
    if (typeof prompt.userTemplate !== "string" || prompt.userTemplate.length === 0) {
        errors.push("prompt userTemplate is empty");
        return errors;
    }
    for (const key of ["topic_id", "title", "scope", "queries", "sources"]) {
        if (!prompt.userTemplate.includes(`{{${key}}}`)) {
            errors.push(`prompt userTemplate has no {{${key}}} placeholder`);
        }
    }
    return errors;
}

export function renderHeadingIndex(source: TopicSource, granularity: SliceGranularity = "h2"): string {
    const headings = scanHeadings(source.lines);
    if (granularity === "fine") {
        const indexed = indexedHeadings(headings);
        if (indexed.length === 0) {
            return "- (none; this source has no usable H2/H3/H4 heading, use whole_document)";
        }
        const groups: string[] = [];
        for (const level of INDEXED_HEADING_LEVELS) {
            const items = indexed.filter((heading) => heading.level === level);
            if (items.length === 0) continue;
            groups.push(`H${level}:`, ...items.map((heading) => `- ${heading.text}`));
        }
        return groups.join("\n");
    }
    const h2 = h2Headings(headings);
    if (h2.length === 0) {
        return "- (none; this source has no usable H2 heading, use whole_document)";
    }
    return h2.map((heading) => `- ${heading.text}`).join("\n");
}

export function renderSourceBlock(source: TopicSource, granularity: SliceGranularity = "h2"): string {
    const label = granularity === "fine" ? "H2/H3/H4 headings:" : "H2 headings:";
    return [
        `### source: ${source.path}`,
        label,
        renderHeadingIndex(source, granularity),
        "",
        "Full document:",
        source.text,
    ].join("\n");
}

export function renderSourcesBlock(sources: readonly TopicSource[], granularity: SliceGranularity = "h2"): string {
    return sources.map((source) => renderSourceBlock(source, granularity)).join("\n\n");
}

export function renderQueries(queries: readonly QueryLine[]): string {
    return queries.map((query) => `- ${query.id}: ${query.text}`).join("\n");
}

export interface RenderedRequest {
    system: string;
    user: string;
}

export function renderSliceRequest(
    prompt: PromptTemplate,
    topic: TopicView,
    queries: readonly QueryLine[],
    sources: readonly TopicSource[],
    granularity: SliceGranularity = "h2",
): RenderedRequest {
    const user = fillTemplate(prompt.userTemplate, {
        topic_id: topic.topicId,
        title: topic.title,
        scope: topic.scope,
        queries: renderQueries(queries),
        sources: renderSourcesBlock(sources, granularity),
    });
    return { system: prompt.system, user };
}

// ---------------------------------------------------------------------------
// Coverage / overlap / gold containment
// ---------------------------------------------------------------------------

export interface CoverageRange {
    startLine: number;
    endLine: number;
}

export interface CoverageReport {
    totalLines: number;
    coveredLines: number;
    uncoveredLines: number;
    overlapLines: number;
    duplicateRanges: number;
    coverageRatio: number;
}

export function computeCoverage(totalLines: number, ranges: readonly CoverageRange[]): CoverageReport {
    const counts = new Map<number, number>();
    const seen = new Set<string>();
    let duplicateRanges = 0;
    for (const range of ranges) {
        const key = `${range.startLine}:${range.endLine}`;
        if (seen.has(key)) duplicateRanges++;
        seen.add(key);
        for (let line = Math.max(1, range.startLine); line <= Math.min(totalLines, range.endLine); line++) {
            counts.set(line, (counts.get(line) ?? 0) + 1);
        }
    }
    let coveredLines = 0;
    let overlapLines = 0;
    for (const count of counts.values()) {
        coveredLines++;
        if (count > 1) overlapLines++;
    }
    return {
        totalLines,
        coveredLines,
        uncoveredLines: Math.max(0, totalLines - coveredLines),
        overlapLines,
        duplicateRanges,
        coverageRatio: totalLines === 0 ? 0 : coveredLines / totalLines,
    };
}

export interface SliceRangeRef extends CoverageRange {
    source: string;
    index: number;
}

/** Indexes of the slices that fully contain the gold line range of the same source. */
export function findContainingSlices(
    gold: { source: string; startLine: number; endLine: number },
    slices: readonly SliceRangeRef[],
): number[] {
    return slices
        .filter(
            (slice) =>
                slice.source === gold.source &&
                slice.startLine <= gold.startLine &&
                slice.endLine >= gold.endLine,
        )
        .map((slice) => slice.index);
}

// ---------------------------------------------------------------------------
// Source-map normalization (both historical schemas)
// ---------------------------------------------------------------------------

export interface SourceMapSection {
    id: string;
    heading: string;
    sources: string[];
}

export interface SourceMapSummary {
    topicId: string;
    sections: SourceMapSection[];
    declarations: string[];
    declaredBy: "sources" | "sourceUsage" | "both" | "sections" | "mixed" | "none";
}

/**
 * The 40 canonical source maps use different schemas: a top-level `sources[]`
 * (entries name their sections via `sections` or `usedInSections`), a
 * `sourceUsage[]` list, or neither (the section `sources` arrays are the only
 * declaration). Section `sources` entries are slugs. Read all shapes without
 * rewriting history.
 */
export function summarizeSourceMap(value: unknown): SourceMapSummary {
    if (typeof value !== "object" || value === null) throw new Error("source-map.json is not an object");
    const record = value as Record<string, unknown>;
    if (typeof record.topicId !== "string" || record.topicId.length === 0) {
        throw new Error("source-map.json has no topicId");
    }
    if (!Array.isArray(record.sections)) throw new Error("source-map.json has no sections array");
    const sections: SourceMapSection[] = record.sections.map((item, index) => {
        if (typeof item !== "object" || item === null) throw new Error(`source-map section ${index} is not an object`);
        const entry = item as Record<string, unknown>;
        if (typeof entry.id !== "string" || typeof entry.heading !== "string") {
            throw new Error(`source-map section ${index} lacks id/heading`);
        }
        return {
            id: entry.id,
            heading: entry.heading,
            sources: isStringArray(entry.sources) ? [...entry.sources] : [],
        };
    });
    const declarationOrder: string[] = [];
    const declared = new Set<string>();
    const usedInSections = new Map<string, string[]>();
    const addDeclaration = (slug: string, sectionIds: readonly string[] | null): void => {
        if (!declared.has(slug)) {
            declared.add(slug);
            declarationOrder.push(slug);
        }
        if (sectionIds && sectionIds.length > 0) {
            const existing = usedInSections.get(slug) ?? [];
            for (const id of sectionIds) if (!existing.includes(id)) existing.push(id);
            usedInSections.set(slug, existing);
        }
    };
    let hasSources = false;
    if (Array.isArray(record.sources)) {
        hasSources = true;
        for (const [index, item] of record.sources.entries()) {
            if (typeof item !== "object" || item === null) throw new Error(`source-map sources ${index} is not an object`);
            const entry = item as Record<string, unknown>;
            if (typeof entry.slug !== "string") throw new Error(`source-map sources ${index} has no slug`);
            const sectionIds = isStringArray(entry.usedInSections)
                ? entry.usedInSections
                : isStringArray(entry.sections)
                  ? entry.sections
                  : null;
            addDeclaration(entry.slug, sectionIds);
        }
    }
    let hasSourceUsage = false;
    if (Array.isArray(record.sourceUsage)) {
        hasSourceUsage = true;
        for (const [index, item] of record.sourceUsage.entries()) {
            if (typeof item !== "object" || item === null) throw new Error(`source-map sourceUsage ${index} is not an object`);
            const entry = item as Record<string, unknown>;
            if (typeof entry.source !== "string") throw new Error(`source-map sourceUsage ${index} has no source`);
            addDeclaration(entry.source, isStringArray(entry.usedInSections) ? entry.usedInSections : null);
        }
    }
    for (const section of sections) {
        if (section.sources.length === 0) {
            section.sources = declarationOrder.filter((slug) => (usedInSections.get(slug) ?? []).includes(section.id));
        }
    }
    // A section may still name a source the top-level list omitted. Declare the
    // union with provenance instead of silently dropping the section-level
    // declaration whenever a top-level list exists (and is incomplete).
    let sectionOnlyDeclaration = false;
    for (const section of sections) {
        for (const slug of section.sources) {
            if (!declared.has(slug)) {
                declared.add(slug);
                declarationOrder.push(slug);
                sectionOnlyDeclaration = true;
            }
        }
    }
    const topLevelDeclared = hasSources || hasSourceUsage;
    return {
        topicId: record.topicId,
        sections,
        declarations: declarationOrder,
        declaredBy:
            topLevelDeclared && sectionOnlyDeclaration
                ? "mixed"
                : hasSources && hasSourceUsage
                  ? "both"
                  : hasSources
                    ? "sources"
                    : hasSourceUsage
                      ? "sourceUsage"
                      : sectionOnlyDeclaration
                        ? "sections"
                        : "none",
    };
}

// ---------------------------------------------------------------------------
// Topic/source preparation
// ---------------------------------------------------------------------------

export function loadTopicSources(
    topic: TopicMapEntry,
    manifest: SourceManifest,
    wikiRoot: string = WIKI_ROOT,
): TopicSource[] {
    const seen = new Set<string>();
    return topic.primary_source_slugs.map((slug) => {
        if (seen.has(slug)) throw new Error(`topic ${topic.topic_id} lists ${slug} twice`);
        seen.add(slug);
        return loadVerifiedSource(slug, manifest, wikiRoot);
    });
}

export function uniqueTopicIds(passages: readonly GoldPassage[]): string[] {
    const ids: string[] = [];
    for (const passage of passages) if (!ids.includes(passage.topicId)) ids.push(passage.topicId);
    return ids;
}

export function goldQueriesForTopic(
    topicId: string,
    passages: readonly GoldPassage[],
    queries: QueriesFile,
): QueryLine[] {
    const byId = new Map(queries.queries.map((query) => [query.id, query]));
    const lines: QueryLine[] = [];
    for (const passage of passages) {
        if (passage.topicId !== topicId) continue;
        const query = byId.get(passage.queryId);
        if (!query) throw new Error(`${passage.queryId} is not in queries.json`);
        if (!lines.some((line) => line.id === query.id)) lines.push({ id: query.id, text: query.query });
    }
    return lines;
}

// ---------------------------------------------------------------------------
// Run records
// ---------------------------------------------------------------------------

export interface ModelUsage {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
}

export interface SliceRunTopicSummary {
    topicId: string;
    title: string;
    sourceCount: number;
    sourceBytes: number;
    requestSystemSha256: string | null;
    requestUserSha256: string | null;
    requestUserChars: number | null;
    model: string | null;
    usage: ModelUsage | null;
    durationMs: number | null;
    sliceCount: number;
    errorCount: number;
    status: "resolved" | "error";
}

export interface SliceRunRecord {
    schemaVersion: 2;
    runId: string;
    status: "running" | "finished" | "failed";
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
    mode: "full";
    /** A run.json without this field is an h2 run (every run recorded before fine granularity). */
    granularity: RunGranularity;
    wikiRoot: string;
    wikiHead: string | null;
    model: string;
    endpoint: string;
    maxOutputTokens: number;
    temperature: number;
    promptPath: string;
    promptSha256: string;
    topicMapPath: string;
    topicMapSha256: string;
    sourceManifestPath: string;
    sourceManifestSha256: string;
    queriesPath: string;
    queriesSha256: string;
    goldPassagesPath: string | null;
    goldPassagesSha256: string | null;
    /** Block-arm fixtures; null on h2/fine runs. */
    goldBlocksPath: string | null;
    goldBlocksSha256: string | null;
    blockMapSha256: string | null;
    segmentationVersion: number | null;
    selectionLimit: number | null;
    articleSnapshotPath: "article-snapshot.json";
    articleSnapshotSha256: string;
    topics: SliceRunTopicSummary[];
}

export interface StoredSlice {
    index: number;
    source: string;
    start_heading: string | null;
    end_heading: string | null;
    whole_document: boolean;
    purpose: string;
    evidence_type: string;
    query_hints: string[];
    startLine: number;
    endLine: number;
    heading: string | null;
    headingLevel: number | null;
    /** SHA-256 of the LF-normalized slice text; never a claim of raw-byte equality. */
    sliceSha256: string;
    /** UTF-8 byte length of the LF-normalized slice text. */
    sliceBytes: number;
    /** SHA-256 of the raw source bytes spanned by the slice lines. */
    sliceRawSha256: string;
    /** Raw byte length of the slice span. */
    sliceRawBytes: number;
    sliceRawStartByte: number;
    sliceRawEndByte: number;
    /** True only when the raw slice bytes equal UTF-8 of the normalized text. */
    sliceRawMatchesText: boolean;
    /** Raw file-byte SHA-256 of the whole source. */
    sourceFileSha256: string;
    /** The production reader's bounds; null in fine granularity, which it does not reconcile. */
    productionBounds: ProductionBounds | null;
    reconciled: boolean;
    reconciliationNotes: string[];
    /** Block-arm fields; absent on h2/fine slices. */
    blockId?: string | null;
    headingPath?: string[] | null;
    blockType?: string | null;
}

export interface StoredTopicSelection {
    schemaVersion: 2;
    topicId: string;
    title: string;
    model: string;
    endpoint: string;
    startedAt: string;
    durationMs: number;
    requestSystemSha256: string | null;
    requestUserSha256: string | null;
    requestUserChars: number | null;
    usage: ModelUsage | null;
    responseModel: string | null;
    finishReason: string | null;
    requestHttpStatus: number | null;
    rawModelOutput: string;
    requestError: string | null;
    completionError: string | null;
    parseError: string | null;
    status: "resolved" | "error";
    slices: StoredSlice[];
    omitted: OmittedSource[];
    errors: SliceError[];
}

/**
 * The one synthetic slice header comment, shared with the comparison report so
 * the recall-context header definition cannot drift. A block-arm slice appends
 * its program-assigned block ID.
 */
export function sliceCommentOf(
    slice: Pick<ResolvedSlice, "source" | "startLine" | "endLine" | "heading" | "blockId">,
): string {
    const block = slice.blockId ? ` block: ${slice.blockId}` : "";
    return `<!-- source: ${slice.source}#L${slice.startLine}-L${slice.endLine} ${slice.heading ?? "(whole document)"}${block} -->`;
}

export function renderSlicesMarkdown(
    slices: readonly ResolvedSlice[],
    sourcesByPath: ReadonlyMap<string, TopicSource>,
): string {
    const blocks = slices.map((slice) => {
        const source = sourcesByPath.get(slice.source);
        if (!source) throw new Error(`no verified source for ${slice.source}`);
        const problem = verifySliceIntegrity(source, slice);
        if (problem !== null) {
            throw new Error(`slice integrity failure while rendering ${slice.source} L${slice.startLine}-L${slice.endLine}: ${problem}`);
        }
        const text = extractLineRange(source.lines, slice.startLine, slice.endLine);
        return `${sliceCommentOf(slice)}\n${text}`;
    });
    return blocks.length === 0 ? "" : `${blocks.join("\n\n")}\n`;
}

// ---------------------------------------------------------------------------
// I/O helpers
// ---------------------------------------------------------------------------

export function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function fail(message: string): never {
    throw new Error(`[slice-select] ${message}`);
}

function sanitize(text: string): string {
    return text.length > 600 ? `${text.slice(0, 600)}…` : text;
}

export function readJsonSnapshot<T>(path: string): { text: string; value: T } {
    const text = readFileSync(path, "utf8");
    let value: T;
    try {
        value = JSON.parse(text) as T;
    } catch {
        throw new Error(`invalid JSON: ${path}`);
    }
    return { text, value };
}

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
    try {
        return lstatSync(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
    }
}

/**
 * Reject any existing symlink component between `root` (already a real path)
 * and `target`. Missing components are allowed: the caller is about to create
 * them, and every existing prefix is still checked.
 */
export function assertNoSymlinkComponents(root: string, target: string, label: string): void {
    const rel = relative(root, target);
    if (rel === "") return;
    if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        throw new Error(`${label} is outside ${root}`);
    }
    let current = root;
    for (const component of rel.split(sep)) {
        if (component.length === 0) continue;
        current = join(current, component);
        const stat = lstatOrNull(current);
        if (stat === null) return;
        if (stat.isSymbolicLink()) throw new Error(`${label} uses a symlink component: ${relative(root, current)}`);
    }
}

/** Resolve a run directory under records/pi-slice-compare, rejecting symlinks and non-directories. */
export function runDirPath(runRelativeDir: string, root: string = HERE): string {
    const prefix = `${SLICE_RECORDS_ROOT}/`;
    if (!runRelativeDir.startsWith(prefix) || runRelativeDir.length === prefix.length) {
        throw new Error(`run directory is not under ${SLICE_RECORDS_ROOT}/: ${JSON.stringify(runRelativeDir)}`);
    }
    const rootReal = realpathSync(root);
    const recordsRoot = experimentPath(root, SLICE_RECORDS_ROOT);
    assertNoSymlinkComponents(rootReal, recordsRoot, "run records root");
    const absolute = experimentPath(recordsRoot, runRelativeDir.slice(prefix.length));
    assertNoSymlinkComponents(recordsRoot, absolute, `run directory ${runRelativeDir}`);
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`run directory is not a real directory: ${runRelativeDir}`);
    }
    return absolute;
}

/**
 * Atomically create a fresh run directory. `mkdirSync` without `recursive`
 * fails with EEXIST, so two processes cannot share one run id, and a symlink
 * at the run path is rejected before anything is written through it.
 */
export function createFreshRunDir(runId: string, root: string = HERE): string {
    validateRunId(runId);
    const relativeDir = `${SLICE_RECORDS_ROOT}/${runId}`;
    const rootReal = realpathSync(root);
    const recordsRoot = experimentPath(root, SLICE_RECORDS_ROOT);
    assertNoSymlinkComponents(rootReal, recordsRoot, "run records root");
    mkdirSync(recordsRoot, { recursive: true });
    assertNoSymlinkComponents(rootReal, recordsRoot, "run records root");
    const runDir = join(recordsRoot, runId);
    try {
        mkdirSync(runDir, { recursive: false });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
            throw new Error(`run id already exists and will not be overwritten: ${relativeDir}`);
        }
        throw error;
    }
    assertNoSymlinkComponents(recordsRoot, runDir, `run directory ${relativeDir}`);
    const stat = lstatSync(runDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`run directory is not a real directory: ${relativeDir}`);
    }
    return relativeDir;
}

/** Write one artifact inside the selected run directory; symlinks are rejected. */
export function writeRunArtifact(
    runRelativeDir: string,
    relativePath: string,
    content: string,
    root: string = HERE,
): string {
    const runDir = runDirPath(runRelativeDir, root);
    const target = experimentPath(runDir, relativePath);
    assertNoSymlinkComponents(runDir, dirname(target), `run artifact directory for ${relativePath}`);
    const existing = lstatOrNull(target);
    if (existing !== null && (existing.isSymbolicLink() || !existing.isFile())) {
        throw new Error(`run artifact is not a regular file: ${relativePath}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    assertNoSymlinkComponents(runDir, dirname(target), `run artifact directory for ${relativePath}`);
    // O_NOFOLLOW closes the check-write race: a symlink swapped in after the
    // lstat is refused by the kernel instead of being written through.
    const noFollow = constants.O_NOFOLLOW ?? 0;
    const fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | noFollow, 0o644);
    try {
        writeFileSync(fd, content, "utf8");
    } finally {
        closeSync(fd);
    }
    return target;
}

/** Read one artifact from exactly the selected run directory; symlinks are rejected. */
export function readRunArtifact(runRelativeDir: string, relativePath: string, root: string = HERE): string {
    const runDir = runDirPath(runRelativeDir, root);
    const target = experimentPath(runDir, relativePath);
    assertNoSymlinkComponents(runDir, target, `run artifact ${relativePath}`);
    const stat = lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`run artifact is not a regular file: ${relativePath}`);
    }
    const noFollow = constants.O_NOFOLLOW ?? 0;
    const fd = openSync(target, constants.O_RDONLY | noFollow);
    try {
        return readFileSync(fd, "utf8");
    } finally {
        closeSync(fd);
    }
}

export interface ArticleSnapshotEntry {
    relativeDir: string;
    topicId: string | null;
    sha256: { article: string | null; outline: string | null; sourceMap: string | null };
}

function sha256FileOrNull(path: string): string | null {
    try {
        return sha256Buffer(readFileSync(path));
    } catch {
        return null;
    }
}

/** Pre-run digest snapshot of every canonical article directory (raw file bytes). */
export function snapshotArticleFiles(root: string = HERE): ArticleSnapshotEntry[] {
    const recompileRoot = join(root, "records", "pi-recompile");
    const entries: ArticleSnapshotEntry[] = [];
    let batches: Dirent[];
    try {
        batches = readdirSync(recompileRoot, { withFileTypes: true });
    } catch {
        return entries;
    }
    for (const batch of batches) {
        if (!batch.isDirectory()) continue;
        const batchDir = join(recompileRoot, batch.name);
        for (const topic of readdirSync(batchDir, { withFileTypes: true })) {
            if (!topic.isDirectory()) continue;
            const dir = join(batchDir, topic.name);
            const sourceMapPath = join(dir, "source-map.json");
            if (!existsSync(sourceMapPath)) continue;
            let topicId: unknown = null;
            try {
                topicId = (JSON.parse(readFileSync(sourceMapPath, "utf8")) as { topicId?: unknown }).topicId;
            } catch {
                topicId = null;
            }
            entries.push({
                relativeDir: `records/pi-recompile/${batch.name}/${topic.name}`,
                topicId: typeof topicId === "string" ? topicId : null,
                sha256: {
                    article: sha256FileOrNull(join(dir, "article.md")),
                    outline: sha256FileOrNull(join(dir, "outline.md")),
                    sourceMap: sha256FileOrNull(sourceMapPath),
                },
            });
        }
    }
    return entries.sort((left, right) => left.relativeDir.localeCompare(right.relativeDir));
}

export function jsonText(value: unknown): string {
    return `${JSON.stringify(value, null, 2)}\n`;
}

/** HEAD of the read-only wiki corpus, from .git without running git. */
export function readGitHead(gitRoot: string): string | null {
    try {
        let gitDir = join(gitRoot, ".git");
        try {
            const gitEntry = readFileSync(gitDir, "utf8");
            if (gitEntry.startsWith("gitdir:")) {
                gitDir = join(gitRoot, gitEntry.slice("gitdir:".length).trim());
            }
        } catch {
            // A normal repository keeps .git as a directory.
        }
        const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
        if (!head.startsWith("ref: ")) return /^[0-9a-f]{40}$/.test(head) ? head : null;
        const ref = head.slice(5).trim();
        try {
            const direct = readFileSync(join(gitDir, ref), "utf8").trim();
            if (/^[0-9a-f]{40}$/.test(direct)) return direct;
        } catch {
            // packed refs below
        }
        const packed = readFileSync(join(gitDir, "packed-refs"), "utf8");
        for (const line of packed.split("\n")) {
            const parts = line.trim().split(/\s+/);
            if (parts.length === 2 && parts[1] === ref && /^[0-9a-f]{40}$/.test(parts[0]!)) return parts[0]!;
        }
        return null;
    } catch {
        return null;
    }
}

export function defaultRunId(): string {
    return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

export function validateRunId(runId: string): void {
    if (!/^[A-Za-z0-9._-]+$/.test(runId) || runId === "." || runId === "..") {
        fail(`invalid run id: ${JSON.stringify(runId)}`);
    }
}

// ---------------------------------------------------------------------------
// Local strata client (no retry, model pinned, key from the environment only)
// ---------------------------------------------------------------------------

export async function checkStrataHealth(apiKey: string, model: string): Promise<void> {
    const response = await fetch(`${BASE_URL}/health`, {
        headers: { authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) fail(`strata /health failed with HTTP ${response.status}`);
    const payload = (await response.json()) as { model?: string; loaded?: boolean; service?: string };
    if (payload.service !== "strata") fail(`unexpected /health service: ${payload.service}`);
    if (payload.loaded !== true) fail(`strata reports loaded=${String(payload.loaded)}; expected loaded=true`);
    if (payload.model !== model) fail(`strata model drift: /health=${payload.model}, expected ${model}`);
}

export class SelectionHttpError extends Error {
    constructor(readonly httpStatus: number) {
        super(`selection request failed with HTTP ${httpStatus}`);
        this.name = "SelectionHttpError";
    }
}

export class SelectionResponseError extends Error {
    constructor(
        message: string,
        readonly responseModel: string | null,
        readonly finishReason: string | null,
        readonly partialContent: string | null = null,
        readonly usage: ModelUsage | null = null,
    ) {
        super(message);
        this.name = "SelectionResponseError";
    }
}

export interface ModelReply {
    content: string;
    model: string;
    usage: ModelUsage | null;
    finishReason: string;
}

function usageOf(value: unknown): ModelUsage | null {
    if (typeof value !== "object" || value === null) return null;
    const usage = value as Record<string, unknown>;
    const number = (input: unknown): number | null => (typeof input === "number" ? input : null);
    return {
        promptTokens: number(usage.prompt_tokens),
        completionTokens: number(usage.completion_tokens),
        totalTokens: number(usage.total_tokens),
    };
}

/**
 * One chat completion. Transport failures record only the HTTP status, never
 * the response body: a truncated body is not sanitized, so it is not persisted
 * or printed. A reply that does not finish normally is surfaced with its model
 * and finish reason instead of being silently accepted.
 */
export async function askModel(request: RenderedRequest, model: string, apiKey: string): Promise<ModelReply> {
    const messages: { role: string; content: string }[] = [];
    if (request.system.trim().length > 0) messages.push({ role: "system", content: request.system });
    messages.push({ role: "user", content: request.user });
    const response = await fetch(CHAT_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
            model,
            messages,
            temperature: TEMPERATURE,
            max_tokens: MAX_OUTPUT_TOKENS,
            stream: false,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new SelectionHttpError(response.status);
    let payload: unknown;
    try {
        payload = await response.json();
    } catch {
        throw new SelectionResponseError("selection response is not JSON", null, null);
    }
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        throw new SelectionResponseError("selection response is not a JSON object", null, null);
    }
    const envelope = payload as Record<string, unknown>;
    const responseModel = typeof envelope.model === "string" ? envelope.model : null;
    const choices = envelope.choices;
    const first = Array.isArray(choices) && choices.length > 0 ? choices[0] : null;
    const choice =
        typeof first === "object" && first !== null && !Array.isArray(first)
            ? (first as Record<string, unknown>)
            : null;
    const finishReason = choice !== null && typeof choice.finish_reason === "string" ? choice.finish_reason : null;
    const usage = usageOf(envelope.usage);
    const message = choice?.message;
    const content =
        typeof message === "object" && message !== null ? (message as Record<string, unknown>).content : undefined;
    const partialContent = typeof content === "string" ? content : null;
    if (responseModel !== model) {
        throw new SelectionResponseError(
            `selection response model ${JSON.stringify(responseModel)} does not match ${model}`,
            responseModel,
            finishReason,
            partialContent,
            usage,
        );
    }
    if (content === undefined || typeof content !== "string") {
        throw new SelectionResponseError(
            "response has no choices[0].message.content string",
            responseModel,
            finishReason,
            null,
            usage,
        );
    }
    if (finishReason === null) {
        throw new SelectionResponseError(
            "response has no choices[0].finish_reason string",
            responseModel,
            null,
            content,
            usage,
        );
    }
    if (finishReason !== "stop") {
        throw new SelectionResponseError(
            `selection response did not finish normally: finish_reason=${finishReason}`,
            responseModel,
            finishReason,
            content,
            usage,
        );
    }
    return { content, model: responseModel, usage, finishReason };
}

/**
 * Anthropic-adapter token count. Used only by slice-compare --tokens=count;
 * the number is a same-adapter comparable count, not a runner-exact count.
 */
export async function countTokens(
    apiKey: string,
    model: string,
    text: string,
    system?: string,
): Promise<number> {
    const body: { model: string; messages: { role: string; content: string }[]; system?: string } = {
        model,
        messages: [{ role: "user", content: text }],
    };
    if (system !== undefined && system.trim().length > 0) body.system = system;
    const response = await fetch(COUNT_TOKENS_URL, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
            "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`count_tokens failed with HTTP ${response.status}`);
    const payload = (await response.json()) as { input_tokens?: unknown };
    if (typeof payload.input_tokens !== "number") {
        throw new Error("count_tokens response has no numeric input_tokens");
    }
    return payload.input_tokens;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function selectTopics(
    raw: string,
    passages: readonly GoldPassage[],
    topicsById: ReadonlyMap<string, TopicMapEntry>,
): TopicMapEntry[] {
    const ids = raw.length > 0 ? raw.split(",").map((value) => value.trim()).filter((value) => value.length > 0) : uniqueTopicIds(passages);
    if (ids.length === 0) fail("no topic selected and no gold passages define a default topic");
    const selected: TopicMapEntry[] = [];
    for (const id of ids) {
        if (selected.some((topic) => topic.topic_id === id)) continue;
        const topic = topicsById.get(id);
        if (!topic) fail(`unknown topic id: ${id}`);
        if (!passages.some((passage) => passage.topicId === id)) {
            fail(`topic ${id} has no gold-passage query; the slice prompt needs its queries`);
        }
        selected.push(topic);
    }
    return selected;
}

interface PreparedTopic {
    topic: TopicMapEntry;
    sources: TopicSource[];
    sourcesByPath: Map<string, TopicSource>;
    queries: QueryLine[];
    allowedQueryIds: Set<string>;
    request: RenderedRequest;
}

function prepareTopic(
    topic: TopicMapEntry,
    manifest: SourceManifest,
    passages: readonly GoldPassage[],
    queries: QueriesFile,
    prompt: PromptTemplate,
    granularity: SliceGranularity,
): PreparedTopic {
    const sources = loadTopicSources(topic, manifest);
    const queryLines = goldQueriesForTopic(topic.topic_id, passages, queries);
    const request = renderSliceRequest(
        prompt,
        { topicId: topic.topic_id, title: topic.title, scope: topic.user_question_or_scope },
        queryLines,
        sources,
        granularity,
    );
    return {
        topic,
        sources,
        sourcesByPath: new Map(sources.map((source) => [source.path, source])),
        queries: queryLines,
        allowedQueryIds: new Set(queryLines.map((query) => query.id)),
        request,
    };
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const dryRun = args.includes("--dry-run");
    const model = pathArgument(args, "model", DEFAULT_MODEL);
    const topicsArg = pathArgument(args, "topics", "");
    const runId = pathArgument(args, "run-id", defaultRunId());
    const granularity = parseGranularity(pathArgument(args, "granularity", "h2"));
    validateRunId(runId);
    const startedAt = new Date().toISOString();

    const promptSnapshot = readJsonSnapshot<PromptTemplate>(promptPathFor(granularity));
    const promptErrors = validatePromptTemplate(promptSnapshot.value);
    if (promptErrors.length > 0) fail(`invalid slice prompt: ${promptErrors.join("; ")}`);
    const topicMapSnapshot = readJsonSnapshot<unknown>(TOPIC_MAP_PATH);
    const topics = parseTopicMap(topicMapSnapshot.value);
    const topicsById = new Map(topics.map((topic) => [topic.topic_id, topic]));
    const manifestSnapshot = readJsonSnapshot<unknown>(SOURCE_MANIFEST_PATH);
    const manifest = parseSourceManifest(manifestSnapshot.value);
    const queriesSnapshot = readJsonSnapshot<unknown>(QUERIES_PATH);
    const queries = parseQueries(queriesSnapshot.value);
    const goldSnapshot = readJsonSnapshot<unknown>(GOLD_PASSAGES_PATH);
    const gold = parseGoldPassages(goldSnapshot.value, queries, topics);
    if (gold.errors.length > 0) fail(`invalid gold-passages.json: ${gold.errors.join("; ")}`);

    // Every gold anchor is checked before any model call: the fixture is the
    // fixed target of both arms and must still resolve against the frozen corpus.
    const goldChecks = checkGoldAnchors(gold.passages, manifest);
    if (goldChecks.errors.length > 0) {
        fail(`gold anchors do not resolve: ${goldChecks.errors.join("; ")}`);
    }

    const selected = selectTopics(topicsArg, gold.passages, topicsById);
    const prepared = selected.map((topic) =>
        prepareTopic(topic, manifest, gold.passages, queries, promptSnapshot.value, granularity),
    );
    const totalSources = prepared.reduce((sum, entry) => sum + entry.sources.length, 0);
    const totalBytes = prepared.reduce((sum, entry) => sum + entry.sources.reduce((bytes, source) => bytes + source.bytes, 0), 0);

    if (dryRun) {
        const usableHeadingCount = (source: TopicSource): number =>
            granularity === "fine" ? indexedHeadings(scanHeadings(source.lines)).length : source.h2Count;
        const headingLabel = granularity === "fine" ? "H2/H3/H4 headings" : "H2 headings";
        console.log(
            `[slice-select] dry run: ${model}; granularity ${granularity}; prompt ${promptRelativePathFor(granularity)}; full source text; no model call, no files written`,
        );
        console.log(`[slice-select] wiki root: ${WIKI_ROOT}; HEAD ${readGitHead(WIKI_ROOT) ?? "(unreadable)"}`);
        console.log(`[slice-select] verified sources: ${totalSources} files, ${totalBytes} bytes`);
        for (const entry of prepared) {
            const bytes = entry.sources.reduce((sum, source) => sum + source.bytes, 0);
            const headings = entry.sources.reduce((sum, source) => sum + usableHeadingCount(source), 0);
            console.log(
                `[slice-select] topic ${entry.topic.topic_id}: ${entry.sources.length} sources, ${bytes} bytes, ${headings} ${headingLabel}; request ${entry.request.user.length} chars / ${Buffer.byteLength(entry.request.user, "utf8")} bytes, system ${entry.request.system.length} chars`,
            );
            for (const source of entry.sources) {
                if (usableHeadingCount(source) === 0) {
                    console.log(`[slice-select]   whole-document-only source: ${source.path}`);
                }
            }
        }
        const queryCount = new Set(gold.passages.map((passage) => passage.queryId)).size;
        console.log(
            `[slice-select] gold anchors: ${goldChecks.checks.length}/${gold.passages.length} resolved across ${queryCount} queries`,
        );
        for (const check of goldChecks.checks) {
            const label = check.passage.heading ?? "(whole document)";
            console.log(
                `[slice-select]   ${check.passage.queryId}[${check.passage.anchorIndex}] ${check.passage.source} ${JSON.stringify(label)} L${check.range.startLine}-L${check.range.endLine}`,
            );
        }
        return;
    }

    const apiKey = process.env.STRATA_API_KEY;
    if (!apiKey) fail("STRATA_API_KEY is not set");
    await checkStrataHealth(apiKey, model);
    const runRelativeDir = createFreshRunDir(runId);

    // Pre-run article digests: the comparison can then prove whether the
    // article files changed between the run and report generation.
    const articleSnapshotText = jsonText({
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        entries: snapshotArticleFiles(),
    });
    writeRunArtifact(runRelativeDir, "article-snapshot.json", articleSnapshotText);

    const run: SliceRunRecord = {
        schemaVersion: 2,
        runId,
        status: "running",
        error: null,
        startedAt,
        finishedAt: null,
        mode: "full",
        granularity,
        wikiRoot: WIKI_ROOT,
        wikiHead: readGitHead(WIKI_ROOT),
        model,
        endpoint: CHAT_URL,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        temperature: TEMPERATURE,
        promptPath: promptRelativePathFor(granularity),
        promptSha256: sha256Hex(promptSnapshot.text),
        topicMapPath: "records/pi-recompile/topic-map.json",
        topicMapSha256: sha256Hex(topicMapSnapshot.text),
        sourceManifestPath: "records/pi-recompile/source-manifest.json",
        sourceManifestSha256: sha256Hex(manifestSnapshot.text),
        queriesPath: "fixtures/queries.json",
        queriesSha256: sha256Hex(queriesSnapshot.text),
        goldPassagesPath: "fixtures/gold-passages.json",
        goldPassagesSha256: sha256Hex(goldSnapshot.text),
        goldBlocksPath: null,
        goldBlocksSha256: null,
        blockMapSha256: null,
        segmentationVersion: null,
        selectionLimit: null,
        articleSnapshotPath: "article-snapshot.json",
        articleSnapshotSha256: sha256Hex(articleSnapshotText),
        topics: [],
    };
    writeRunArtifact(runRelativeDir, "run.json", jsonText(run));

    let fatal: string | null = null;
    try {
        for (const entry of prepared) {
            const topicStartedAt = new Date().toISOString();
            const requestSystemSha256 = sha256Hex(entry.request.system);
            const requestUserSha256 = sha256Hex(entry.request.user);
            const requestUserChars = entry.request.user.length;
            const started = Date.now();
            let rawModelOutput = "";
            let usage: ModelUsage | null = null;
            let responseModel: string | null = null;
            let finishReason: string | null = null;
            let requestHttpStatus: number | null = null;
            let requestError: string | null = null;
            let completionError: string | null = null;
            let parseError: string | null = null;
            const errors: SliceError[] = [];
            let slices: ResolvedSlice[] = [];
            let omitted: OmittedSource[] = [];

            try {
                const reply = await askModel(entry.request, model, apiKey);
                rawModelOutput = reply.content;
                usage = reply.usage;
                responseModel = reply.model;
                finishReason = reply.finishReason;
            } catch (error) {
                if (error instanceof SelectionHttpError) {
                    requestHttpStatus = error.httpStatus;
                    requestError = error.message;
                } else if (error instanceof SelectionResponseError) {
                    completionError = error.message;
                    responseModel = error.responseModel;
                    finishReason = error.finishReason;
                    rawModelOutput = error.partialContent ?? "";
                    usage = error.usage;
                } else {
                    requestError = sanitize(messageOf(error));
                }
            }

            if (requestError === null && completionError === null && finishReason === "stop") {
                const parsed = parseSelectionOutput(rawModelOutput);
                if (!parsed.ok) {
                    parseError = `${parsed.code}: ${parsed.message}`;
                } else if (parsed.value.topic_id !== entry.topic.topic_id) {
                    errors.push({
                        index: -1,
                        code: "topic_mismatch",
                        source: null,
                        heading: null,
                        message: `reply topic_id ${JSON.stringify(parsed.value.topic_id)} does not match ${entry.topic.topic_id}`,
                    });
                } else {
                    for (const [index, spec] of parsed.value.slices.entries()) {
                        const resolved = resolveSlice(
                            spec,
                            index,
                            entry.sourcesByPath,
                            entry.allowedQueryIds,
                            granularity,
                        );
                        if ("code" in resolved) errors.push(resolved);
                        else slices.push(resolved);
                    }
                    errors.push(
                        ...checkOmissionCoverage(
                            parsed.value.slices,
                            parsed.value.omitted,
                            entry.sources.map((source) => source.path),
                        ),
                    );
                    omitted = parsed.value.omitted;
                }
            }

            const durationMs = Date.now() - started;
            const status: "resolved" | "error" =
                requestError === null && completionError === null && parseError === null && errors.length === 0
                    ? "resolved"
                    : "error";
            const stored: StoredTopicSelection = {
                schemaVersion: 2,
                topicId: entry.topic.topic_id,
                title: entry.topic.title,
                model,
                endpoint: CHAT_URL,
                startedAt: topicStartedAt,
                durationMs,
                requestSystemSha256,
                requestUserSha256,
                requestUserChars,
                usage,
                responseModel,
                finishReason,
                requestHttpStatus,
                rawModelOutput,
                requestError,
                completionError,
                parseError,
                status,
                slices: slices.map((slice) => ({
                    index: slice.index,
                    source: slice.source,
                    start_heading: slice.start_heading,
                    end_heading: slice.end_heading,
                    whole_document: slice.whole_document,
                    purpose: slice.purpose,
                    evidence_type: slice.evidence_type,
                    query_hints: slice.query_hints,
                    startLine: slice.startLine,
                    endLine: slice.endLine,
                    heading: slice.heading,
                    headingLevel: slice.headingLevel,
                    sliceSha256: slice.sliceSha256,
                    sliceBytes: slice.sliceBytes,
                    sliceRawSha256: slice.sliceRawSha256,
                    sliceRawBytes: slice.sliceRawBytes,
                    sliceRawStartByte: slice.sliceRawStartByte,
                    sliceRawEndByte: slice.sliceRawEndByte,
                    sliceRawMatchesText: slice.sliceRawMatchesText,
                    sourceFileSha256: slice.sourceFileSha256,
                    productionBounds: slice.productionBounds,
                    reconciled: slice.reconciled,
                    reconciliationNotes: slice.reconciliationNotes,
                })),
                omitted,
                errors,
            };
            writeRunArtifact(runRelativeDir, `${entry.topic.topic_id}/slices.json`, jsonText(stored));
            if (status === "resolved") {
                writeRunArtifact(
                    runRelativeDir,
                    `${entry.topic.topic_id}/slices.md`,
                    renderSlicesMarkdown(slices, entry.sourcesByPath),
                );
            }
            run.topics.push({
                topicId: entry.topic.topic_id,
                title: entry.topic.title,
                sourceCount: entry.sources.length,
                sourceBytes: entry.sources.reduce((sum, source) => sum + source.bytes, 0),
                requestSystemSha256,
                requestUserSha256,
                requestUserChars,
                model,
                usage,
                durationMs,
                sliceCount: slices.length,
                errorCount:
                    errors.length +
                    (requestError === null ? 0 : 1) +
                    (completionError === null ? 0 : 1) +
                    (parseError === null ? 0 : 1),
                status,
            });
            console.error(
                `[slice-select] topic ${entry.topic.topic_id}: ${status} (${slices.length} slices, ${errors.length} slice errors)` +
                    (requestError ? ` request error: ${requestError}` : "") +
                    (completionError ? ` completion error: ${completionError}` : "") +
                    (parseError ? ` parse error: ${parseError}` : ""),
            );
        }
    } catch (error) {
        fatal = sanitize(messageOf(error));
        throw error;
    } finally {
        run.finishedAt = new Date().toISOString();
        run.status = fatal === null ? "finished" : "failed";
        run.error = fatal;
        writeRunArtifact(runRelativeDir, "run.json", jsonText(run));
    }
    if (run.topics.some((topic) => topic.status !== "resolved")) process.exitCode = 1;
}

if (import.meta.main) {
    main().catch((error: unknown) => {
        console.error(error instanceof Error ? error.stack ?? error.message : String(error));
        process.exit(1);
    });
}