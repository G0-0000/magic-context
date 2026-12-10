import { describe, expect, it, spyOn } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as logger from "../../shared/logger";
import { OpenAICompatibleEmbeddingProvider } from "./memory/embedding-openai";
import { QWEN3_QUERY_INSTRUCTION } from "./memory/embedding-model-match";
import { _resetProjectEmbeddingRegistryForTests, _setTestProviderFactoryForProject, registerProjectEmbedding } from "./project-embedding-registry";
import { initializeDatabase } from "./storage-db";
import { runMigrations } from "./migrations";
import { addNote } from "./storage-notes";
import { createUnifiedSearchDiagnostics, formatSearchResults, unifiedSearch } from "./search";
import { searchResultKey } from "./search-rerank";
import { Database } from "../../shared/sqlite";
import { createTestTempDir } from "../../shared/test-temp-dir";
import { PLANNER_MODEL, WIKI_ONTOLOGY_FILES, planWikiHybrid, type WikiHybridPlannerOptions } from "./wiki-hybrid-planner";
import { byteOffsetToCodePointIndex, searchWikiCorpus, wikiDiagnosticReason, WikiSearchError, type WikiCorpusSearchOptions } from "./wiki-search";

const resources = join(import.meta.dir, "../../../../../assets/wiki");
const ontology = WIKI_ONTOLOGY_FILES.map((name) => readFileSync(join(resources, name), "utf8")).join("\n\n");
const context = JSON.parse(readFileSync(join(resources, "runtime-context.json"), "utf8"));
const schema = JSON.parse(readFileSync(join(resources, "wiki-recall-plan.schema.json"), "utf8"));
const prompt = (JSON.parse(readFileSync(join(resources, "wiki-recall-planner.prompt.json"), "utf8")) as { instructions: string[] }).instructions.join("\n\n");
const repairPrompt = readFileSync(join(resources, "wiki-recall-repair.txt"), "utf8");
const baseUrl = "http://127.0.0.1:8080";
const endpoint = `${baseUrl}/v1/chat/completions`;
const apiKey = "provider-secret";
const slot = "isolated-test-slot";
const modelId = "embedding-provider:fixture:wiki-input:fixture";
const query = "原始问题\n保留换行？";
const embeddingQueries = ["first evidence?", "second evidence?"];
const group = {
    mode: "multiGrep_literal", projects: ["pi"], categories: ["agents"],
    keywords: ["C++"], core_keywords: ["C++"], must_keywords: [],
};
const valid = JSON.stringify({ queries: [group], embedding_queries: embeddingQueries });
const exactText = "C++ guide：原文\n完整分片";
const semanticText = "other semantic source\nfull evidence";

function fixture(path: string, fixtureModelId = modelId, samePath = false): void {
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
        db.prepare("INSERT INTO wiki_models VALUES (?,?)").run(fixtureModelId, 2);
        const shards = [
            { key: "exact", text: exactText, lexical: "C guide", vector: [0, 0] },
            { key: "semantic", text: semanticText, lexical: "other semantic source", vector: [1, 0] },
        ];
        const insert = db.prepare(`INSERT INTO wiki_shards
          (id,shard_key,source_path,byte_start,byte_end,project,category,text,content_sha256,source_sha256,jsonl_sha256,lexical_terms,cjk_terms)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        for (const [index, shard] of shards.entries()) {
            const id = index + 1;
            const hash = `hash-${shard.key}`;
            const start = samePath ? 17 + index * 200 : 17;
            insert.run(id, shard.key, samePath ? "same.md" : `${shard.key}.md`, start, start + Buffer.byteLength(shard.text), "pi", "agents", shard.text, hash, "source", "jsonl", shard.lexical, "");
            db.prepare("INSERT INTO wiki_fts(rowid,lexical_terms,cjk_terms) VALUES (?,?,?)").run(id, shard.lexical, "");
            db.prepare("INSERT INTO wiki_embeddings VALUES (?,?,?,?,?,?)").run(id, fixtureModelId, hash, 2, Buffer.from(new Float32Array(shard.vector).buffer), "{}");
        }
    } finally { db.close(); }
}
function reply(content: string, session: unknown = { restored: { tokens: 120 } }, options: { model?: string; finish?: string } = {}): Response {
    return Response.json({
        model: options.model ?? PLANNER_MODEL,
        choices: [{ message: { role: "assistant", content }, finish_reason: options.finish ?? "stop" }],
        session,
        usage: { prompt_tokens: 31, completion_tokens: 7, total_tokens: 38, prompt_tokens_details: { cached_tokens: 19 } },
    });
}
function planner(fetch: WikiHybridPlannerOptions["fetch"]): Omit<WikiHybridPlannerOptions, "query"> {
    return { prompt, schema, repairPrompt, ontology, context, baseUrl, slot, apiKey, fetch };
}
function options(dbPath: string, fetch: WikiHybridPlannerOptions["fetch"]): WikiCorpusSearchOptions {
    return {
        query, planner: planner(fetch), dbPath, embeddingModelId: modelId, limit: 30,
        embed: async (text) => text === embeddingQueries[0] ? new Float32Array([1, 0]) : new Float32Array([0, 1]),
    };
}

describe("Wiki index replacement", () => {
    it("restores the exact resources, repairs twice, embeds only ordered planner queries and returns original shards", async () => {
        const { dir, cleanup } = createTestTempDir("wiki-search-");
        const previous = process.env.MAGIC_CONTEXT_SEARCH_TRACE;
        const logged = spyOn(logger, "log").mockImplementation(() => {});
        try {
            process.env.MAGIC_CONTEXT_SEARCH_TRACE = "1";
            const dbPath = join(dir, "wiki.db");
            fixture(dbPath);
            const before = readFileSync(dbPath);
            const sent: { url: string; init: RequestInit; body: any }[] = [];
            const invalidScope = JSON.stringify({ queries: [{ ...group, projects: ["invented"] }], embedding_queries: embeddingQueries });
            const outputs = ["not JSON Bearer another-secret", invalidScope, valid];
            const input = options(dbPath, async (url, init) => {
                sent.push({ url, init: init!, body: JSON.parse(String(init!.body)) });
                return reply(outputs[sent.length - 1]!);
            });
            const embedded: Array<[string, string | undefined]> = [];
            input.embed = async (text, _signal, purpose) => {
                embedded.push([text, purpose]);
                return new Float32Array(text === embeddingQueries[0] ? [1, 0] : [0, 1]);
            };
            const result = await searchWikiCorpus(input);
            expect(sent).toHaveLength(3);
            expect(sent.map((call) => call.url)).toEqual([endpoint, endpoint, endpoint]);
            for (const call of sent) {
                expect(call.init.method).toBe("POST");
                expect(call.init.redirect).toBe("error");
                expect(call.init.headers).toEqual({ "content-type": "application/json", authorization: `Bearer ${apiKey}` });
                expect(call.body.strata_session).toEqual({ restore: slot });
                expect(call.body.strata_prefix).toEqual({ messages: 2 });
                expect(call.body.model).toBe(PLANNER_MODEL);
                expect(call.body.response_format).toEqual({ type: "json_schema", json_schema: { name: "wiki_recall_plan", schema, strict: true } });
                expect(call.body.messages.slice(0, 3)).toEqual([
                    { role: "system", content: prompt }, { role: "user", content: ontology }, { role: "user", content: query },
                ]);
                expect(JSON.stringify(call.body)).not.toContain('"save"');
                expect(JSON.stringify(call.body)).not.toContain('"splice"');
            }
            expect(sent[1]!.body.messages[3]).toEqual({ role: "user", content: repairPrompt.replace("{error}", "planner output is not strict JSON") });
            expect(sent[2]!.body.messages[3]).toEqual({ role: "user", content: repairPrompt.replace("{error}", "planner group 1.projects contains an unknown id") });
            expect(embedded).toEqual(embeddingQueries.map((text) => [text, "query"]));
            expect(result.hits).toEqual([
                { path: "exact.md", startByte: 17, endByte: 17 + Buffer.byteLength(exactText), text: exactText, score: null },
                { path: "semantic.md", startByte: 17, endByte: 17 + Buffer.byteLength(semanticText), text: semanticText, score: 0.8 },
            ]);
            expect(result.planner).toMatchObject({ valid: true, firstPassValid: false, retryCount: 2, totalAttempts: 3, usage: { prompt_tokens: 31, completion_tokens: 7, total_tokens: 38, cached_tokens: 19 } });
            expect(result.planner.attempts.map((attempt) => attempt.plannerValid)).toEqual([false, false, true]);
            expect(result.planner.attempts[0]!.output).toBe("not JSON Bearer [redacted]");
            expect(logged.mock.calls[0]).toEqual(["wiki_recall.output", { output: "not JSON Bearer [redacted]", attempt: 1 }]);
            expect(JSON.stringify(result)).not.toContain(apiKey);
            expect(readFileSync(dbPath)).toEqual(before);
        } finally {
            logged.mockRestore();
            if (previous === undefined) delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            else process.env.MAGIC_CONTEXT_SEARCH_TRACE = previous;
            cleanup();
        }
    });

    it("rejects unsafe inputs before a request and never retries transport or unconfirmed restore", async () => {
        let calls = 0;
        const fetch: WikiHybridPlannerOptions["fetch"] = async () => { calls++; return reply(valid); };
        const base = { ...planner(fetch), query };
        for (const bad of [
            { query: " \n " }, { slot: " " }, { slot: "../memory.bin" }, { slot: "dir\\memory.bin" },
            { baseUrl: "http://localhost:8080" }, { baseUrl: "http://192.0.2.1:8080" },
            { baseUrl: "http://user@127.0.0.1:8080" }, { baseUrl: "http://@127.0.0.1:8080" },
            { baseUrl: "http://127.0.0.1:8080/v1" }, { baseUrl: "http://127.0.0.1:8080?x=1" },
            { baseUrl: "http://127.0.0.1:8080#fragment" }, { baseUrl: "http://127.0.0.1:65536" },
            { baseUrl: "http://127.0.0.1:0" }, { apiKey: "bad\r\nkey" },
        ]) await expect(planWikiHybrid({ ...base, ...bad })).rejects.toThrow();
        expect(calls).toBe(0);
        for (const response of [() => new Response("unavailable", { status: 503 }), () => reply(valid, {}), () => reply(valid, undefined, { model: "wrong" })]) {
            calls = 0;
            const result = await planWikiHybrid({ ...base, fetch: async () => { calls++; return response(); } });
            expect(result.valid).toBe(false);
            expect(result.plan).toBeNull();
            expect(result.validation.totalAttempts).toBe(1);
            expect(calls).toBe(1);
        }
    });

    it("rejects unsupported literal plans and never sends an invalid plan to embeddings", async () => {
        for (const body of [
            JSON.stringify({ queries: [{ mode: "grep_fuzzy", projects: [], categories: [], query: "name" }], embedding_queries: ["q"] }),
            JSON.stringify({ queries: [{ ...group, must_keywords: ["C++"] }], embedding_queries: ["q"] }),
            JSON.stringify({ queries: [group], embedding_queries: [] }),
        ]) {
            let calls = 0;
            let embeds = 0;
            const input = options("unused.db", async () => { calls++; return reply(body); });
            input.embed = async () => { embeds++; return new Float32Array([1, 0]); };
            try {
                await searchWikiCorpus(input);
                throw new Error("expected planner failure");
            } catch (error) {
                expect(error).toBeInstanceOf(WikiSearchError);
                expect((error as WikiSearchError).reason).toBe("planner_failed");
                expect((error as WikiSearchError).validation?.totalAttempts).toBe(3);
            }
            expect(calls).toBe(3);
            expect(embeds).toBe(0);
        }
    });

    it("limits the chosen order and permits a genuine empty page", async () => {
        const { dir, cleanup } = createTestTempDir("wiki-search-limit-");
        try {
            const path = join(dir, "wiki.db");
            fixture(path);
            const limited = options(path, async () => reply(valid));
            limited.limit = 1;
            const page = await searchWikiCorpus(limited);
            expect(page.hits).toHaveLength(1);
            expect(page.hits[0]!.path).toBe("exact.md");
            expect(page.partial).toBe(true);
            const noMatch = JSON.stringify({ queries: [{ ...group, keywords: ["missing"], core_keywords: [] }], embedding_queries: ["q"] });
            const empty = options(path, async () => reply(noMatch));
            empty.embed = async () => new Float32Array([0, 0]);
            expect((await searchWikiCorpus(empty)).hits).toEqual([]);
            expect(byteOffsetToCodePointIndex("a中😀b", 4)).toBe(2);
            expect(byteOffsetToCodePointIndex("a中😀b", 5)).toBe(2);
        } finally { cleanup(); }
    });

    it("withholds a reflected API key and preserves explicit index and embedding failures", async () => {
        const reflected = await planWikiHybrid({ ...planner(async () => reply(JSON.stringify({ queries: [{ ...group, keywords: [apiKey] }], embedding_queries: ["q"] }))), query });
        expect(reflected).toMatchObject({ valid: false, plan: null, validation: { error: "planner reply reflected the current API key", totalAttempts: 1 } });
        expect(JSON.stringify(reflected)).not.toContain(apiKey);
        const { dir, cleanup } = createTestTempDir("wiki-search-errors-");
        try {
            const missing = join(dir, "missing.db");
            await expect(searchWikiCorpus(options(missing, async () => reply(valid)))).rejects.toThrow();
            expect(existsSync(missing)).toBe(false);
            const path = join(dir, "wiki.db");
            fixture(path);
            const wrongModel = options(path, async () => reply(valid));
            wrongModel.embeddingModelId = "wrong";
            await expect(searchWikiCorpus(wrongModel)).rejects.toThrow("identity");
            const wrongDimensions = options(path, async () => reply(valid));
            wrongDimensions.embed = async () => new Float32Array([1, 2, 3]);
            await expect(searchWikiCorpus(wrongDimensions)).rejects.toThrow("dimensions");
            const failedEmbedding = options(path, async () => reply(valid));
            failedEmbedding.embed = async () => null;
            await expect(searchWikiCorpus(failedEmbedding)).rejects.toMatchObject({ reason: "embedding_failed" });
            expect(wikiDiagnosticReason(new WikiSearchError("aborted", "stopped"))).toBeNull();
            const controller = new AbortController();
            controller.abort();
            let calls = 0;
            await expect(searchWikiCorpus({ ...options(path, async () => { calls++; return reply(valid); }), signal: controller.signal })).rejects.toMatchObject({ reason: "aborted" });
            expect(calls).toBe(0);
        } finally { cleanup(); }
    });

    it("deduplicates repeated Chinese keywords, scopes, and core casing in first-seen order", async () => {
        expect(JSON.stringify(schema)).not.toContain('"uniqueItems"');
        const duplicated = JSON.stringify({
            queries: [{
                mode: "multiGrep_literal",
                projects: ["pi", "pi"],
                categories: ["agents", "agents"],
                keywords: ["对话缓存槽", "会话保存", "还原", "缓存槽", "会话", "保存", "还原", "对话缓存"],
                core_keywords: ["Exact", "exact"],
                must_keywords: [],
            }],
            embedding_queries: ["How do Strata conversation cache slots work?"],
        });
        const deduped = await planWikiHybrid({ ...planner(async () => reply(duplicated)), query });
        expect(deduped.valid).toBe(true);
        if (!deduped.valid) throw new Error("expected deduplicated plan to succeed");
        expect(deduped.validation.totalAttempts).toBe(1);
        expect(deduped.validation.retryCount).toBe(0);
        expect(deduped.plan.queries[0]).toEqual({
            mode: "multiGrep_literal",
            projects: ["pi"],
            categories: ["agents"],
            keywords: ["对话缓存槽", "会话保存", "还原", "缓存槽", "会话", "保存", "对话缓存"],
            core_keywords: ["Exact"],
            must_keywords: [],
        });

        const unknownWithDup = JSON.stringify({
            queries: [{ ...group, projects: ["pi", "pi", "unknown"] }],
            embedding_queries: embeddingQueries,
        });
        const rejected = await planWikiHybrid({ ...planner(async () => reply(unknownWithDup)), query });
        expect(rejected).toMatchObject({
            valid: false,
            plan: null,
            validation: { error: "planner group 1.projects contains an unknown id" },
        });
    });

    it("preserves only a safe JSON pointer on HTTP 502 schema errors without leaking output or secrets", async () => {
        const sent: Array<Record<string, unknown>> = [];
        let calls = 0;
        const result = await planWikiHybrid({
            ...planner(async (_url, init) => {
                sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
                calls++;
                if (calls === 1) {
                    return Response.json(
                        {
                            error: {
                                type: "structured_output_failed",
                                message: `model output failed the JSON Schema at /queries/0: {'keywords':['${apiKey}']} is not valid under any of the given schemas`,
                            },
                        },
                        { status: 502 },
                    );
                }
                return reply(valid);
            }),
            query,
        });
        expect(result.valid).toBe(true);
        expect(result.validation.totalAttempts).toBe(2);
        expect(result.validation.retryCount).toBe(1);
        const retryMessages = sent[1]!.messages as Array<{ role: string; content: string }>;
        expect(retryMessages[3]).toEqual({
            role: "user",
            content: repairPrompt.replace("{error}", "model output failed the JSON Schema at /queries/0"),
        });
        expect(retryMessages[3]!.content).not.toContain(apiKey);
        expect(retryMessages[3]!.content).not.toContain("keywords");
    });
});


describe("Wiki unified-search hookup", () => {
    it("uses trusted assets and provider query bytes, returns raw shards, and skips Wiki on an internal hit", async () => {
        const temp = createTestTempDir("wiki-unified-");
        const db = new Database(":memory:");
        initializeDatabase(db);
        runMigrations(db);
        const project = "git:wiki-unified-fixture";
        const embeddingEndpoint = "http://127.0.0.1:43211/v1";
        const embeddingModel = "Qwen/Qwen3-Embedding-4B";
        _setTestProviderFactoryForProject(() => new OpenAICompatibleEmbeddingProvider({ endpoint: embeddingEndpoint, model: embeddingModel }));
        const registration = registerProjectEmbedding(db, project,
            { provider: "openai-compatible", endpoint: embeddingEndpoint, model: embeddingModel },
            { memoryEnabled: true, gitCommitEnabled: false }, "/repo/wiki-fixture");
        const indexPath = join(temp.dir, "wiki.db");
        const compoundId = `${registration.providerIdentity}:wiki-input:${"a".repeat(64)}`;
        fixture(indexPath, compoundId, true);
        const wiki = { enabled: true, index_path: indexPath, asset_dir: resources, embedding_model_id: compoundId, slot };
        const embeddingInputs: string[] = [];
        let plannerCalls = 0;
        let connectionCalls = 0;
        const wikiConnection = () => { connectionCalls++; return { baseUrl, apiKey }; };
        const request = spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL | Request, init?: RequestInit) => {
            const body = JSON.parse(String(init?.body));
            if (String(url).endsWith("/embeddings")) {
                embeddingInputs.push(...body.input);
                return Response.json({ model: embeddingModel, data: [{ index: 0, embedding: [1, 0] }] });
            }
            expect(String(url)).toBe(endpoint);
            expect(init?.redirect).toBe("error");
            expect(init?.headers).toEqual({ "content-type": "application/json", authorization: `Bearer ${apiKey}` });
            expect(body.strata_session).toEqual({ restore: slot });
            expect(body.messages.at(-1).content).toBe(query);
            plannerCalls++;
            return reply(valid);
        }) as typeof fetch);
        try {
            const diagnostics = createUnifiedSearchDiagnostics();
            const results = await unifiedSearch(db, "ses-wiki", project, query, {
                sources: ["wiki"], wiki, wikiConnection, embeddingEnabled: true, diagnostics, measurementDisabled: true,
            });
            const output = formatSearchResults(query, results, "ses-wiki", diagnostics);
            expect(output).toContain("same.md");
            expect(output).toContain(exactText);
            expect(output).toContain(semanticText);
            expect(embeddingInputs).toEqual(embeddingQueries.map((text) => QWEN3_QUERY_INSTRUCTION + text));
            const hits = results.filter((hit) => hit.source === "wiki");
            expect(hits).toHaveLength(2);
            expect(hits.find((hit) => hit.content === exactText)?.score).toBeNull();
            expect(output).toContain("[wiki] path=same.md bytes=17-");
            expect(searchResultKey(hits[0]!)).not.toBe(searchResultKey(hits[1]!));
            expect(plannerCalls).toBe(1);
            addNote(db, "session", { sessionId: "ses-wiki", content: "internalneedle is already available" });
            const internal = await unifiedSearch(db, "ses-wiki", project, "internalneedle", {
                sources: ["note", "wiki"], wiki, wikiConnection, wikiFallback: true, embeddingEnabled: true, measurementDisabled: true,
            });
            expect(internal.some((hit) => hit.source === "note")).toBe(true);
            expect(plannerCalls).toBe(1);
            expect(connectionCalls).toBe(1);
            const incompatible = createUnifiedSearchDiagnostics();
            const missing = await unifiedSearch(db, "ses-wiki", project, query, {
                sources: ["wiki"], wiki: { ...wiki, embedding_model_id: `embedding-provider:other:wiki-input:${"a".repeat(64)}` },
                wikiConnection, embeddingEnabled: true, diagnostics: incompatible, measurementDisabled: true,
            });
            expect(missing).toEqual([]);
            expect(incompatible.wikiUnavailable).toBe("embedding_failed");
            expect(plannerCalls).toBe(1);
        } finally {
            request.mockRestore();
            _resetProjectEmbeddingRegistryForTests();
            db.close();
            temp.cleanup();
        }
    });
});
