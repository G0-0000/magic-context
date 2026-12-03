import assert from "node:assert/strict";
import { Database } from "../../shared/sqlite";
import { cosineSimilarity } from "./memory/cosine-similarity";
import { sanitizeFtsQuery } from "./memory/storage-memory-fts";

/** Validated planner output. The pilot supports literal groups only when must_keywords is empty. */
export type WikiHybridPlan = {
    queries: Array<
        | {
              mode: "multiGrep_literal";
              projects: string[];
              categories: string[];
              keywords: string[];
              core_keywords?: string[];
              must_keywords: string[];
          }
        | {
              mode: "grep_fuzzy" | "fileSearch_path";
              projects: string[];
              categories: string[];
              query: string;
          }
    >;
    embedding_queries: string[];
};

export type WikiHybridHit = {
    path: string;
    startByte: number;
    endByte: number;
    text: string;
    /** Null for an exact-priority hit that did not appear in either fusion lane. */
    score: number | null;
};

export type WikiHybridSearchOptions = {
    dbPath: string;
    plan: WikiHybridPlan;
    /** The caller's expected compound wiki_models.model_id, not merely the provider model name. */
    embeddingModelId: string;
    /** One vector for each embedding_queries entry, in the same order. */
    queryVectors: readonly Float32Array[];
    limit: number;
};

const CANDIDATE_LIMIT = 90;
const RESULT_LIMIT = 30;
const LEXICAL_VERSION = "unicode61-cjk-bigram-v1";
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const word = /[\p{L}\p{N}\p{M}]/u;

type Scope = { projects: string[]; categories: string[] } | null;
type Hit = {
    id: number;
    shard_key: string;
    source_path: string;
    byte_start: number;
    byte_end: number;
    project: string;
    category: string | null;
    text: string;
};
type FtsHit = Hit & { bm25: number; rank: number };
type VectorHit = Hit & { cosine: number; rank: number };
type FusedHit = Hit & { score: number };

const hitColumns = `s.id,s.shard_key,s.source_path,s.byte_start,s.byte_end,s.project,s.category,s.text`;
const scopeWhere = (scope: Scope) =>
    scope === null
        ? ""
        : " AND (s.project IN (SELECT value FROM json_each(?)) OR s.category IN (SELECT value FROM json_each(?)))";
const scopeArgs = (scope: Scope) =>
    scope === null ? [] : [JSON.stringify(scope.projects), JSON.stringify(scope.categories)];

function terms(text: string): { lexical: string[]; cjk: string[] } {
    const lexical: string[] = [];
    const bigrams: string[] = [];
    let run: string[] = [];
    let kind: "word" | "cjk" | null = null;
    const flush = () => {
        if (kind === "word") lexical.push(run.join(""));
        if (kind === "cjk") {
            if (run.length === 1) bigrams.push(run[0]!);
            else for (let i = 0; i + 1 < run.length; i++) bigrams.push(run[i]! + run[i + 1]!);
        }
        run = [];
        kind = null;
    };
    for (const ch of text) {
        const next = cjk.test(ch) ? "cjk" : word.test(ch) ? "word" : null;
        if (next !== kind) flush();
        if (next) {
            kind = next;
            run.push(ch);
        }
    }
    flush();
    return { lexical, cjk: bigrams };
}

function ftsExpression(keywords: string[], coreKeywords: string[]): string {
    const core = new Set(coreKeywords.map((keyword) => keyword.toLowerCase()));
    const seenCore = new Set<string>();
    const all = [
        ...new Set(
            keywords.flatMap((keyword) => {
                const processed = terms(keyword);
                const parts = [...processed.lexical, ...processed.cjk];
                const identity = keyword.toLowerCase();
                if (!core.has(identity)) return parts;
                if (seenCore.has(identity)) return [];
                seenCore.add(identity);
                if (
                    !parts.length ||
                    (processed.lexical.length && processed.cjk.length) ||
                    (parts.length === 1 && keyword.trim() !== parts[0])
                ) return [];
                return [parts.join(" ")];
            }),
        ),
    ];
    return all
        .slice(0, 512)
        .map((term) =>
            term.includes(" ") ? `"${term.replace(/"/g, '""')}"` : sanitizeFtsQuery(term),
        )
        .join(" OR ");
}

function planInput(plan: WikiHybridPlan) {
    const literal = plan.queries.filter((group) => group.mode === "multiGrep_literal");
    assert(literal.every((group) => group.must_keywords.length === 0), "Wiki pilot does not support must_keywords");
    const keywords = [...new Set(literal.flatMap((group) => group.keywords))];
    assert(keywords.length, "Wiki pilot plan has no literal keywords");
    const projects = [...new Set(plan.queries.flatMap((group) => group.projects))];
    const categories = [...new Set(plan.queries.flatMap((group) => group.categories))];
    const seen = new Set<string>();
    const core = literal.flatMap((group) => group.core_keywords ?? []).filter((term) => {
        const key = term.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const exactOnly = core.length > 0 && literal.length === plan.queries.length && literal.every((group) => {
        const cores = new Set((group.core_keywords ?? []).map((term) => term.toLowerCase()));
        return group.keywords.every((term) => cores.has(term.toLowerCase()));
    });
    const scope: Scope = projects.length || categories.length ? { projects, categories } : null;
    return { keywords, core, exactOnly, scope };
}

function searchFts(db: Database, expression: string, scope: Scope): FtsHit[] {
    if (!expression) return [];
    const sql = `SELECT ${hitColumns},bm25(wiki_fts) AS bm25 FROM wiki_fts
      JOIN wiki_shards s ON s.id=wiki_fts.rowid WHERE wiki_fts MATCH ?${scopeWhere(scope)}
      ORDER BY bm25(wiki_fts),s.shard_key LIMIT ?`;
    const rows = db.prepare(sql).all(expression, ...scopeArgs(scope), CANDIDATE_LIMIT) as Array<
        Hit & { bm25: number }
    >;
    return rows.map((row, rank) => ({ ...row, rank }));
}

function mergeFts(global: FtsHit[], scoped: FtsHit[]): FtsHit[] {
    const byKey = new Map<string, FtsHit>();
    for (const hit of [...global, ...scoped]) byKey.set(hit.shard_key, hit);
    return [...byKey.values()]
        .sort((a, b) => a.bm25 - b.bm25 || compareKeys(a.shard_key, b.shard_key))
        .map((hit, rank) => ({ ...hit, rank }));
}

function searchCoreTerm(db: Database, term: string): Hit[] {
    assert(term.length > 0, "Wiki core term must be nonempty");
    const phrase = /^[A-Za-z0-9]+(?: +[A-Za-z0-9]+)*$/.test(term);
    const sql = phrase
        ? `SELECT ${hitColumns} FROM wiki_fts JOIN wiki_shards s ON s.id=wiki_fts.rowid
           WHERE wiki_fts MATCH ? ORDER BY bm25(wiki_fts),s.shard_key`
        : `SELECT ${hitColumns} FROM wiki_shards s WHERE instr(lower(s.text),lower(?))>0 ORDER BY s.shard_key`;
    const asciiLower = (text: string) => text.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
    const needle = asciiLower(term);
    const identifier = /[A-Za-z0-9_]/;
    const hits: Hit[] = [];
    for (const row of db.prepare(sql).iterate(phrase ? `"${term}"` : term) as Iterable<Hit>) {
        const text = asciiLower(row.text);
        let position = text.indexOf(needle);
        while (position !== -1) {
            const end = position + needle.length;
            if (
                (!identifier.test(term[0]!) || position === 0 || !identifier.test(text[position - 1]!)) &&
                (!identifier.test(term[term.length - 1]!) || end === text.length || !identifier.test(text[end]!))
            ) {
                hits.push(row);
                break;
            }
            position = text.indexOf(needle, position + 1);
        }
        if (hits.length === CANDIDATE_LIMIT) break;
    }
    return hits;
}

function compareKeys(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function worse(a: VectorHit, b: VectorHit): boolean {
    return a.cosine < b.cosine || (a.cosine === b.cosine && a.shard_key > b.shard_key);
}

class TopVectors {
    private heap: VectorHit[] = [];

    add(item: VectorHit): void {
        const h = this.heap;
        if (h.length < CANDIDATE_LIMIT) {
            h.push(item);
            let i = h.length - 1;
            while (i > 0) {
                const p = Math.floor((i - 1) / 2);
                if (!worse(h[i]!, h[p]!)) break;
                [h[i], h[p]] = [h[p]!, h[i]!];
                i = p;
            }
        } else if (worse(h[0]!, item)) {
            h[0] = item;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1;
                const r = l + 1;
                if (l >= h.length) break;
                const child = r < h.length && worse(h[r]!, h[l]!) ? r : l;
                if (!worse(h[child]!, h[i]!)) break;
                [h[i], h[child]] = [h[child]!, h[i]!];
                i = child;
            }
        }
    }

    ordered(): VectorHit[] {
        return [...this.heap]
            .sort((a, b) => b.cosine - a.cosine || compareKeys(a.shard_key, b.shard_key))
            .map((hit, rank) => ({ ...hit, rank }));
    }
}

function scanVectors(db: Database, modelId: string, query: Float32Array): VectorHit[] {
    const top = new TopVectors();
    const sql = `SELECT ${hitColumns},e.dimensions,e.embedding FROM wiki_embeddings e
      JOIN wiki_shards s ON s.id=e.shard_id WHERE e.model_id=? ORDER BY s.id`;
    for (const row of db.prepare(sql).iterate(modelId) as Iterable<
        Hit & { dimensions: number; embedding: Uint8Array }
    >) {
        assert.equal(row.dimensions, query.length, "Wiki query/document embedding dimensions differ");
        const bytes = new Uint8Array(row.embedding);
        assert.equal(bytes.byteLength, row.dimensions * 4, "Invalid Wiki embedding bytes");
        const copy = bytes.slice();
        const vector = new Float32Array(copy.buffer, copy.byteOffset, row.dimensions);
        const raw = cosineSimilarity(query, vector);
        assert(Number.isFinite(raw), "Non-finite Wiki embedding cosine");
        const cosine = Math.min(1, Math.max(0, raw));
        if (cosine <= 0) continue;
        const { embedding: _embedding, dimensions: _dimensions, ...hit } = row;
        top.add({ ...hit, cosine, rank: -1 });
    }
    return top.ordered();
}

function mergeVectors(lanes: VectorHit[][]): VectorHit[] {
    const byKey = new Map<string, VectorHit>();
    for (const lane of lanes) for (const hit of lane) {
        const previous = byKey.get(hit.shard_key);
        if (!previous || hit.cosine > previous.cosine) byKey.set(hit.shard_key, hit);
    }
    const top = new TopVectors();
    for (const hit of byKey.values()) top.add(hit);
    return top.ordered();
}

function fuse(fts: FtsHit[], vector: VectorHit[]): FusedHit[] {
    const byKey = new Map<string, { hit: Hit; lexical: FtsHit | null; semantic: VectorHit | null }>();
    for (const hit of fts) byKey.set(hit.shard_key, { hit, lexical: hit, semantic: null });
    for (const hit of vector) {
        const old = byKey.get(hit.shard_key);
        if (old) old.semantic = hit;
        else byKey.set(hit.shard_key, { hit, lexical: null, semantic: hit });
    }
    return [...byKey.values()]
        .map(({ hit, lexical, semantic }) => {
            const l = lexical === null ? null : 1 / (lexical.rank + 1);
            const s = semantic === null ? null : semantic.cosine;
            const score = l !== null && s !== null ? Math.max(0.7 * s + 0.3 * l, 0.8 * s) : 0.8 * (l ?? s!);
            return { ...hit, score };
        })
        .sort((a, b) => b.score - a.score || compareKeys(a.shard_key, b.shard_key));
}

function selectCoreResults(ordered: FusedHit[], lanes: Hit[][], exactOnly: boolean): Array<Hit | FusedHit> {
    if (!lanes.length) return ordered.slice(0, RESULT_LIMIT);
    const regular = new Map(ordered.map((hit) => [hit.shard_key, hit]));
    const results: Array<Hit | FusedHit> = [];
    const seen = new Set<string>();
    const add = (hit: Hit) => {
        if (results.length >= RESULT_LIMIT || seen.has(hit.shard_key)) return;
        seen.add(hit.shard_key);
        results.push(regular.get(hit.shard_key) ?? hit);
    };
    if (exactOnly) {
        const positions = lanes.map(() => 0);
        while (results.length < RESULT_LIMIT) {
            let advanced = false;
            lanes.forEach((lane, i) => {
                while (positions[i]! < lane.length && seen.has(lane[positions[i]!]!.shard_key)) positions[i]!++;
                if (positions[i]! < lane.length) {
                    add(lane[positions[i]!]!);
                    positions[i]!++;
                    advanced = true;
                }
            });
            if (!advanced) break;
        }
    } else {
        for (const lane of lanes) {
            if (lane.some((hit) => seen.has(hit.shard_key))) continue;
            if (lane.length) add(lane[0]!);
        }
    }
    for (const hit of ordered) add(hit);
    return results;
}

/**
 * Reads the standalone pilot index. The persisted compound model_id and dimensions
 * verify the caller's declared identity, not the actual origin of supplied vectors:
 * the database does not independently store the provider and input recipe.
 */
export function searchWikiHybrid({
    dbPath,
    plan,
    embeddingModelId,
    queryVectors,
    limit,
}: WikiHybridSearchOptions): WikiHybridHit[] {
    assert(dbPath.length > 0 && dbPath !== ":memory:", "Wiki database path must name a file");
    assert(embeddingModelId.length > 0, "Wiki embedding model identity is required");
    assert(Number.isSafeInteger(limit) && limit >= 0, "Invalid Wiki result limit");
    assert(
        Array.isArray(plan.embedding_queries) &&
            plan.embedding_queries.length >= 1 &&
            plan.embedding_queries.length <= 2 &&
            plan.embedding_queries.every((text) => typeof text === "string" && text.length > 0 && text.trim() === text),
        "Invalid Wiki embedding_queries",
    );
    assert.equal(queryVectors.length, plan.embedding_queries.length, "Wiki query vector count differs from plan");
    assert(
        queryVectors.every((vector) => vector instanceof Float32Array && vector.length > 0 && [...vector].every(Number.isFinite)),
        "Invalid Wiki query vector",
    );
    const input = planInput(plan);
    const options = { readonly: true, fileMustExist: true, create: false };
    const db = new Database(dbPath, options);
    try {
        db.exec("PRAGMA query_only=ON");
        assert.equal((db.prepare("PRAGMA query_only").get() as { query_only: number }).query_only, 1);
        const metadata = db.prepare("SELECT value FROM metadata WHERE key=?");
        const value = (key: string) => (metadata.get(key) as { value: string } | undefined)?.value;
        assert.equal(value("schema_version"), "1", "Incompatible Wiki database schema version");
        assert.equal(value("lexical_version"), LEXICAL_VERSION, "Incompatible Wiki lexical version");
        assert(value("snapshot"), "Wiki database snapshot is missing");
        const model = db.prepare("SELECT dimensions FROM wiki_models WHERE model_id=?").get(embeddingModelId) as
            | { dimensions: number }
            | undefined;
        assert(model, "Wiki embedding model identity does not match the database");
        assert(Number.isSafeInteger(model.dimensions) && model.dimensions > 0, "Invalid Wiki model dimensions");
        assert(queryVectors.every((vector) => vector.length === model.dimensions), "Wiki query/document embedding dimensions differ");
        const shards = (db.prepare("SELECT count(*) AS n FROM wiki_shards").get() as { n: number }).n;
        const vectors = (db.prepare("SELECT count(*) AS n FROM wiki_embeddings WHERE model_id=?").get(embeddingModelId) as { n: number }).n;
        const invalid = (db.prepare(`SELECT count(*) AS n FROM wiki_embeddings e
          LEFT JOIN wiki_shards s ON s.id=e.shard_id WHERE e.model_id=? AND
          (s.id IS NULL OR e.content_sha256 IS NOT s.content_sha256 OR e.dimensions IS NOT ?
           OR typeof(e.embedding)<>'blob' OR length(e.embedding)<>e.dimensions*4)`).get(embeddingModelId, model.dimensions) as { n: number }).n;
        assert(vectors === shards && invalid === 0, "Wiki embeddings are incomplete, stale or incompatible");
        // Probe MATCH even when the planner's terms cannot be represented in FTS.
        db.prepare("SELECT rowid FROM wiki_fts WHERE wiki_fts MATCH ? LIMIT 1").all('"__mc_wiki_probe__"');
        const expression = ftsExpression(input.keywords, input.core);
        const fts = mergeFts(searchFts(db, expression, null), input.scope ? searchFts(db, expression, input.scope) : []);
        const core = input.core.map((term) => searchCoreTerm(db, term));
        const vector = mergeVectors(queryVectors.map((query) => scanVectors(db, embeddingModelId, query)));
        return selectCoreResults(fuse(fts, vector), core, input.exactOnly)
            .slice(0, Math.min(limit, RESULT_LIMIT))
            .map((hit) => ({
                path: hit.source_path,
                startByte: hit.byte_start,
                endByte: hit.byte_end,
                text: hit.text,
                score: "score" in hit ? hit.score : null,
            }));
    } finally {
        db.close();
    }
}
