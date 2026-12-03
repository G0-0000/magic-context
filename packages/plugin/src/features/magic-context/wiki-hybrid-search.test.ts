import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "../../shared/sqlite";
import { withTestTempDir } from "../../shared/test-temp-dir";
import { searchWikiHybrid, type WikiHybridPlan } from "./wiki-hybrid-search";

const modelId = "embedding-provider:fixture:wiki-input:fixture";
const vector = (...values: number[]) => new Float32Array(values);

type FixtureShard = {
    key: string;
    text: string;
    lexical: string;
    cjk?: string;
    project?: string;
    category?: string | null;
    embedding: number[];
};

function fixture(path: string, shards: FixtureShard[]): void {
    const db = new Database(path);
    try {
        db.exec(`
          CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE wiki_shards (
            id INTEGER PRIMARY KEY, shard_key TEXT NOT NULL UNIQUE, source_path TEXT NOT NULL,
            byte_start INTEGER NOT NULL, byte_end INTEGER NOT NULL, project TEXT NOT NULL, category TEXT,
            text TEXT NOT NULL, content_sha256 TEXT NOT NULL, source_sha256 TEXT NOT NULL,
            source_hash_kind TEXT NOT NULL DEFAULT 'jsonl_reassembled', jsonl_sha256 TEXT NOT NULL,
            lexical_terms TEXT NOT NULL, cjk_terms TEXT NOT NULL,
            CHECK(byte_start>=0 AND byte_end>byte_start), UNIQUE(source_path,byte_start,byte_end)
          );
          CREATE VIRTUAL TABLE wiki_fts USING fts5(lexical_terms,cjk_terms,content='wiki_shards',content_rowid='id',tokenize='unicode61');
          CREATE TABLE wiki_models (model_id TEXT PRIMARY KEY, dimensions INTEGER NOT NULL CHECK(dimensions>0));
          CREATE TABLE wiki_embeddings (
            shard_id INTEGER NOT NULL REFERENCES wiki_shards(id), model_id TEXT NOT NULL REFERENCES wiki_models(model_id),
            content_sha256 TEXT NOT NULL, dimensions INTEGER NOT NULL CHECK(dimensions>0), embedding BLOB NOT NULL,
            input_metadata TEXT NOT NULL, PRIMARY KEY(shard_id,model_id), CHECK(length(embedding)=dimensions*4)
          );
          INSERT INTO metadata VALUES ('snapshot','fixture'),('schema_version','1'),('lexical_version','unicode61-cjk-bigram-v1');
        `);
        db.prepare("INSERT INTO wiki_models VALUES (?,?)").run(modelId, 2);
        const insertShard = db.prepare(`INSERT INTO wiki_shards
          (id,shard_key,source_path,byte_start,byte_end,project,category,text,content_sha256,source_sha256,jsonl_sha256,lexical_terms,cjk_terms)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        const insertFts = db.prepare("INSERT INTO wiki_fts(rowid,lexical_terms,cjk_terms) VALUES (?,?,?)");
        const insertVector = db.prepare("INSERT INTO wiki_embeddings VALUES (?,?,?,?,?,?)");
        db.transaction(() => {
            shards.forEach((shard, index) => {
                const id = index + 1;
                const hash = `hash-${shard.key}`;
                const start = 17;
                insertShard.run(id, shard.key, `${shard.key}.md`, start, start + Buffer.byteLength(shard.text),
                    shard.project ?? "outside", shard.category ?? null, shard.text, hash, "source", "jsonl", shard.lexical, shard.cjk ?? "");
                insertFts.run(id, shard.lexical, shard.cjk ?? "");
                insertVector.run(id, modelId, hash, shard.embedding.length, Buffer.from(vector(...shard.embedding).buffer), "{}");
            });
        })();
    } finally {
        db.close();
    }
}

function plan(keywords: string[], core: string[] = [], projects: string[] = []): WikiHybridPlan {
    return {
        queries: [{ mode: "multiGrep_literal", projects, categories: [], keywords, core_keywords: core, must_keywords: [] }],
        embedding_queries: ["first"],
    };
}

function search(dbPath: string, input: WikiHybridPlan, queryVectors: Float32Array[], limit = 30) {
    return searchWikiHybrid({ dbPath, plan: input, embeddingModelId: modelId, queryVectors, limit });
}

describe("Wiki hybrid query", () => {
    it("requires the complete core phrase, preserving full text and byte provenance", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const dbPath = join(dir, "wiki.db");
            const text = "Blue Dragon：源文档\n完整内容";
            fixture(dbPath, [
                { key: "exact", text, lexical: "Blue Dragon", cjk: "源文 文档 完整 内容", embedding: [0, 0] },
                { key: "tokens", text: "Blue forest Dragon", lexical: "Blue forest Dragon", embedding: [0, 0] },
            ]);
            const before = readFileSync(dbPath);
            expect(search(dbPath, plan(["Blue Dragon"], ["Blue Dragon"]), [vector(0, 0)])).toEqual([
                { path: "exact.md", startByte: 17, endByte: 17 + Buffer.byteLength(text), text, score: 0.8 },
            ]);
            expect(readFileSync(dbPath)).toEqual(before);
        });
    });

    it("retains global lexical and round-robin core results outside the advisory scope", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath, [
                { key: "a", text: "Alpha Beta", lexical: "Alpha Beta", embedding: [0, 0] },
                { key: "b", text: "Alpha other", lexical: "Alpha other", embedding: [0, 0] },
                { key: "c", text: "Beta other", lexical: "Beta other", embedding: [0, 0] },
            ]);
            const input = plan(["Alpha", "Beta"], ["Alpha", "Beta"], ["not-the-project"]);
            expect(search(dbPath, input, [vector(0, 0)]).map((hit) => hit.path)).toEqual([
                "a.md", "c.md", "b.md",
            ]);
        });
    });

    it("merges two global vector lanes by best cosine with deterministic ties and no duplicate shards", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath, [
                { key: "a", text: "outside one", lexical: "outside one", embedding: [0, 1] },
                { key: "b", text: "outside two", lexical: "outside two", embedding: [1, 0] },
                { key: "c", text: "inside 三", lexical: "inside", cjk: "三", project: "inside", embedding: [0.6, 0.8] },
            ]);
            const input = plan(["unmatched"], [], ["inside"]);
            input.embedding_queries = ["first", "second"];
            const hits = search(dbPath, input, [vector(1, 0), vector(0, 1)]);
            expect(hits.map((hit) => hit.path)).toEqual(["a.md", "b.md", "c.md"]);
            expect(hits[0]!.score).toBeCloseTo(0.8);
            expect(hits[1]!.score).toBeCloseTo(0.8);
            expect(hits[2]!.score).toBeCloseTo(0.64);
            expect(search(dbPath, input, [vector(0, 1), vector(1, 0)])).toEqual(hits);
            expect(search(dbPath, input, [vector(1, 0), vector(0, 1)], 2)).toEqual(hits.slice(0, 2));
        });
    });

    it("keeps at most 30 results when more than 90 vector candidates tie", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath, Array.from({ length: 95 }, (_, i) => ({
                key: String(i).padStart(3, "0"), text: "body", lexical: "body",
                embedding: i === 94 ? [0, 1] : [1, 0],
            })));
            const input = plan(["unmatched"]);
            input.embedding_queries = ["first", "second"];
            const hits = search(dbPath, input, [vector(1, 0), vector(0, 1)], 100);
            expect(hits.map((hit) => hit.path)).toEqual(
                Array.from({ length: 30 }, (_, i) => `${String(i).padStart(3, "0")}.md`),
            );
        });
    });

    it("keeps exact-only priority hits without a fusion score ahead of scored hits", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath, [
                { key: "exact", text: "C++ guide", lexical: "C guide", embedding: [0, 0] },
                { key: "semantic", text: "other", lexical: "other", embedding: [1, 0] },
            ]);
            const hits = search(dbPath, plan(["C++"], ["C++"]), [vector(1, 0)]);
            expect(hits.map((hit) => [hit.path, hit.score])).toEqual([["exact.md", null], ["semantic.md", 0.8]]);
        });
    });

    it("preserves the dual-hit score floor", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath, ["a", "b", "c", "d", "e"].map((key) => ({
                key, text: "common", lexical: "common", embedding: key === "e" ? [1, 0] : [0, 0],
            })));
            const hits = search(dbPath, plan(["common"]), [vector(1, 0)]);
            expect(hits.map((hit) => hit.path)).toEqual(["a.md", "e.md", "b.md", "c.md", "d.md"]);
            expect(hits[1]!.score).toBe(0.8);
        });
    });

    it("distinguishes zero hits from missing, invalid, wrong-identity and incompatible vector databases", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const missing = join(dir, "missing.db");
            const input = plan(["unmatched"]);
            expect(() => search(missing, input, [vector(1, 0)])).toThrow();
            expect(existsSync(missing)).toBe(false);
            const invalid = join(dir, "invalid.db");
            const unrelated = new Database(invalid);
            unrelated.exec("CREATE TABLE unrelated(id INTEGER)");
            unrelated.close();
            expect(() => search(invalid, input, [vector(1, 0)])).toThrow();
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath, [{ key: "a", text: "nothing", lexical: "nothing", embedding: [0, 0] }]);
            expect(search(dbPath, input, [vector(1, 0)])).toEqual([]);
            expect(() => searchWikiHybrid({ dbPath, plan: input, embeddingModelId: "wrong", queryVectors: [vector(1, 0)], limit: 30 })).toThrow("identity");
            expect(() => search(dbPath, input, [vector(1, 0, 0)])).toThrow("dimensions");
            const writer = new Database(dbPath);
            writer.prepare("UPDATE wiki_embeddings SET dimensions=3, embedding=?").run(Buffer.alloc(12));
            writer.close();
            expect(() => search(dbPath, input, [vector(1, 0)])).toThrow("incompatible");
        });
    });

    it("rejects pilot-unsupported plans rather than reporting no hits", () => {
        withTestTempDir("wiki-hybrid-", (dir) => {
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath, []);
            const fuzzy: WikiHybridPlan = {
                queries: [{ mode: "grep_fuzzy", projects: [], categories: [], query: "question" }],
                embedding_queries: ["first"],
            };
            expect(() => search(dbPath, fuzzy, [vector(1, 0)])).toThrow("no literal keywords");
            const required = plan(["term"]);
            const group = required.queries[0]!;
            if (group.mode !== "multiGrep_literal") throw new Error("unexpected fixture group");
            group.must_keywords = ["term"];
            expect(() => search(dbPath, required, [vector(1, 0)])).toThrow("must_keywords");
        });
    });
});
