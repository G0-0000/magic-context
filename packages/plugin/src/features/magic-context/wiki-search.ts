import type { EmbeddingProvider } from "./memory/embedding-provider";
import { planWikiHybrid, type PlanValidation, type WikiHybridPlannerOptions } from "./wiki-hybrid-planner";
import { searchWikiHybrid, type WikiHybridHit } from "./wiki-hybrid-search";

export type WikiSearchErrorReason = "aborted" | "planner_failed" | "embedding_failed";
export type WikiDiagnosticReason = Exclude<WikiSearchErrorReason, "aborted"> | "search_failed";

export class WikiSearchError extends Error {
    constructor(
        readonly reason: WikiSearchErrorReason,
        message: string,
        readonly validation?: PlanValidation,
    ) {
        super(message);
        this.name = "WikiSearchError";
    }
}

export function wikiDiagnosticReason(error: unknown): WikiDiagnosticReason | null {
    if (error instanceof WikiSearchError) return error.reason === "aborted" ? null : error.reason;
    return "search_failed";
}

/** Still used by the section reader until the caller switches to byte-range hits. */
export interface WikiMatchRange { start: number; end: number }
export function byteOffsetToCodePointIndex(text: string, byteOffset: number): number {
    const target = Math.max(0, byteOffset);
    let bytes = 0;
    let index = 0;
    for (const point of text) {
        const nextBytes = bytes + Buffer.byteLength(point, "utf8");
        if (nextBytes > target) return index;
        bytes = nextBytes;
        index++;
    }
    return index;
}

export type WikiCorpusHit = WikiHybridHit;
export interface WikiCorpusSearchOptions {
    query: string;
    planner: Omit<WikiHybridPlannerOptions, "query">;
    dbPath: string;
    embeddingModelId: string;
    /** Bound existing provider function; invoked once per ordered planner query with purpose `query`. */
    embed: EmbeddingProvider["embed"];
    limit: number;
    signal?: AbortSignal;
}
export interface WikiCorpusSearchPage {
    hits: WikiCorpusHit[];
    /** True when the selected page reaches its bound and may omit further results. */
    partial: boolean;
    planner: PlanValidation;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) throw new WikiSearchError("aborted", "wiki search aborted by caller");
}

/** Direct replacement: restore one plan, embed its queries, then search the read-only index. */
export async function searchWikiCorpus(options: WikiCorpusSearchOptions): Promise<WikiCorpusSearchPage> {
    throwIfAborted(options.signal);
    const planned = await planWikiHybrid({ ...options.planner, query: options.query });
    throwIfAborted(options.signal);
    if (!planned.valid) throw new WikiSearchError("planner_failed", planned.validation.error ?? "Wiki planner failed", planned.validation);
    const queryVectors: Float32Array[] = [];
    for (const query of planned.plan.embedding_queries) {
        let vector: Float32Array | null;
        try {
            vector = await options.embed(query, options.signal, "query");
        } catch {
            throwIfAborted(options.signal);
            throw new WikiSearchError("embedding_failed", "Wiki query embedding failed");
        }
        throwIfAborted(options.signal);
        if (vector === null) throw new WikiSearchError("embedding_failed", "Wiki query embedding failed");
        queryVectors.push(vector);
    }
    const hits = searchWikiHybrid({
        dbPath: options.dbPath,
        plan: planned.plan,
        embeddingModelId: options.embeddingModelId,
        queryVectors,
        limit: options.limit,
    });
    throwIfAborted(options.signal);
    return {
        hits,
        partial: hits.length > 0 && hits.length === Math.min(options.limit, 30),
        planner: planned.validation,
    };
}
