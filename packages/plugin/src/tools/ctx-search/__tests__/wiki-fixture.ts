import { spyOn } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MagicContextConfigSchema } from "../../../config/schema/magic-context";
import { strataAskConnectionFromConfig, strataWikiConnectionForProject } from "../strata-ask";
import { Database } from "../../../shared/sqlite";
import { createTestTempDir } from "../../../shared/test-temp-dir";
import { OpenAICompatibleEmbeddingProvider } from "../../../features/magic-context/memory/embedding-openai";
import { resolveProjectIdentityForSession } from "../../../features/magic-context/memory/project-identity";
import { _resetProjectEmbeddingRegistryForTests, _setTestProviderFactoryForProject, registerProjectEmbedding } from "../../../features/magic-context/project-embedding-registry";
import { PLANNER_MODEL } from "../../../features/magic-context/wiki-hybrid-planner";

export function createWikiTestFixture(db: Database, project: string, text: string, path: string) {
    const temp = createTestTempDir("wiki-tool-");
    const embeddingEndpoint = "http://127.0.0.1:43211/v1";
    const embeddingModel = "Qwen/Qwen3-Embedding-4B";
    _setTestProviderFactoryForProject(() => new OpenAICompatibleEmbeddingProvider({ endpoint: embeddingEndpoint, model: embeddingModel }));
    const registration = registerProjectEmbedding(db, project,
        { provider: "openai-compatible", endpoint: embeddingEndpoint, model: embeddingModel },
        { memoryEnabled: true, gitCommitEnabled: false }, "/repo/wiki-fixture");
    const modelId = `${registration.providerIdentity}:wiki-input:${"a".repeat(64)}`;
    const indexPath = join(temp.dir, "wiki.db");
    const index = new Database(indexPath);
    index.exec(`
      CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE wiki_shards (id INTEGER PRIMARY KEY, shard_key TEXT NOT NULL UNIQUE, source_path TEXT NOT NULL,
        byte_start INTEGER NOT NULL, byte_end INTEGER NOT NULL, project TEXT NOT NULL, category TEXT,
        text TEXT NOT NULL, content_sha256 TEXT NOT NULL, source_sha256 TEXT NOT NULL,
        source_hash_kind TEXT NOT NULL DEFAULT 'jsonl_reassembled', jsonl_sha256 TEXT NOT NULL,
        lexical_terms TEXT NOT NULL, cjk_terms TEXT NOT NULL);
      CREATE VIRTUAL TABLE wiki_fts USING fts5(lexical_terms,cjk_terms,content='wiki_shards',content_rowid='id',tokenize='unicode61');
      CREATE TABLE wiki_models (model_id TEXT PRIMARY KEY, dimensions INTEGER NOT NULL);
      CREATE TABLE wiki_embeddings (shard_id INTEGER NOT NULL, model_id TEXT NOT NULL, content_sha256 TEXT NOT NULL,
        dimensions INTEGER NOT NULL, embedding BLOB NOT NULL, input_metadata TEXT NOT NULL, PRIMARY KEY(shard_id,model_id));
      INSERT INTO metadata VALUES ('snapshot','fixture'),('schema_version','1'),('lexical_version','unicode61-cjk-bigram-v1');
    `);
    index.prepare("INSERT INTO wiki_models VALUES (?,2)").run(modelId);
    index.prepare(`INSERT INTO wiki_shards (id,shard_key,source_path,byte_start,byte_end,project,category,text,content_sha256,source_sha256,jsonl_sha256,lexical_terms,cjk_terms)
      VALUES (1,'fixture',?,17,?,'pi','agents',?,'hash','source','jsonl','fixture','')`).run(path, 17 + Buffer.byteLength(text), text);
    index.prepare("INSERT INTO wiki_fts(rowid,lexical_terms,cjk_terms) VALUES (1,'fixture','')").run();
    index.prepare("INSERT INTO wiki_embeddings VALUES (1,?,'hash',2,?,'{}')").run(modelId, Buffer.from(new Float32Array([1, 0]).buffer));
    index.close();
    const answerBaseUrl = "http://127.0.0.1:8080";
    const plannerEndpoint = `${answerBaseUrl}/v1/chat/completions`;
    const slot = "wiki-test-slot.bin";
    const config = MagicContextConfigSchema.parse({ memory: { strata_ask: {
        enabled: true, base_url: answerBaseUrl, api_key: "dummy-key", model: "qwen-test",
        slot_file: "mc-mem-v1.bin", prefix_path: join(temp.dir, "memory-prefix.json"), project,
        wire_api: "responses",
    } } });
    const connection = strataAskConnectionFromConfig(config)!;
    const resolverCalls: string[] = [];
    const plannerRequests: Array<{ url: string; init: RequestInit; body: any }> = [];
    const answerRequests: string[] = [];
    const unexpectedRequests: string[] = [];
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url);
        if (target === `${embeddingEndpoint}/embeddings`) return Response.json({ model: embeddingModel, data: [{ index: 0, embedding: [1, 0] }] });
        if (target === plannerEndpoint) {
            const body = JSON.parse(String(init?.body));
            if (body.strata_session?.restore === slot) {
                plannerRequests.push({ url: target, init: init!, body });
                return Response.json({
                    model: PLANNER_MODEL,
                    choices: [{ message: { role: "assistant", content: JSON.stringify({ queries: [{ mode: "multiGrep_literal", projects: [], categories: [], keywords: ["fixture"], core_keywords: [], must_keywords: [] }], embedding_queries: ["fixture"] }) }, finish_reason: "stop" }],
                    session: { restored: { tokens: 120 } },
                });
            }
            answerRequests.push(body.messages[0]!.content);
            return Response.json({ choices: [{ message: { content: JSON.stringify({ answer: "Pi wiki 答案", memoryIds: [] }) } }], session: { splice: { resume_ok: true } } });
        }
        unexpectedRequests.push(target);
        throw new Error(`Unexpected test fetch: ${target}`);
    }) as typeof fetch);
    return {
        wiki: { enabled: true, index_path: indexPath, asset_dir: join(import.meta.dir, "../../../../scripts/experiments/pi-wiki-recall"), embedding_model_id: modelId, slot },
        answerBaseUrl, answerRequests, unexpectedRequests, plannerRequests, resolverCalls, connection, config,
        resolveStrataAsk(directory: string) { resolverCalls.push(directory); return connection; },
        resolveWikiStrataConnection(directory: string, projectIdentity: string, wikiSlot: string | undefined) {
            resolverCalls.push(directory);
            return strataWikiConnectionForProject(config, projectIdentity, wikiSlot);
        },
        cleanup() { fetchSpy.mockRestore(); _resetProjectEmbeddingRegistryForTests(); temp.cleanup(); },
    };
}

/** Isolated host config: Wiki enabled, project-memory asking disabled. */
export function createWikiDisabledMemoryFixture(db: Database) {
    const temp = createTestTempDir("wiki-disabled-memory-");
    const cwd = join(temp.dir, "project");
    const xdg = join(temp.dir, "config");
    mkdirSync(join(xdg, "cortexkit"), { recursive: true });
    mkdirSync(join(cwd, ".cortexkit"), { recursive: true });
    const project = resolveProjectIdentityForSession(cwd)!;
    const fixture = createWikiTestFixture(db, project, "Wiki fixture hit", "guides/wiki.md");
    const configPath = join(xdg, "cortexkit", "magic-context.jsonc");
    const projectConfigPath = join(cwd, ".cortexkit", "magic-context.jsonc");
    writeFileSync(configPath, JSON.stringify({
        wiki: fixture.wiki,
        memory: { strata_ask: { ...fixture.config.memory.strata_ask, enabled: false } },
    }));
    // A project cannot redirect the shared user-level connection or slot.
    writeFileSync(projectConfigPath, JSON.stringify({ memory: { strata_ask: {
        base_url: "http://127.0.0.1:8123", api_key: "untrusted-key", slot_file: "untrusted.bin", project: "git:untrusted",
    } } }));
    const previousXdg = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = xdg;
    return {
        ...fixture, cwd, xdg, project, configPath, projectConfigPath,
        cleanup() {
            if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
            else process.env.XDG_CONFIG_HOME = previousXdg;
            fixture.cleanup();
            temp.cleanup();
        },
    };
}
