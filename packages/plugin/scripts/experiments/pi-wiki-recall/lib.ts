/**
 * Pure helpers for the standalone Pi wiki recall experiment.
 *
 * Everything here is offline: no filesystem, no network, no database, no
 * Magic Context or retrieval-backend imports. The two runner scripts own I/O;
 * this module owns the normalisation and ranking rules both arms share.
 */
import { createHash } from "node:crypto";

/** sha256 of UTF-8 text; used for source digests, not for indexing. */
export function sha256Hex(text: string): string {
    return createHash("sha256").update(text, "utf8").digest("hex");
}

/** One candidate document in the frozen snapshot. */
export interface CandidateFile {
    slug: string;
    path: string;
    origin: "seed" | "linked";
    /** Seed slugs whose body links to this document, for an `origin: "linked"` candidate. */
    linkedFrom: string[];
    sha256: string;
    bytes: number;
    mtimeMs: number;
}

/** Scope policy fixed by the experiment contract. */
export interface CandidatesPolicy {
    seedRoots: readonly string[];
    excludePrefixes: readonly string[];
    /** Slug exclusions that also apply to linked candidates; empty for the current scope. */
    excludeSlugs: readonly string[];
    /** Human-readable note: only `queries.json` extraCandidates may enter as linked documents. */
    linked: string;
}

export interface ExcludedCandidate {
    slug: string;
    reason: string;
}

export interface CandidatesIndex {
    schemaVersion: number;
    builtAt: string;
    wikiRoot: string;
    gitHead: string;
    policy: CandidatesPolicy;
    candidates: CandidateFile[];
    excluded: ExcludedCandidate[];
}

export interface SummaryEntry {
    summary: string;
    sourceSha256: string;
}

export interface SummariesIndex {
    schemaVersion: number;
    model: string;
    endpoint: string;
    promptSha256: string;
    compilePromptPath?: string;
    generatedAt: string;
    entries: Record<string, SummaryEntry>;
}

export const QUERY_KINDS = ["single", "multi", "cross"] as const;
export type QueryKind = (typeof QUERY_KINDS)[number];

export interface QueryFixture {
    id: string;
    kind: QueryKind;
    query: string;
    gold: string[];
    extraCandidates?: string[];
}

export interface QueriesFile {
    schemaVersion: number;
    queries: QueryFixture[];
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Normalise a root-relative wiki path or link target to a slug: drop a query
 * string or fragment, one leading `./`, a trailing `.md`, and lowercase. Returns null for absolute URLs, site-absolute paths and parent
 * escapes.
 */
export function normalizeSlug(raw: string): string | null {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return null;
    if (SCHEME.test(trimmed)) return null;
    if (trimmed.startsWith("/") || trimmed.startsWith("../") || trimmed.startsWith("..\\")) {
        return null;
    }
    const withoutSuffix = trimmed.split(/[?#]/, 1)[0];
    const relative = withoutSuffix.replace(/^\.\//, "");
    if (relative.length === 0 || relative.endsWith("/")) return null;
    const withoutExtension = relative.replace(/\.md$/i, "");
    if (withoutExtension.length === 0) return null;
    return withoutExtension.toLowerCase();
}

/**
 * The fixed exclusion policy, applied identically to seed files and to
 * `extraCandidates`: a path under an excluded prefix, or an excluded slug.
 * Extra candidates must not slip in through the link door.
 */
export function isExcludedPath(rawPath: string, policy: CandidatesPolicy): boolean {
    const path = rawPath.replace(/^\.\//, "");
    if (policy.excludePrefixes.some((prefix) => path.startsWith(prefix))) return true;
    const slug = normalizeSlug(path);
    if (slug === null) return false;
    return policy.excludeSlugs.some((entry) => entry.toLowerCase() === slug);
}

/**
 * Keep only root-relative Markdown files directly inside one of the seed roots,
 * minus the fixed exclusion list. A seed root is a directory, never recursive:
 * `plugin/pi/aft/**` and `agent/pi/docs/**` fall out because their own
 * directory is not a root.
 */
export function scopeSeedPaths(paths: readonly string[], policy: CandidatesPolicy): string[] {
    const kept: string[] = [];
    for (const raw of paths) {
        const path = raw.replace(/^\.\//, "");
        if (!/\.md$/i.test(path)) continue;
        if (isExcludedPath(path, policy)) continue;
        const separator = path.lastIndexOf("/");
        if (separator < 0) continue;
        const directory = path.slice(0, separator);
        if (!policy.seedRoots.includes(directory)) continue;
        kept.push(path);
    }
    return kept.sort();
}

/**
 * The shared summary validation for new, reused and loaded entries: a usable
 * summary is non-empty after trimming and is exactly one line.
 */
export function isValidSummaryLine(value: string): boolean {
    const trimmed = value.trim();
    return trimmed.length > 0 && !/[\r\n]/.test(trimmed);
}

/**
 * The Magic Context keyword arm returns line-level hits. Document ranking is
 * first-hit order per slug: normalise each hit path, keep only candidate slugs,
 * and deduplicate in first-appearance order. No similarity score is invented.
 */
export function rankMcHits(
    hits: readonly { path: string }[],
    candidateSlugs: ReadonlySet<string>,
): string[] {
    const ranked: string[] = [];
    const seen = new Set<string>();
    for (const hit of hits) {
        const slug = normalizeSlug(hit.path);
        if (slug === null || !candidateSlugs.has(slug) || seen.has(slug)) continue;
        seen.add(slug);
        ranked.push(slug);
    }
    return ranked;
}

export interface ParsedSelection {
    slugs: string[];
    invalid: string[];
}

const INVALID_PREVIEW_CHARS = 120;

function preview(value: string): string {
    return value.length > INVALID_PREVIEW_CHARS
        ? `${value.slice(0, INVALID_PREVIEW_CHARS)}…`
        : value;
}

/**
 * Parse the selection arm's reply: a JSON array of slug strings, optionally
 * wrapped in one Markdown fence. Unknown, duplicate or non-string items never
 * reach the ranking; unknown/non-string items are recorded and duplicate slugs
 * are silently deduplicated. The list is cut to `limit` after deduplication,
 * preserving model order.
 */
export function parseSelection(
    raw: string,
    candidateSlugs: ReadonlySet<string>,
    limit = 5,
): ParsedSelection {
    const unfenced = raw
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");
    let parsed: unknown;
    try {
        parsed = JSON.parse(unfenced);
    } catch {
        return { slugs: [], invalid: [preview(raw.trim())] };
    }
    if (!Array.isArray(parsed)) return { slugs: [], invalid: [preview(raw.trim())] };
    const slugs: string[] = [];
    const invalid: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
        if (typeof item !== "string") {
            invalid.push(preview(JSON.stringify(item) ?? String(item)));
            continue;
        }
        const slug = item.trim().toLowerCase();
        if (!candidateSlugs.has(slug)) {
            invalid.push(preview(slug));
            continue;
        }
        if (seen.has(slug)) continue;
        seen.add(slug);
        slugs.push(slug);
    }
    return { slugs: slugs.slice(0, limit), invalid };
}

export interface QueryMetrics {
    "recall@1": number;
    "recall@3": number;
    "recall@5": number;
    mrr: number;
    /** Per query: 0/1. Aggregated: mean over answered multi-gold queries only, or null when none. */
    "complete@5": number | null;
}

/** Document-level recall of the gold set at cut `k`. */
export function recallAtK(
    ranked: readonly string[],
    gold: ReadonlySet<string>,
    k: number,
): number {
    if (gold.size === 0) return 0;
    let found = 0;
    for (const slug of ranked.slice(0, k)) if (gold.has(slug)) found++;
    return found / gold.size;
}

/** Reciprocal rank of the first gold document. */
export function mrr(ranked: readonly string[], gold: ReadonlySet<string>): number {
    if (gold.size === 0) return 0;
    const index = ranked.findIndex((slug) => gold.has(slug));
    return index < 0 ? 0 : 1 / (index + 1);
}

/** 1 when every gold document is inside the top `k`, else 0. */
export function completeAtK(
    ranked: readonly string[],
    gold: ReadonlySet<string>,
    k: number,
): number {
    if (gold.size === 0) return 0;
    const top = new Set(ranked.slice(0, k));
    for (const slug of gold) if (!top.has(slug)) return 0;
    return 1;
}

export function computeMetrics(ranked: readonly string[], gold: ReadonlySet<string>): QueryMetrics {
    return {
        "recall@1": recallAtK(ranked, gold, 1),
        "recall@3": recallAtK(ranked, gold, 3),
        "recall@5": recallAtK(ranked, gold, 5),
        mrr: mrr(ranked, gold),
        "complete@5": completeAtK(ranked, gold, 5),
    };
}

/**
 * Mean of each metric over the queries an arm answered without error.
 * `complete@5` is meaningful only when there are several required documents to
 * complete, so its mean covers answered multi-gold queries only (null if none).
 */
export function aggregateMetrics(
    perQuery: readonly { ranked: readonly string[]; gold: ReadonlySet<string> }[],
): QueryMetrics | null {
    if (perQuery.length === 0) return null;
    const totals = { "recall@1": 0, "recall@3": 0, "recall@5": 0, mrr: 0, complete: 0 };
    let multiGold = 0;
    for (const entry of perQuery) {
        const metrics = computeMetrics(entry.ranked, entry.gold);
        totals["recall@1"] += metrics["recall@1"];
        totals["recall@3"] += metrics["recall@3"];
        totals["recall@5"] += metrics["recall@5"];
        totals.mrr += metrics.mrr;
        if (entry.gold.size > 1) {
            multiGold += 1;
            totals.complete += metrics["complete@5"] ?? 0;
        }
    }
    const n = perQuery.length;
    return {
        "recall@1": totals["recall@1"] / n,
        "recall@3": totals["recall@3"] / n,
        "recall@5": totals["recall@5"] / n,
        mrr: totals.mrr / n,
        "complete@5": multiGold === 0 ? null : totals.complete / multiGold,
    };
}