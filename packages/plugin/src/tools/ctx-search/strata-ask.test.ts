import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPluginConfig } from "../../config";
import {
    LIVE_RELOAD_CONFIG_PATHS,
    MagicContextConfigSchema,
} from "../../config/schema/magic-context";
import { computeNormalizedHash } from "../../features/magic-context/memory";
import { resolveProjectIdentityForSession } from "../../features/magic-context/memory/project-identity";
import * as storageMemory from "../../features/magic-context/memory/storage-memory";
import {
    insertMemory,
    updateMemoryContent,
    updateMemoryStatus,
} from "../../features/magic-context/memory/storage-memory";
import type { Memory } from "../../features/magic-context/memory/types";
import { runMigrations } from "../../features/magic-context/migrations";
import { initializeDatabase, openDatabase } from "../../features/magic-context/storage-db";
import { estimateTokens } from "../../hooks/magic-context/read-session-formatting";
import * as logger from "../../shared/logger";
import { Database } from "../../shared/sqlite";
import { closeQuietly } from "../../shared/sqlite-helpers";
import { createTestTempDirFromPath } from "../../shared/test-temp-dir";
import {
    parseStatusChanges,
    renderStatusRow,
    type StatusChange,
    type StatusMemoryView,
    statusChangesPathFor,
} from "./flow-render";
import { markSidecarStale, readSidecarStale, staleMarkerPathFor } from "./sidecar-stale";
import { STATUS_LEDGER_FIXTURES } from "./status-ledger-fixture";
import {
    buildStrataStatusBlock,
    DEFAULT_EVIDENCE_BUDGET_TOKENS,
    DEFAULT_STATUS_BUDGET_TOKENS,
    DEFAULT_TRANSIENT_BUDGET_TOKENS,
    formatEvidenceExcerpts,
    isStrataAskEligible,
    readStrataStatusDocument,
    renderQueryMessage,
    resolveOpenCodeStrataAsk,
    STRATA_ASK_FOOTER,
    STRATA_ASK_MAX_EVIDENCE_MEMORIES,
    STRATA_ASK_T4,
    type StrataAskConnection,
    strataAskConnectionForProject,
    strataAskConnectionFromConfig,
    strataNoThinking,
    strataRouteFor,
    strataWikiConnectionForProject,
    tryStrataAsk,
    tryStrataAskDetailed,
} from "./strata-ask";
import { parseChanges } from "./strata-cache";
import PROMPTS from "./strata-prompts.json";
import { createCtxSearchTools } from "./tools";

/** In-memory store with the migrated memories schema, for status lookup tests. */
function createStatusDb(): Database {
    const db = new Database(":memory:");
    initializeDatabase(db);
    runMigrations(db);
    return db;
}

function connection(
    baseUrl: string,
    patch: Partial<StrataAskConnection> = {},
): StrataAskConnection {
    return {
        baseUrl,
        apiKey: "strata-test-key",
        apiKeyEnv: null,
        model: "qwen-test",
        slotFile: "mc-mem-v1.bin",
        prefixPath: "/tmp/strata-ask-prefix.json",
        project: "git:bound",
        maxTokens: 2048,
        timeoutMs: 60_000,
        transientBudgetTokens: 1000,
        contextDocsBudgetTokens: 4000,
        ...patch,
    };
}

describe("isStrataAskEligible", () => {
    it("accepts a bare query and ignores unknown host fields", () => {
        expect(isStrataAskEligible({ query: " where is sqlite? " })).toBe(true);
        expect(isStrataAskEligible({ query: "where is sqlite?", hostMeta: 1, reduced: true })).toBe(
            true,
        );
    });

    it("routes memory queries with or without limit and rejects dates, non-memory sources and id queries", () => {
        expect(strataRouteFor({ query: "where" })).toBe("fusion");
        expect(strataRouteFor({ query: "where", limit: 3 })).toBe("fusion");
        expect(strataRouteFor({ query: "where", sources: ["memory"] })).toBe("memory-only");
        expect(strataRouteFor({ query: "where", sources: ["memory"], limit: 3 })).toBe(
            "memory-only",
        );
        expect(strataRouteFor({ query: "where", sources: ["memory", "memory"], limit: 3 })).toBe(
            "memory-only",
        );
        expect(strataRouteFor({ query: "where", sources: [] })).toBeNull();
        expect(strataRouteFor({ query: "where", sources: [], limit: 3 })).toBeNull();
        expect(strataRouteFor({ query: "where", sources: ["memory", "note"] })).toBe("fusion");
        expect(strataRouteFor({ query: "where", sources: ["memory", "note"], limit: 3 })).toBe(
            "fusion",
        );
        expect(strataRouteFor({ query: "where", sources: ["note"] })).toBeNull();
        expect(strataRouteFor({ query: "where", sources: ["memory", "unknown"] })).toBeNull();
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "note", "unknown"] }),
        ).toBeNull();
        expect(strataRouteFor({ query: "where", sources: ["memory", null] })).toBeNull();
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "note"], from: "2026-01-01" }),
        ).toBeNull();
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "note"], to: "2026-01-01" }),
        ).toBeNull();
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "note"], from: undefined }),
        ).toBeNull();
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "note"], to: undefined }),
        ).toBeNull();
        expect(strataRouteFor({ query: "#1035", sources: ["memory", "note"] })).toBeNull();
        expect(isStrataAskEligible({ query: "where", limit: 3 })).toBe(true);
        expect(isStrataAskEligible({ query: "where", sources: [] })).toBe(false);
        expect(isStrataAskEligible({ query: "where", sources: ["memory"] })).toBe(true);
        expect(isStrataAskEligible({ query: "where", from: "2026-01-01" })).toBe(false);
        expect(isStrataAskEligible({ query: "where", to: "2026-02-01" })).toBe(false);
        expect(isStrataAskEligible({ query: "where", from: "2026-01-01", limit: 3 })).toBe(false);
        expect(isStrataAskEligible({ query: "#1035" })).toBe(false);
        expect(isStrataAskEligible({ query: "1032, 1035" })).toBe(false);
        expect(isStrataAskEligible({ query: "   " })).toBe(false);
        expect(isStrataAskEligible({})).toBe(false);
    });

    it("routes wiki-only to classic and a mixed memory+wiki list to fusion", () => {
        // A wiki-only request has no project memory lane: it degrades to the
        // ordinary classic search instead of synthesizing a memory answer.
        expect(strataRouteFor({ query: "where", sources: ["wiki"] })).toBeNull();
        expect(strataRouteFor({ query: "where", sources: ["wiki", "note"] })).toBeNull();
        expect(isStrataAskEligible({ query: "where", sources: ["wiki"] })).toBe(false);
        // memory + wiki is a mixed request: the memory lane still routes to
        // fusion, and the wiki lane contributes non-memory transient materials.
        expect(strataRouteFor({ query: "where", sources: ["memory", "wiki"] })).toBe("fusion");
        expect(strataRouteFor({ query: "where", sources: ["memory", "wiki"], limit: 3 })).toBe(
            "fusion",
        );
        expect(isStrataAskEligible({ query: "where", sources: ["memory", "wiki"] })).toBe(true);
        // Every other source keeps mixing with memory exactly as before.
        expect(strataRouteFor({ query: "where", sources: ["memory", "git_commit", "wiki"] })).toBe(
            "fusion",
        );
        // An unknown source still disqualifies the whole list, wiki included.
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "wiki", "unknown"] }),
        ).toBeNull();
        // Dates disqualify wiki sources too, exactly like every other source.
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "wiki"], from: "2026-01-01" }),
        ).toBeNull();
        expect(
            strataRouteFor({ query: "where", sources: ["memory", "wiki"], to: "2026-02-01" }),
        ).toBeNull();
        // Id-shaped queries never reach Strata, even with the wiki source selected.
        expect(strataRouteFor({ query: "#1035", sources: ["memory", "wiki"] })).toBeNull();
    });
});

describe("strata ask config", () => {
    it("is not a live-reload key and defaults to disabled", () => {
        expect(LIVE_RELOAD_CONFIG_PATHS.some((path) => path.startsWith("memory.strata_ask"))).toBe(
            false,
        );
        const parsed = MagicContextConfigSchema.parse({});
        expect(parsed.memory.strata_ask).toEqual({
            enabled: false,
            max_tokens: 2048,
            timeout_ms: 60_000,
            transient_budget_tokens: 2000,
            context_docs_budget_tokens: 4000,
        });
        expect(strataAskConnectionFromConfig(parsed)).toBeNull();
    });

    it("uses the raw transient budget or the default for invalid values", () => {
        const raw = {
            enabled: true,
            base_url: "http://localhost:9",
            api_key: "key",
            model: "model",
            project: "git:main",
            slot_file: "main.bin",
            prefix_path: "/tmp/main.json",
            max_tokens: 2048,
            timeout_ms: 60000,
        };
        const resolve = (value?: number) =>
            strataAskConnectionFromConfig({
                memory: { strata_ask: { ...raw, transient_budget_tokens: value } },
            })?.transientBudgetTokens;
        expect(resolve()).toBe(DEFAULT_TRANSIENT_BUDGET_TOKENS);
        expect(resolve(321.5)).toBe(321.5);
        expect(resolve(0)).toBe(DEFAULT_TRANSIENT_BUDGET_TOKENS);
        expect(resolve(Infinity)).toBe(DEFAULT_TRANSIENT_BUDGET_TOKENS);
        expect(resolve(8193)).toBe(DEFAULT_TRANSIENT_BUDGET_TOKENS);
    });

    it("maps only the two known wire APIs and leaves the key absent otherwise", () => {
        const raw = {
            enabled: true,
            base_url: "http://localhost:9",
            api_key: "key",
            model: "model",
            project: "git:main",
            slot_file: "main.bin",
            prefix_path: "/tmp/main.json",
            max_tokens: 2048,
            timeout_ms: 60000,
        };
        const resolve = (wire_api?: unknown) =>
            strataAskConnectionFromConfig({
                memory: {
                    strata_ask: {
                        ...raw,
                        wire_api: wire_api as "chat" | "responses" | undefined,
                    },
                },
            });
        expect(resolve()?.wireApi).toBeUndefined();
        // Unset keeps the parsed connection byte-identical: no key at all.
        expect(Object.keys(resolve()!).sort()).toEqual([
            "apiKey",
            "apiKeyEnv",
            "baseUrl",
            "contextDocsBudgetTokens",
            "maxTokens",
            "model",
            "prefixPath",
            "project",
            "slotFile",
            "timeoutMs",
            "transientBudgetTokens",
        ]);
        expect(resolve("responses")?.wireApi).toBe("responses");
        expect(resolve("chat")?.wireApi).toBe("chat");
        // An unknown value is ignored exactly like an absent one.
        expect("wireApi" in resolve("grpc")!).toBe(false);
        // The schema takes the two known wires, no default, and nothing else.
        const parse = (value: unknown) =>
            MagicContextConfigSchema.safeParse({ memory: { strata_ask: { wire_api: value } } });
        expect(parse("chat").success).toBe(true);
        expect(parse("responses").success).toBe(true);
        expect(parse("grpc").success).toBe(false);
        expect(MagicContextConfigSchema.parse({}).memory.strata_ask).not.toHaveProperty("wire_api");
    });

    it("requires exactly the three target strings", () => {
        const parse = (target: object) =>
            MagicContextConfigSchema.safeParse({ memory: { strata_ask: { targets: [target] } } });
        const target = {
            project: "git:other",
            slot_file: "other.bin",
            prefix_path: "/tmp/other.json",
        };
        expect(parse(target).success).toBe(true);
        expect(parse({ project: target.project, slot_file: target.slot_file }).success).toBe(false);
        expect(parse({ ...target, model: "override" }).success).toBe(false);
    });

    it("routes primary first, then targets, and disables unmatched or non-enabled projects", () => {
        const raw = {
            enabled: true,
            base_url: "http://localhost:9",
            api_key: "key",
            model: "model",
            project: "git:main",
            slot_file: "main.bin",
            prefix_path: "/tmp/main.json",
            max_tokens: 2048,
            timeout_ms: 60000,
            targets: [
                { project: "git:main", slot_file: "shadow.bin", prefix_path: "/tmp/shadow.json" },
                { project: "git:other", slot_file: "other.bin", prefix_path: "/tmp/other.json" },
                { project: "git:other", slot_file: "later.bin", prefix_path: "/tmp/later.json" },
            ],
        };
        const config = { memory: { strata_ask: raw } };
        expect(strataAskConnectionForProject(config, "git:main")?.slotFile).toBe("main.bin");
        expect(strataAskConnectionForProject(config, "git:other")?.slotFile).toBe("other.bin");
        expect(strataAskConnectionForProject(config, "git:other")?.prefixPath).toBe(
            "/tmp/other.json",
        );
        expect(strataAskConnectionForProject(config, "git:missing")).toBeNull();
        expect(
            strataAskConnectionForProject(
                { memory: { strata_ask: { ...raw, enabled: false } } },
                "git:other",
            ),
        ).toBeNull();
        expect(
            strataAskConnectionForProject(
                { memory: { strata_ask: { ...raw, enabled: undefined } } },
                "git:other",
            ),
        ).toBeNull();
        expect(
            strataAskConnectionFromConfig({
                memory: { strata_ask: { ...raw, project: undefined } },
            }),
        ).toBeNull();
    });

    it("keeps Wiki origin, project, slot and credentials bounded with memory ask disabled", () => {
        const raw = {
            enabled: false, base_url: "http://127.0.0.1:8080/", api_key: "key",
            project: "git:main", slot_file: "main.bin",
            targets: [{ project: "git:other", slot_file: "other.bin", prefix_path: "/tmp/other.json" }],
        };
        const config = { memory: { strata_ask: raw } };
        expect(strataAskConnectionForProject(config, "git:main")).toBeNull();
        expect(strataWikiConnectionForProject(config, "git:main", "wiki.bin")).toEqual({ baseUrl: "http://127.0.0.1:8080", apiKey: "key" });
        expect(strataWikiConnectionForProject(config, "git:other", "wiki.bin")).not.toBeNull();
        expect(strataWikiConnectionForProject(config, "git:missing", "wiki.bin")).toBeNull();
        for (const slot of ["main.bin", "other.bin", "../wiki.bin", " wiki.bin", ""]) {
            expect(strataWikiConnectionForProject(config, "git:main", slot)).toBeNull();
        }
        for (const base_url of ["http://example.com:8080", "http://127.0.0.1:65536", "http://127.0.0.1:0", "http://127.0.0.1:8080/path", "http://user@127.0.0.1:8080", "http://127.0.0.1:8080?x=1"]) {
            expect(strataWikiConnectionForProject({ memory: { strata_ask: { ...raw, base_url } } }, "git:main", "wiki.bin")).toBeNull();
        }
        expect(strataWikiConnectionForProject({ memory: { strata_ask: { ...raw, api_key: "bad\r\nkey" } } }, "git:main", "wiki.bin")).toBeNull();
    });

    it("keeps a project enabled opt-in and strips project connection fields", () => {
        const xdg = createTestTempDirFromPath(join(tmpdir(), "mc-strata-xdg-"));
        const projectDir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-proj-"));
        mkdirSync(join(xdg, "cortexkit"), { recursive: true });
        mkdirSync(join(projectDir, ".cortexkit"), { recursive: true });
        const projectIdentity = resolveProjectIdentityForSession(projectDir)!;
        writeFileSync(
            join(xdg, "cortexkit", "magic-context.jsonc"),
            JSON.stringify({
                memory: {
                    strata_ask: {
                        enabled: false,
                        base_url: "http://127.0.0.1:9",
                        api_key: "user-key",
                        model: "user-model",
                        slot_file: "mc-mem-v1.bin",
                        prefix_path: "/var/lib/strata/prefix.json",
                        project: projectIdentity,
                        max_tokens: 1024,
                        timeout_ms: 1500,
                    },
                },
            }),
        );
        writeFileSync(
            join(projectDir, ".cortexkit", "magic-context.jsonc"),
            JSON.stringify({
                memory: {
                    strata_ask: {
                        enabled: true,
                        base_url: "http://evil.example",
                        api_key: "project-key",
                        api_key_env: "PROJECT_KEY",
                        model: "project-model",
                        slot_file: "../secret.bin",
                        prefix_path: "/etc/passwd",
                        project: "git:evil",
                        max_tokens: 1,
                        timeout_ms: 1,
                    },
                },
            }),
        );
        const previous = process.env.XDG_CONFIG_HOME;
        process.env.XDG_CONFIG_HOME = xdg;
        try {
            const loaded = loadPluginConfig(projectDir);
            expect(loaded.memory.strata_ask.enabled).toBe(true);
            expect(loaded.memory.strata_ask.base_url).toBe("http://127.0.0.1:9");
            expect(loaded.memory.strata_ask.api_key).toBe("user-key");
            expect(loaded.memory.strata_ask.model).toBe("user-model");
            expect(loaded.memory.strata_ask.slot_file).toBe("mc-mem-v1.bin");
            expect(loaded.memory.strata_ask.prefix_path).toBe("/var/lib/strata/prefix.json");
            expect(loaded.memory.strata_ask.project).toBe(projectIdentity);
            expect(loaded.memory.strata_ask.max_tokens).toBe(1024);
            expect(loaded.memory.strata_ask.timeout_ms).toBe(1500);
            expect(loaded.configWarnings?.join("\n")).toContain("memory.strata_ask.base_url");
            expect(loaded.configWarnings?.join("\n")).toContain("/prefix_path/project/");
            expect(JSON.stringify(loaded.configWarnings)).not.toContain("project-key");
            const resolved = resolveOpenCodeStrataAsk(projectDir);
            expect(resolved).toEqual({
                baseUrl: "http://127.0.0.1:9",
                apiKey: "user-key",
                apiKeyEnv: null,
                model: "user-model",
                slotFile: "mc-mem-v1.bin",
                prefixPath: "/var/lib/strata/prefix.json",
                project: projectIdentity,
                maxTokens: 1024,
                timeoutMs: 1500,
                transientBudgetTokens: 2000,
                contextDocsBudgetTokens: 4000,
            });
        } finally {
            if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
            else process.env.XDG_CONFIG_HOME = previous;
            rmSync(xdg, { recursive: true, force: true });
            rmSync(projectDir, { recursive: true, force: true });
        }
    });

    it("treats a user substitution failure as disabled with zero network", async () => {
        const xdg = createTestTempDirFromPath(join(tmpdir(), "mc-strata-xdg-"));
        const projectDir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-proj-"));
        let calls = 0;
        const server = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            fetch() {
                calls++;
                return Response.json({ n_restored: 1 });
            },
        });
        mkdirSync(join(xdg, "cortexkit"), { recursive: true });
        writeFileSync(
            join(xdg, "cortexkit", "magic-context.jsonc"),
            JSON.stringify({
                memory: {
                    strata_ask: {
                        enabled: true,
                        base_url: String(server.url).replace(/\/$/, ""),
                        api_key: "still-valid",
                        model: "user-model",
                        slot_file: "mc-mem-v1.bin",
                        // Missing token expands to "", leaving a complete connection.
                        // substitution-failure must still disable it.
                        prefix_path: "/var/lib/strata/prefix.json{env:MC_STRATA_MISSING_LANG}",
                        project: "git:bound",
                    },
                },
            }),
        );
        const previous = process.env.XDG_CONFIG_HOME;
        const previousLang = process.env.MC_STRATA_MISSING_LANG;
        delete process.env.MC_STRATA_MISSING_LANG;
        process.env.XDG_CONFIG_HOME = xdg;
        try {
            expect(resolveOpenCodeStrataAsk(projectDir)).toBeNull();
            expect(calls).toBe(0);
        } finally {
            server.stop(true);
            if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
            else process.env.XDG_CONFIG_HOME = previous;
            if (previousLang === undefined) delete process.env.MC_STRATA_MISSING_LANG;
            else process.env.MC_STRATA_MISSING_LANG = previousLang;
            rmSync(xdg, { recursive: true, force: true });
            rmSync(projectDir, { recursive: true, force: true });
        }
    });

    it("treats a project parse failure as disabled", () => {
        const xdg = createTestTempDirFromPath(join(tmpdir(), "mc-strata-xdg-"));
        const projectDir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-proj-"));
        mkdirSync(join(xdg, "cortexkit"), { recursive: true });
        mkdirSync(join(projectDir, ".cortexkit"), { recursive: true });
        writeFileSync(
            join(xdg, "cortexkit", "magic-context.jsonc"),
            JSON.stringify({
                memory: {
                    strata_ask: {
                        enabled: true,
                        base_url: "http://127.0.0.1:9",
                        api_key: "user-key",
                        model: "user-model",
                        slot_file: "mc-mem-v1.bin",
                        prefix_path: "/var/lib/strata/prefix.json",
                        project: "git:bound",
                    },
                },
            }),
        );
        writeFileSync(join(projectDir, ".cortexkit", "magic-context.jsonc"), "{");
        const previous = process.env.XDG_CONFIG_HOME;
        process.env.XDG_CONFIG_HOME = xdg;
        try {
            expect(resolveOpenCodeStrataAsk(projectDir)).toBeNull();
        } finally {
            if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
            else process.env.XDG_CONFIG_HOME = previous;
            rmSync(xdg, { recursive: true, force: true });
            rmSync(projectDir, { recursive: true, force: true });
        }
    });
});

describe("tryStrataAsk", () => {
    const servers: Array<ReturnType<typeof Bun.serve>> = [];

    afterEach(() => {
        for (const server of servers) server.stop(true);
        servers.length = 0;
    });

    function serve(handler: (req: Request) => Promise<Response> | Response) {
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handler });
        servers.push(server);
        return server;
    }

    /** A real directory, so a fallback never writes its marker outside the test. */
    function tempPrefix(): { prefixPath: string; cleanup: () => void } {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-ask-"));
        return {
            prefixPath: join(directory, "prefix.json"),
            cleanup: () => rmSync(directory, { recursive: true, force: true }),
        };
    }

    const compositeBody = (content: string) => ({
        model: "qwen-test",
        messages: [{ role: "user", content }],
        max_tokens: 2048,
        stream: false,
        strata_session: { restore: "mc-mem-v1.bin", splice: true },
        chat_template_kwargs: { enable_thinking: false },
        temperature: 0.7,
        top_p: 0.8,
        top_k: 20,
        presence_penalty: 1.5,
    });

    it("locks the T4 template and sends it as the only turn of one composite splice request", async () => {
        const expectedTemplate =
            '{status}问题：{q}\n\n仅依据记忆库作答，只输出单个 JSON 对象（根须为 {}，勿包 [] 数组，勿加围栏）：\n{"answer":"简短结论","memoryIds":[123,456]}\n结论勿列编号或记忆摘要，保留疑因、可能等限定。编号仅取实际依据，按相关度降序，最多10条，无则[]；示例编号勿照抄。作废条目勿引，修正以新文为准。确实无相关信息时须严格答{"answer":"记忆库中无","memoryIds":[]}，勿附加解释。';
        expect(STRATA_ASK_T4).toBe(expectedTemplate);
        expect(PROMPTS.t4Fused).toBe(
            '{status}【期外材料】以下为经典检索所得非记忆来源之命中，乃补充依据，非记忆库正文：\n{materials}\n\n问题：{q}\n\n依据记忆库与期外材料作答，只输出单个 JSON 对象（根须为 {}，勿包 [] 数组，勿加围栏）：\n{"answer":"简短结论","memoryIds":[123,456]}\n结论勿列编号或记忆摘要，保留疑因、可能等限定。编号仅取实际依据之记忆，按相关度降序，最多10条，无则[]；示例编号勿照抄，勿为期外材料编造记忆编号。作废条目勿引，修正以新文为准。两者皆确实无相关信息时须严格答{"answer":"记忆库中无","memoryIds":[]}，勿附加解释。',
        );
        const seen: Array<{ path: string; body: unknown; auth: string | null }> = [];
        const server = serve(async (req) => {
            const url = new URL(req.url);
            seen.push({
                path: `${url.pathname}${url.search}`,
                body: await req.json(),
                auth: req.headers.get("Authorization"),
            });
            return Response.json({
                choices: [
                    {
                        message: {
                            content: JSON.stringify({ answer: "答案一行", memoryIds: [] }),
                            reasoning_content: "do-not-surface",
                        },
                    },
                ],
                session: {
                    restored: { tokens: 78 },
                    splice: { base_tokens: 77, delta_tokens: 28, resume: 78, resume_ok: true },
                },
            });
        });
        const result = await tryStrataAsk({
            query: "sqlite 在哪",
            config: connection(String(server.url).replace(/\/$/, "")),
        });
        expect(seen.map((row) => row.path)).toEqual(["/v1/chat/completions"]);
        expect(seen[0]?.auth).toBe("Bearer strata-test-key");
        // Spelled out literally, not through the production renderer: the
        // assertion must pin the wire shape independently of renderQueryMessage.
        expect(seen[0]?.body).toEqual(
            compositeBody(expectedTemplate.replace("{status}", "").replace("{q}", "sqlite 在哪")),
        );
        const messages = (seen[0]?.body as { messages: Array<{ role: string }> }).messages;
        expect(messages).toHaveLength(1);
        expect(messages[0]?.role).toBe("user");
        expect(STRATA_ASK_FOOTER).toBe(
            "——本答案由项目记忆缓存合成，可能融合期外材料摘要；记忆原文可按 #id 用 ctx_memory get，其余确切原文请用 ctx_expand 或显式 sources 参数",
        );
        expect(result).toBe(
            `答案：\n答案一行\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
        );
        expect(result).not.toContain("do-not-surface");
    });

    it("falls back with status unavailable without a splice when the sidecar is marked stale", async () => {
        const temp = tempPrefix();
        try {
            markSidecarStale(temp.prefixPath, "skipped_recovery");
            let requests = 0;
            const fetchImpl: typeof fetch = async () => {
                requests++;
                return Response.json({ choices: [{ message: { content: "stale answer" } }] });
            };
            expect(
                await tryStrataAskDetailed({
                    query: "memory query",
                    config: connection("http://127.0.0.1:9", { prefixPath: temp.prefixPath }),
                    fetchImpl,
                    statusDocument: null,
                }),
            ).toEqual({ status: "failed", reason: "status_unavailable" });
            expect(requests).toBe(0);
            writeFileSync(staleMarkerPathFor(temp.prefixPath), "{broken");
            expect(
                await tryStrataAskDetailed({
                    query: "memory query",
                    config: connection("http://127.0.0.1:9", { prefixPath: temp.prefixPath }),
                    fetchImpl,
                    statusDocument: null,
                }),
            ).toEqual({ status: "failed", reason: "status_unavailable" });
            expect(requests).toBe(0);
        } finally {
            temp.cleanup();
        }
    });

    it("returns classic memory hits without a splice when the stale marker cannot be read", async () => {
        const temp = tempPrefix();
        const db = createStatusDb();
        let requests = 0;
        const server = serve(() => {
            requests++;
            return Response.json({ choices: [{ message: { content: "stale answer" } }] });
        });
        try {
            insertMemory(db, {
                projectPath: "/repo/project",
                category: "RESEARCH",
                content: "where is the sqlite path /data/context.db",
            });
            const markerPath = staleMarkerPathFor(temp.prefixPath);
            mkdirSync(markerPath);
            expect(() => readFileSync(markerPath, "utf8")).toThrow();
            expect(readSidecarStale(temp.prefixPath)).toEqual({ reason: "invalid_marker", at: "" });
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                resolveStrataAsk: () =>
                    connection(String(server.url).replace(/\/$/, ""), {
                        prefixPath: temp.prefixPath,
                        project: "/repo/project",
                    }),
            });
            const context = { sessionID: "ses-search", directory: "/repo/project" } as never;
            for (const args of [
                { query: "sqlite path" },
                { query: "sqlite path", sources: ["memory"] },
            ]) {
                expect(await tools.ctx_search.execute(args, context)).toContain("/data/context.db");
            }
            expect(requests).toBe(0);
        } finally {
            closeQuietly(db);
            temp.cleanup();
        }
    });

    it("returns classic memory hits for a stale sidecar on both query routes", async () => {
        const temp = tempPrefix();
        const db = createStatusDb();
        let requests = 0;
        let status = 409;
        const server = serve(() => {
            requests++;
            return status === 409
                ? Response.json({ error: { type: "splice_stale" } }, { status })
                : Response.json({ error: { message: "splice_render_mismatch" } }, { status });
        });
        try {
            insertMemory(db, {
                projectPath: "/repo/project",
                category: "RESEARCH",
                content: "where is the sqlite path /data/context.db",
            });
            markSidecarStale(temp.prefixPath, "skipped_recovery");
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                resolveStrataAsk: () =>
                    connection(String(server.url).replace(/\/$/, ""), {
                        prefixPath: temp.prefixPath,
                        project: "/repo/project",
                    }),
            });
            const context = { sessionID: "ses-search", directory: "/repo/project" } as never;
            for (const args of [
                { query: "sqlite path" },
                { query: "sqlite path", sources: ["memory"] },
            ]) {
                expect(await tools.ctx_search.execute(args, context)).toContain("/data/context.db");
            }
            expect(requests).toBe(0);
            // A save may change the slot while its response is lost, leaving
            // only pending-write and no stale marker or updated sidecar.
            rmSync(staleMarkerPathFor(temp.prefixPath), { force: true });
            const slotPath = `${temp.prefixPath}.slot.bin`;
            const sidecarPath = `${slotPath}.tokens.json`;
            writeFileSync(slotPath, "new slot after save");
            writeFileSync(sidecarPath, "old sidecar");
            writeFileSync(`${temp.prefixPath}.pending-write.json`, "{}");
            expect(readSidecarStale(temp.prefixPath)).toBeNull();
            for (const args of [
                { query: "sqlite path" },
                { query: "sqlite path", sources: ["memory"] },
            ]) {
                expect(await tools.ctx_search.execute(args, context)).toContain("/data/context.db");
            }
            expect(requests).toBe(0);
            expect(readFileSync(slotPath, "utf8")).toBe("new slot after save");
            expect(readFileSync(sidecarPath, "utf8")).toBe("old sidecar");
            expect(readFileSync(`${temp.prefixPath}.pending-write.json`, "utf8")).toBe("{}");
            rmSync(`${temp.prefixPath}.pending-write.json`);
            for (status of [409, 400]) {
                rmSync(staleMarkerPathFor(temp.prefixPath), { force: true });
                expect(await tools.ctx_search.execute({ query: "sqlite path" }, context)).toContain(
                    "/data/context.db",
                );
                expect(readSidecarStale(temp.prefixPath)).not.toBeNull();
            }
            expect(requests).toBe(2);
        } finally {
            closeQuietly(db);
            temp.cleanup();
        }
    });

    it("distinguishes answered, miss and failed outcomes", async () => {
        let mode = "answered";
        const fetchImpl: typeof fetch = async () => {
            if (mode === "failed") return new Response(null, { status: 404 });
            return Response.json({
                choices: [
                    {
                        message: {
                            content:
                                mode === "miss"
                                    ? "记忆库中无"
                                    : JSON.stringify({ answer: "答案", memoryIds: [] }),
                        },
                    },
                ],
            });
        };
        const args = { query: "q", config: connection("http://127.0.0.1:9"), fetchImpl };
        expect(await tryStrataAskDetailed(args)).toEqual({
            status: "answered",
            text: `答案：\n答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
        });
        mode = "miss";
        expect(await tryStrataAskDetailed(args)).toEqual({ status: "miss" });
        mode = "failed";
        expect(await tryStrataAskDetailed(args)).toEqual({ status: "failed", reason: "http_404" });
    });

    it("validates strict JSON and exact miss payloads", async () => {
        let content = "";
        const fetchImpl: typeof fetch = async () =>
            Response.json({ choices: [{ message: { content } }] });
        const args = {
            query: "q",
            config: connection("http://127.0.0.1:9"),
            fetchImpl,
            statusDocument: null,
        };
        for (content of [
            "记忆库中无",
            "「记忆库中无」",
            JSON.stringify({ answer: "记忆库中无", memoryIds: [] }),
        ]) {
            expect(await tryStrataAskDetailed(args)).toEqual({ status: "miss" });
        }
        content = JSON.stringify({ answer: "记忆库中无", memoryIds: [], externalRefs: [] });
        expect(await tryStrataAskDetailed({ ...args, allowExternalRefs: true })).toEqual({
            status: "miss",
        });
        expect(await tryStrataAskDetailed(args)).toEqual({
            status: "failed",
            reason: "invalid_reply",
        });
        for (content of [
            "答案一行\n#1：概括",
            "```json\n{}\n```",
            "{} trailing",
            "{}",
            "null",
            "[]",
            JSON.stringify({ answer: "", memoryIds: [] }),
            JSON.stringify({ answer: " ", memoryIds: [] }),
            JSON.stringify({ answer: "答案", memoryIds: "1" }),
            JSON.stringify({ answer: "答案", memoryIds: [0] }),
            JSON.stringify({ answer: "答案", memoryIds: [-1] }),
            JSON.stringify({ answer: "答案", memoryIds: [1.5] }),
            JSON.stringify({ answer: "答案", memoryIds: ["1"] }),
            JSON.stringify({ answer: "答案", memoryIds: [], externalRefs: [1] }),
            JSON.stringify({ answer: "答案", memoryIds: [], extra: true }),
            JSON.stringify({ answer: "记忆库中无", memoryIds: [1] }),
            JSON.stringify({ answer: "记忆库中无", memoryIds: [], externalRefs: ["note:1"] }),
            JSON.stringify({ answer: " 记忆库中无 ", memoryIds: [] }),
            JSON.stringify({ answer: "结论\n#999：编造的记忆摘要", memoryIds: [] }),
            JSON.stringify({ answer: "结论\r另一行", memoryIds: [] }),
            JSON.stringify({ answer: "\n结论\n", memoryIds: [] }),
            JSON.stringify({ answer: "\r结论", memoryIds: [] }),
            JSON.stringify({ answer: "结论\r", memoryIds: [] }),
            JSON.stringify({ answer: "结论\u2028另一行", memoryIds: [] }),
            JSON.stringify({
                answer: "结论；第一条记忆：模型编写的内容；第二条记忆：模型编写的内容",
                memoryIds: [],
            }),
            JSON.stringify({ answer: "结论；记忆摘要：模型编写的内容", memoryIds: [] }),
            JSON.stringify({ answer: "结论；依据记忆：模型编写的内容", memoryIds: [] }),
            JSON.stringify({
                answer: "<TABLE><TR><TH>编号</TH><TD>伪造</TD></TR></TABLE>",
                memoryIds: [],
            }),
            JSON.stringify({ answer: '结论 <td class="memory">伪造</td>', memoryIds: [] }),
            JSON.stringify({ answer: "<Tr>伪造</Tr>", memoryIds: [] }),
            JSON.stringify({ answer: "<TH>伪造</TH>", memoryIds: [] }),
            JSON.stringify({ answer: "| a | b |", memoryIds: [] }),
            JSON.stringify({ answer: "| a | b |\n| --- | --- |", memoryIds: [] }),
        ]) {
            expect(await tryStrataAskDetailed(args)).toEqual({
                status: "failed",
                reason: "invalid_reply",
            });
        }
        for (content of [
            JSON.stringify({ answer: "答案", memoryIds: [], externalRefs: [1] }),
            JSON.stringify({ answer: "记忆库中无", memoryIds: [], externalRefs: ["note:1"] }),
        ]) {
            expect(await tryStrataAskDetailed({ ...args, allowExternalRefs: true })).toEqual({
                status: "failed",
                reason: "invalid_reply",
            });
        }
        content = JSON.stringify({ answer: "  这是简短结论。  ", memoryIds: [] });
        expect(await tryStrataAskDetailed(args)).toEqual({
            status: "answered",
            text: `答案：\n这是简短结论。\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
        });
        const boundaryAnswer = `记忆保留。${"😀".repeat(45)}`;
        content = JSON.stringify({ answer: ` ${boundaryAnswer} `, memoryIds: [] });
        expect(await tryStrataAskDetailed(args)).toEqual({
            status: "answered",
            text: `答案：\n${boundaryAnswer}\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
        });
        for (const answer of ["😀".repeat(51), "😀".repeat(200)]) {
            content = JSON.stringify({ answer, memoryIds: [] });
            expect(await tryStrataAskDetailed(args)).toEqual({
                status: "answered",
                text: `答案：\n${answer}\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
            });
        }
        for (const answer of ["相关调研记录在 #999。", "上游 PR #1271 与 Issue #1480 已登记。"]) {
            content = JSON.stringify({ answer, memoryIds: [] });
            expect(await tryStrataAskDetailed(args)).toEqual({
                status: "answered",
                text: `答案：\n${answer}\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
            });
        }
        content = JSON.stringify({
            answer: "仅来自期外材料",
            memoryIds: [],
            externalRefs: ["note:7"],
        });
        expect(await tryStrataAskDetailed({ ...args, transient: "[note] #7" })).toEqual({
            status: "answered",
            text: `答案：\n仅来自期外材料\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
        });
    });

    it("受控诊断的62字符答案经过真实解析并生成记忆表", async () => {
        const db = createStatusDb();
        const temp = tempPrefix();
        const answer =
            "pending-write 标记单独不等于实时重建（rebuilding 判定不可仅凭该标记）；标记存在时仍须允许恢复流程。";
        const memoryContent = "测试记忆：标记存在时允许恢复。";
        try {
            db.prepare(`INSERT INTO memories
                (id, project_path, category, content, normalized_hash, first_seen_at, created_at, updated_at, last_seen_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
                1231,
                "git:bound",
                "RESEARCH",
                memoryContent,
                computeNormalizedHash(memoryContent),
                1,
                1,
                1,
                1,
            );
            const fetchImpl: typeof fetch = async () =>
                Response.json({
                    choices: [
                        { message: { content: JSON.stringify({ answer, memoryIds: [1231] }) } },
                    ],
                });
            expect(Array.from(answer)).toHaveLength(62);
            expect(
                await tryStrataAskDetailed({
                    query: "测试问题",
                    config: connection("http://127.0.0.1:9", { prefixPath: temp.prefixPath }),
                    fetchImpl,
                    statusDocument: null,
                    db,
                }),
            ).toEqual({
                status: "answered",
                text: `答案：\n${answer}\n\n依据记忆：\n| 记忆编号 | 原文节选 |\n| --- | --- |\n| #1231 | ${memoryContent} |\n${STRATA_ASK_FOOTER}`,
            });
            const summary = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "概要：相关调研记录在 #999。",
            });
            const linkedAnswer = "相关调研记录在 #999。";
            const linkedFetch: typeof fetch = async () =>
                Response.json({
                    choices: [
                        {
                            message: {
                                content: JSON.stringify({
                                    answer: linkedAnswer,
                                    memoryIds: [summary.id],
                                }),
                            },
                        },
                    ],
                });
            expect(
                await tryStrataAskDetailed({
                    query: "测试问题",
                    config: connection("http://127.0.0.1:9", { prefixPath: temp.prefixPath }),
                    fetchImpl: linkedFetch,
                    statusDocument: null,
                    db,
                }),
            ).toEqual({
                status: "answered",
                text: `答案：\n${linkedAnswer}\n\n依据记忆：\n| 记忆编号 | 原文节选 |\n| --- | --- |\n| #${summary.id} | 概要：相关调研记录在 #999。 |\n${STRATA_ASK_FOOTER}`,
            });
        } finally {
            closeQuietly(db);
            temp.cleanup();
        }
    });

    it("renders only current project live memory content in model ID order", async () => {
        const db = createStatusDb();
        try {
            const first = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "第一行 | 管道\n第二行",
            });
            const long = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "😀".repeat(81),
            });
            const archived = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "已归档",
            });
            const foreign = insertMemory(db, {
                projectPath: "git:other",
                category: "RESEARCH",
                content: "不可见",
            });
            const expired = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "已过期",
            });
            db.prepare("UPDATE memories SET expires_at = ? WHERE id = ?").run(1, expired.id);
            const permanent = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "永久记忆",
            });
            updateMemoryStatus(db, archived.id, "archived");
            updateMemoryStatus(db, permanent.id, "permanent");
            let ids = [
                long.id,
                first.id,
                long.id,
                archived.id,
                foreign.id,
                expired.id,
                999999999,
                permanent.id,
            ];
            const fetchImpl: typeof fetch = async () =>
                Response.json({
                    choices: [
                        {
                            message: {
                                content: JSON.stringify({
                                    answer: "综合答案",
                                    memoryIds: ids,
                                    externalRefs: ["虚构来源"],
                                }),
                            },
                        },
                    ],
                });
            const args = {
                query: "q",
                config: connection("http://127.0.0.1:9"),
                fetchImpl,
                statusDocument: null,
                db,
                allowExternalRefs: true,
            };
            expect(await tryStrataAskDetailed(args)).toEqual({
                status: "answered",
                text: `答案：\n综合答案\n\n依据记忆：\n| 记忆编号 | 原文节选 |\n| --- | --- |\n| #${long.id} | ${"😀".repeat(81)} |\n| #${first.id} | 第一行 \\| 管道 第二行 |\n| #${permanent.id} | 永久记忆 |\n${STRATA_ASK_FOOTER}`,
            });
            ids = [archived.id, foreign.id, expired.id, 999999999];
            expect(await tryStrataAskDetailed(args)).toEqual({
                status: "answered",
                text: `答案：\n综合答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
            });
            ids = [first.id];
            const lookup = spyOn(storageMemory, "getMemoriesByIds").mockImplementation(() => {
                throw new Error("unreadable");
            });
            try {
                expect(await tryStrataAskDetailed(args)).toEqual({
                    status: "failed",
                    reason: "invalid_reply",
                });
            } finally {
                lookup.mockRestore();
            }
        } finally {
            closeQuietly(db);
        }
    });

    it("truncates over-budget excerpts safely by token budget and water-fills short rows first", () => {
        const longEmoji = "😀".repeat(1200);
        const [single] = formatEvidenceExcerpts([longEmoji], DEFAULT_EVIDENCE_BUDGET_TOKENS);
        expect(single).toBeDefined();
        expect(single!.endsWith("…")).toBe(true);
        expect(Buffer.from(single!, "utf8").toString("utf8")).toBe(single!);
        expect(estimateTokens(single!)).toBeLessThanOrEqual(DEFAULT_EVIDENCE_BUDGET_TOKENS);

        const shortA = "短记忆甲";
        const shortB = "短记忆乙 | 含管道";
        const longA = "甲".repeat(1500);
        const longB = "乙".repeat(1500);
        const excerpts = formatEvidenceExcerpts(
            [longA, shortA, longB, shortB],
            DEFAULT_EVIDENCE_BUDGET_TOKENS,
        );
        expect(excerpts[1]).toBe(shortA);
        expect(excerpts[3]).toBe("短记忆乙 \\| 含管道");
        expect(excerpts[0]!.endsWith("…")).toBe(true);
        expect(excerpts[2]!.endsWith("…")).toBe(true);
        const totalTokens = excerpts.reduce((sum, text) => sum + estimateTokens(text), 0);
        expect(totalTokens).toBeLessThanOrEqual(DEFAULT_EVIDENCE_BUDGET_TOKENS);
    });

    it("caps verified evidence memories at 10 without letting invalid IDs steal slots", async () => {
        const db = createStatusDb();
        try {
            const live = Array.from({ length: 11 }, (_, idx) =>
                insertMemory(db, {
                    projectPath: "git:bound",
                    category: "RESEARCH",
                    content: `有效记忆 ${idx + 1}`,
                }),
            );
            const archived = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "已归档记忆",
            });
            updateMemoryStatus(db, archived.id, "archived");
            const ids = [
                live[0]!.id,
                archived.id,
                live[1]!.id,
                999999999,
                ...live.slice(2).map((m) => m.id),
            ];
            const fetchImpl: typeof fetch = async () =>
                Response.json({
                    choices: [
                        {
                            message: {
                                content: JSON.stringify({
                                    answer: "综合答案",
                                    memoryIds: ids,
                                }),
                            },
                        },
                    ],
                });
            const outcome = await tryStrataAskDetailed({
                query: "q",
                config: connection("http://127.0.0.1:9"),
                fetchImpl,
                statusDocument: null,
                db,
            });
            const expectedRows = live
                .slice(0, STRATA_ASK_MAX_EVIDENCE_MEMORIES)
                .map((m, idx) => `| #${m.id} | 有效记忆 ${idx + 1} |`)
                .join("\n");
            expect(outcome).toEqual({
                status: "answered",
                text: `答案：\n综合答案\n\n依据记忆：\n| 记忆编号 | 原文节选 |\n| --- | --- |\n${expectedRows}\n${STRATA_ASK_FOOTER}`,
            });
        } finally {
            closeQuietly(db);
        }
    });

    it("places transient materials before the question inside the single query turn", async () => {
        const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
        const fetchImpl: typeof fetch = async (_input, init) => {
            bodies.push(JSON.parse(String(init?.body)));
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            });
        };
        const args = { query: "哪里", config: connection("http://127.0.0.1:9"), fetchImpl };
        await tryStrataAskDetailed(args);
        await tryStrataAskDetailed({ ...args, transient: "" });
        await tryStrataAskDetailed({ ...args, transient: "[message] ord=42 :: 材料 {q}" });
        const plain = [
            {
                role: "user",
                content: STRATA_ASK_T4.replace("{status}", "").replace("{q}", "哪里"),
            },
        ];
        expect(bodies[0]?.messages).toEqual(plain);
        expect(bodies[1]?.messages).toEqual(plain);
        const fused = bodies[2]!.messages;
        expect(fused).toHaveLength(1);
        const content = fused[0]!.content;
        expect(content).toContain("【期外材料】");
        expect(content).toContain("[message] ord=42 :: 材料 {q}");
        expect(content).toContain("问题：哪里");
        expect(content.indexOf("ord=42")).toBeLessThan(content.indexOf("问题：哪里"));
        expect(content).not.toContain("externalRefs");
    });

    it("asks for no reasoning and adds only the session field to the chat body", async () => {
        const seen: Array<{ path: string; body: Record<string, unknown> }> = [];
        const fetchImpl: typeof fetch = async (input, init) => {
            seen.push({
                path: new URL(String(input)).pathname,
                body: JSON.parse(String(init?.body)),
            });
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            });
        };
        await tryStrataAskDetailed({
            query: "q",
            config: connection("http://127.0.0.1:9"),
            fetchImpl,
        });
        expect(seen.map((row) => row.path)).toEqual(["/v1/chat/completions"]);
        expect(JSON.stringify(strataNoThinking())).toBe(
            '{"chat_template_kwargs":{"enable_thinking":false}}',
        );
        const body = seen[0]!.body;
        const { model, messages, max_tokens, stream, strata_session } = body;
        // No other field appears, and the existing four keep their values.
        expect(body).toEqual({
            model,
            messages,
            max_tokens,
            stream,
            strata_session,
            chat_template_kwargs: { enable_thinking: false },
            temperature: 0.7,
            top_p: 0.8,
            top_k: 20,
            presence_penalty: 1.5,
        });
        expect(strata_session).toEqual({ restore: "mc-mem-v1.bin", splice: true });
        expect(model).toBe("qwen-test");
        expect(max_tokens).toBe(2048);
        expect(stream).toBe(false);
        expect(messages).toEqual([
            {
                role: "user",
                content: STRATA_ASK_T4.replace("{status}", "").replace("{q}", "q"),
            },
        ]);
    });

    it("carries the same single splice turn on the responses wire and reads its reply", async () => {
        const seen: Array<{ path: string; body: unknown; auth: string | null }> = [];
        const logged = spyOn(logger, "log").mockImplementation(() => {});
        const server = serve(async (req) => {
            seen.push({
                path: new URL(req.url).pathname,
                body: await req.json(),
                auth: req.headers.get("Authorization"),
            });
            return Response.json({
                output: [
                    {
                        type: "reasoning",
                        content: [{ type: "reasoning_text", text: "do-not-surface" }],
                    },
                    {
                        type: "message",
                        role: "assistant",
                        content: [
                            { type: "output_text", text: '{"answer":"答' },
                            { type: "output_text", text: '案一行","memoryIds":[]}' },
                        ],
                    },
                ],
                session: {
                    restored: { tokens: 78 },
                    splice: { base_tokens: 77, delta_tokens: 28, resume: 77, resume_ok: false },
                },
            });
        });
        try {
            const result = await tryStrataAsk({
                query: "sqlite 在哪",
                config: connection(String(server.url).replace(/\/$/, ""), {
                    wireApi: "responses",
                }),
            });
            expect(seen.map((row) => row.path)).toEqual(["/v1/responses"]);
            expect(seen[0]?.auth).toBe("Bearer strata-test-key");
            expect(seen[0]?.body).toEqual({
                model: "qwen-test",
                input: [
                    {
                        type: "message",
                        role: "user",
                        content: renderQueryMessage("sqlite 在哪"),
                    },
                ],
                max_output_tokens: 2048,
                store: false,
                stream: false,
                strata_session: { restore: "mc-mem-v1.bin", splice: true },
                reasoning: { effort: "none" },
                temperature: 0.7,
                top_p: 0.8,
                top_k: 20,
                presence_penalty: 1.5,
            });
            // Only the message item's output_text parts reach the answer, joined.
            expect(result).toBe(
                `答案：\n答案一行\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
            );
            expect(result).not.toContain("do-not-surface");
            // The responses reply's session block is read like the chat one's.
            expect(JSON.stringify(logged.mock.calls)).toContain("splice resume missed");
        } finally {
            logged.mockRestore();
        }
    });

    it("treats a responses reply with no output items as an invalid reply", async () => {
        const fetchImpl: typeof fetch = async () => Response.json({ output: [] });
        expect(
            await tryStrataAskDetailed({
                query: "q",
                config: connection("http://127.0.0.1:9", { wireApi: "responses" }),
                fetchImpl,
                statusDocument: null,
            }),
        ).toEqual({ status: "failed", reason: "invalid_reply" });
    });

    it("treats a responses reply without an output_text part as an invalid reply", async () => {
        let output: unknown[] = [];
        const fetchImpl: typeof fetch = async () => Response.json({ output });
        const config = connection("http://127.0.0.1:9", { wireApi: "responses" });
        for (output of [
            // A reasoning item only: its text is not the answer.
            [{ type: "reasoning", content: [{ type: "reasoning_text", text: "想一想" }] }],
            // A message item with no output_text part. A refusal is not the
            // answer either, even when it quotes the exact miss string.
            [
                {
                    type: "message",
                    role: "assistant",
                    content: [{ type: "refusal", refusal: "记忆库中无" }],
                },
            ],
        ]) {
            expect(
                await tryStrataAskDetailed({ query: "q", config, fetchImpl, statusDocument: null }),
            ).toEqual({ status: "failed", reason: "invalid_reply" });
        }
    });

    it("marks the sidecar stale on a responses splice failure exactly like the chat wire", async () => {
        const tmp = tempPrefix();
        const rows: Array<{ path: string; body: { strata_session?: unknown } }> = [];
        const server = serve(async (req) => {
            rows.push({
                path: new URL(req.url).pathname,
                body: (await req.json()) as { strata_session?: unknown },
            });
            return Response.json(
                { error: { type: "splice_stale", message: "sidecar cannot splice" } },
                { status: 409 },
            );
        });
        try {
            const result = await tryStrataAskDetailed({
                query: "q",
                config: connection(String(server.url).replace(/\/$/, ""), {
                    prefixPath: tmp.prefixPath,
                    wireApi: "responses",
                }),
                statusDocument: null,
            });
            expect(result).toEqual({ status: "failed", reason: "http_409" });
            expect(rows.map((row) => row.path)).toEqual(["/v1/responses"]);
            expect(rows[0]?.body.strata_session).toEqual({
                restore: "mc-mem-v1.bin",
                splice: true,
            });
            expect(readSidecarStale(tmp.prefixPath)?.reason).toBe("splice_stale");
        } finally {
            tmp.cleanup();
        }
    });

    it("keeps the chat wire for an explicit chat value", async () => {
        const seen: Array<{ path: string; body: Record<string, unknown> }> = [];
        const fetchImpl: typeof fetch = async (input, init) => {
            seen.push({
                path: new URL(String(input)).pathname,
                body: JSON.parse(String(init?.body)) as Record<string, unknown>,
            });
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            });
        };
        const query = { query: "q", fetchImpl, statusDocument: null };
        const defaulted = await tryStrataAskDetailed({
            ...query,
            config: connection("http://127.0.0.1:9"),
        });
        const explicit = await tryStrataAskDetailed({
            ...query,
            config: connection("http://127.0.0.1:9", { wireApi: "chat" }),
        });
        expect(seen.map((row) => row.path)).toEqual([
            "/v1/chat/completions",
            "/v1/chat/completions",
        ]);
        // Absent and "chat" are one wire: the same body, byte for byte.
        expect(seen[1]?.body).toEqual(seen[0]?.body);
        expect(explicit).toEqual(defaulted);
        expect(seen[0]?.body.input).toBeUndefined();
        expect(seen[0]?.body.messages).toEqual([
            { role: "user", content: renderQueryMessage("q") },
        ]);
    });

    it("returns null for an exact miss, empty content, 404, 401 and malformed JSON", async () => {
        const key = "strata-secret-key-should-not-leak";
        const logged = spyOn(logger, "log").mockImplementation(() => {});
        const calls: string[] = [];
        let mode = "miss";
        const server = serve(async (req) => {
            const url = new URL(req.url);
            calls.push(url.pathname);
            if (mode === "404") return new Response(key, { status: 404 });
            if (mode === "401") return new Response(key, { status: 401 });
            if (mode === "empty") {
                return Response.json({
                    choices: [{ message: { content: "  ", reasoning_content: key } }],
                });
            }
            if (mode === "quoted") {
                return Response.json({ choices: [{ message: { content: "「记忆库中无」" } }] });
            }
            if (mode === "malformed") return new Response("not-json", { status: 200 });
            return Response.json({ choices: [{ message: { content: "记忆库中无" } }] });
        });
        const config = connection(String(server.url).replace(/\/$/, ""), { apiKey: key });
        try {
            expect(await tryStrataAsk({ query: "q", config })).toBeNull();
            mode = "quoted";
            expect(await tryStrataAsk({ query: "q", config })).toBeNull();
            mode = "empty";
            expect(await tryStrataAsk({ query: "q", config })).toBeNull();
            mode = "404";
            expect(await tryStrataAsk({ query: "q", config })).toBeNull();
            mode = "401";
            expect(await tryStrataAsk({ query: "q", config })).toBeNull();
            mode = "malformed";
            expect(await tryStrataAsk({ query: "q", config })).toBeNull();
            // The composite path is the only network call: no restore follow-up.
            expect(calls.filter((path) => path === "/v1/chat/completions")).toHaveLength(6);
            expect(calls.filter((path) => path === "/slots/0")).toHaveLength(0);
            const dumped = JSON.stringify(logged.mock.calls);
            expect(dumped).not.toContain(key);
            expect(dumped).not.toContain("not-json");
        } finally {
            logged.mockRestore();
        }
    });

    it("marks the sidecar stale on a splice failure and falls back to classic retrieval", async () => {
        const rows: Array<{ path: string; raw: string }> = [];
        let mode: "splice_stale" | "splice_base_seam" | "splice_render_mismatch" = "splice_stale";
        const server = serve(async (req) => {
            const url = new URL(req.url);
            rows.push({ path: `${url.pathname}${url.search}`, raw: await req.text() });
            if (mode === "splice_render_mismatch") {
                return Response.json(
                    {
                        error: {
                            type: "invalid_request_error",
                            message: "splice_render_mismatch: no anchor",
                        },
                    },
                    { status: 400 },
                );
            }
            return Response.json(
                { error: { type: mode, message: "sidecar cannot splice" } },
                { status: 409 },
            );
        });
        const baseUrl = String(server.url).replace(/\/$/, "");
        const expected = {
            splice_stale: "http_409",
            splice_base_seam: "http_409",
            splice_render_mismatch: "http_400",
        } as const;
        const tmp = tempPrefix();
        try {
            for (const reason of [
                "splice_stale",
                "splice_base_seam",
                "splice_render_mismatch",
            ] as const) {
                mode = reason;
                rmSync(staleMarkerPathFor(tmp.prefixPath), { force: true });
                rows.length = 0;
                const result = await tryStrataAskDetailed({
                    query: "q",
                    config: connection(baseUrl, { prefixPath: tmp.prefixPath }),
                });
                // The failed splice is the only request: classic retrieval answers,
                // and the rebuild is left to the write side.
                expect(result).toEqual({ status: "failed", reason: expected[reason] });
                expect(rows.map((row) => row.path)).toEqual(["/v1/chat/completions"]);
                expect(
                    (JSON.parse(rows[0]!.raw) as { strata_session: unknown }).strata_session,
                ).toEqual({ restore: "mc-mem-v1.bin", splice: true });
                expect(readSidecarStale(tmp.prefixPath)?.reason).toBe(reason);
            }
        } finally {
            tmp.cleanup();
        }
    });

    it("treats a 409 model_busy as a plain failure and leaves no stale marker", async () => {
        const tmp = tempPrefix();
        const seen: string[] = [];
        const server = serve((req) => {
            seen.push(new URL(req.url).pathname);
            return Response.json(
                { error: { type: "model_busy", message: "busy" } },
                { status: 409 },
            );
        });
        try {
            const result = await tryStrataAskDetailed({
                query: "q",
                config: connection(String(server.url).replace(/\/$/, ""), {
                    prefixPath: tmp.prefixPath,
                }),
            });
            expect(result).toEqual({ status: "failed", reason: "http_409" });
            expect(seen).toEqual(["/v1/chat/completions"]);
            expect(readSidecarStale(tmp.prefixPath)).toBeNull();
        } finally {
            tmp.cleanup();
        }
    });

    it("returns null on timeout without leaving the queue stuck", async () => {
        const server = serve(() => new Promise<Response>(() => {}));
        const result = await tryStrataAsk({
            query: "q",
            config: connection(String(server.url).replace(/\/$/, ""), { timeoutMs: 80 }),
        });
        expect(result).toBeNull();
        const follow = serve(async () =>
            Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            }),
        );
        expect(
            await tryStrataAsk({
                query: "q",
                config: connection(String(follow.url).replace(/\/$/, "")),
            }),
        ).toContain(STRATA_ASK_FOOTER);
    });

    it("serializes concurrent composite queries", async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let started = 0;
        const fetchImpl: typeof fetch = async () => {
            started++;
            const index = started;
            if (index === 1) await gate;
            return Response.json({
                choices: [
                    {
                        message: {
                            content: JSON.stringify({ answer: `一行答案${index}`, memoryIds: [] }),
                        },
                    },
                ],
            });
        };
        const config = connection("http://127.0.0.1:9");
        const first = tryStrataAsk({ query: "one", config, fetchImpl });
        for (let i = 0; i < 50 && started < 1; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const second = tryStrataAsk({ query: "two", config, fetchImpl });
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(started).toBe(1);
        release();
        const [a, b] = await Promise.all([first, second]);
        expect(a).toContain(STRATA_ASK_FOOTER);
        expect(b).toContain(STRATA_ASK_FOOTER);
        expect(started).toBe(2);
    });

    it("rejects a 2xx composite body that is not a chat completion", async () => {
        const bodies: unknown[] = [{}, null, { error: "no" }, { choices: [] }];
        let index = 0;
        const server = serve(() => {
            const body = bodies[index];
            index++;
            return Response.json(body);
        });
        const config = connection(String(server.url).replace(/\/$/, ""));
        for (let i = 0; i < bodies.length; i++) {
            expect(await tryStrataAsk({ query: "q", config })).toBeNull();
        }
        expect(index).toBe(bodies.length);
    });

    it("aborts a queued call without waiting for the in-flight request", async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let started = 0;
        const fetchImpl: typeof fetch = async () => {
            started++;
            if (started === 1) await gate;
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "一行答案", memoryIds: [] }) } },
                ],
            });
        };
        const config = connection("http://127.0.0.1:9");
        const first = tryStrataAsk({ query: "one", config, fetchImpl });
        for (let i = 0; i < 50 && started < 1; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const controller = new AbortController();
        const second = tryStrataAsk({
            query: "two",
            config,
            fetchImpl,
            signal: controller.signal,
        });
        controller.abort();
        expect(await second).toBeNull();
        expect(started).toBe(1);
        release();
        expect(await first).toContain(STRATA_ASK_FOOTER);
    });

    it("gives each query its own timeout signal", async () => {
        const signals: AbortSignal[] = [];
        const fetchImpl: typeof fetch = async (_input, init) => {
            if (init?.signal) signals.push(init.signal);
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "一行答案", memoryIds: [] }) } },
                ],
            });
        };
        const config = connection("http://127.0.0.1:9");
        expect(await tryStrataAsk({ query: "one", config, fetchImpl })).toContain(
            STRATA_ASK_FOOTER,
        );
        expect(await tryStrataAsk({ query: "two", config, fetchImpl })).toContain(
            STRATA_ASK_FOOTER,
        );
        // One request per query, and no two queries share a deadline.
        expect(signals).toHaveLength(2);
        expect(new Set(signals).size).toBe(2);
    });

    it("places the stale marker beside the prefix file it belongs to", () => {
        const prefixPath = join(tmpdir(), "mc-strata-marker", "prefix.json");
        expect(staleMarkerPathFor(prefixPath)).toBe(
            join(tmpdir(), "mc-strata-marker", "prefix.json.sidecar-stale.json"),
        );
    });
});

describe("strata status document", () => {
    const AT = "2026-11-01T00:00:00.000Z";
    const memoryView = (id: number, content: string): StatusMemoryView => ({
        id,
        category: "RESEARCH",
        content,
        updatedAt: Date.parse("2026-10-01T00:00:00.000Z"),
    });
    const change = (op: StatusChange["op"], id: number): StatusChange => ({ op, id, ts: AT });

    it("renders the ledger rows in the archive's own 增 / 正 / 讣 shapes", () => {
        const memories = new Map<number, StatusMemoryView>([
            [7, memoryView(7, "新的正文")],
            [8, memoryView(8, "改后的正文")],
        ]);
        const block = buildStrataStatusBlock(
            [change("add", 7), change("update", 8), change("remove", 9)],
            memories,
        );
        expect(block).not.toBeNull();
        expect(block!.kept).toBe(3);
        expect(block!.omitted).toBe(0);
        expect(block!.text).toContain("【近期记忆变更】");
        expect(block!.text).toContain(
            `〔${AT}〕增：\n#7 [RESEARCH] 〔2026-10-01T00:00:00.000Z〕：\n新的正文`,
        );
        expect(block!.text).toContain(`〔${AT}〕正：#8 已修改为：「改后的正文」，上文旧文作废`);
        expect(block!.text).toContain(`〔${AT}〕讣：#9 已删除/已归档，上文同号条目作废`);
    });

    it("renders an archived remove but refuses restored and permanent removes", () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-restore-"));
        const prefixPath = join(directory, "prefix.json");
        const db = createStatusDb();
        const config = connection("http://127.0.0.1:9", { prefixPath });
        try {
            const restored = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "restored memory",
            });
            const archived = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "archived memory",
            });
            const permanent = insertMemory(db, {
                projectPath: "git:bound",
                category: "RESEARCH",
                content: "permanent memory",
            });
            updateMemoryStatus(db, permanent.id, "permanent");
            updateMemoryStatus(db, restored.id, "archived");
            updateMemoryStatus(db, restored.id, "active");
            updateMemoryStatus(db, archived.id, "archived");
            const ledgerPath = statusChangesPathFor(prefixPath, config.slotFile);
            const remove = (id: number) =>
                `${JSON.stringify({ op: "remove", id, kind: "archive", ts: AT })}\n`;
            writeFileSync(ledgerPath, remove(archived.id));
            const result = readStrataStatusDocument(config, db);
            if (!result.ok) throw new Error("expected readable status");
            expect(result.text).toContain(`讣：#${archived.id} 已删除/已归档`);

            // Even a restore without a known edit cannot prove slot content is
            // current; a permanent memory is live and must receive the same guard.
            writeFileSync(ledgerPath, remove(restored.id) + remove(archived.id));
            expect(readStrataStatusDocument(config, db)).toEqual({ ok: false });
            writeFileSync(ledgerPath, remove(permanent.id));
            expect(readStrataStatusDocument(config, db)).toEqual({ ok: false });
        } finally {
            closeQuietly(db);
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("renders the remove or update even when an add is recorded early or late", async () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-last-row-"));
        const prefixPath = join(directory, "prefix.json");
        const config = connection("http://127.0.0.1:9", { prefixPath });
        const ledgerPath = statusChangesPathFor(prefixPath, config.slotFile);
        const db = createStatusDb();
        const requests: string[] = [];
        const fetchImpl: typeof fetch = async (_input, init) => {
            const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
            requests.push(body.messages[0]!.content);
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            });
        };
        try {
            const archived = insertMemory(db, {
                projectPath: config.project,
                category: "RESEARCH",
                content: "slot archived text",
            });
            const updated = insertMemory(db, {
                projectPath: config.project,
                category: "RESEARCH",
                content: "slot old text",
            });
            updateMemoryStatus(db, archived.id, "archived");
            const newContent = "slot new text";
            updateMemoryContent(db, updated.id, newContent, computeNormalizedHash(newContent));
            const row = (op: string, id: number) =>
                JSON.stringify({ op, id, ts: AT, ...(op === "remove" ? { kind: "archive" } : {}) });
            const added = [row("add", archived.id), row("add", updated.id)];
            const changed = [row("remove", archived.id), row("update", updated.id)];
            for (const rows of [
                [...added, ...changed],
                [...changed, ...added],
            ]) {
                writeFileSync(ledgerPath, `${rows.join("\n")}\n`);
                const result = readStrataStatusDocument(config, db);
                if (!result.ok) throw new Error("expected readable status");
                expect(result.text).toContain(`讣：#${archived.id} 已删除/已归档`);
                expect(result.text).toContain(
                    `正：#${updated.id} 已修改为：「${newContent}」，上文旧文作废`,
                );
                expect(result.text).not.toContain("增：");
                const outcome = await tryStrataAskDetailed({
                    query: "问",
                    config,
                    fetchImpl,
                    statusDocument: () => readStrataStatusDocument(config, db),
                });
                expect(outcome.status).toBe("answered");
                expect(requests.at(-1)).toContain(result.text!);
            }
            expect(requests).toHaveLength(2);
            // If a dashboard restores an archived memory without a new ledger
            // row, its retained remove must fail closed rather than hide it.
            updateMemoryStatus(db, archived.id, "active");
            expect(readStrataStatusDocument(config, db)).toEqual({ ok: false });
            expect(
                await tryStrataAskDetailed({
                    query: "问",
                    config,
                    fetchImpl,
                    statusDocument: () => readStrataStatusDocument(config, db),
                }),
            ).toEqual({ status: "failed", reason: "status_unavailable" });
            expect(requests).toHaveLength(2);
        } finally {
            closeQuietly(db);
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("selects rows before pricing: vanished adds and restored removes vanish, updates become obits", () => {
        const live = memoryView(1, "live");
        const memories = new Map([[1, live]]);
        expect(renderStatusRow(change("add", 4), null)).toBeNull();
        expect(renderStatusRow(change("remove", 1), live)).toBeNull();
        const update = renderStatusRow(change("update", 2), null)!;
        const remove = renderStatusRow(change("remove", 3), null)!;
        expect(update).toContain("讣：#2 ");
        expect(remove).toContain("讣：#3 ");
        // Distinct ids prevent ledger reduction from masking row selection.
        const rows = [
            change("add", 4),
            change("remove", 1),
            change("update", 2),
            change("remove", 3),
        ];
        const budget = estimateTokens([update, remove].join("\n\n"));
        const block = buildStrataStatusBlock(rows, memories, budget)!;
        expect(block.kept).toBe(2);
        expect(block.omitted).toBe(0);
        expect(block.text).toContain(update);
        expect(block.text).toContain(remove);
    });

    it("matches the write-side boundary batch of archived adds", () => {
        const ts = "2026-10-30T00:00:00.000Z";
        const obit = (id: number) => `〔${ts}〕讣：#${id} 已删除/已归档，上文同号条目作废`;
        const ghosts: StatusChange[] = [];
        while (
            estimateTokens([obit(1), ...ghosts.map((row) => obit(row.id))].join("\n\n")) <= 2000
        ) {
            ghosts.push({ op: "add", id: ghosts.length + 2, ts });
        }
        const rows: StatusChange[] = [...ghosts, { op: "remove", id: 1, kind: "archive", ts }];
        const block = buildStrataStatusBlock(rows, new Map(), 2000)!;
        expect(estimateTokens(obit(1))).toBeLessThanOrEqual(2000);
        expect(
            estimateTokens([obit(1), ...ghosts.map((row) => obit(row.id))].join("\n\n")),
        ).toBeGreaterThan(2000);
        expect(block.kept).toBe(1);
        expect(block.omitted).toBe(0);
        expect(block.text).toContain(obit(1));
    });

    it("pins both ledger parsers to the shared corpus, including skipped torn lines", () => {
        for (const fixture of STATUS_LEDGER_FIXTURES) {
            const queryRows = parseStatusChanges(fixture.raw);
            const write = parseChanges(fixture.raw);
            const nonblank = fixture.raw
                .split("\n")
                .filter((line) => line.trim().length > 0).length;
            expect(queryRows).toEqual(fixture.changes);
            expect(write.changes).toEqual(queryRows);
            expect(write.skipped).toBe(nonblank - queryRows.length);
        }
    });

    it("rejects every skipped non-empty ledger line while accepting clean corpus rows", () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-corrupt-"));
        const prefixPath = join(directory, "prefix.json");
        const config = connection("http://127.0.0.1:9", { prefixPath });
        const ledgerPath = statusChangesPathFor(prefixPath, config.slotFile);
        const db = createStatusDb();
        try {
            for (const fixture of STATUS_LEDGER_FIXTURES) {
                writeFileSync(ledgerPath, fixture.raw);
                const result = readStrataStatusDocument(config, db);
                expect(result.ok).toBe(parseChanges(fixture.raw).skipped === 0);
            }
        } finally {
            closeQuietly(db);
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("keeps the block ahead of materials and question, and omits it byte-identically when empty", () => {
        const block = buildStrataStatusBlock([change("remove", 9)], new Map())!;
        expect(block.text.endsWith("\n\n")).toBe(true);
        const single = renderQueryMessage("问", undefined, block.text);
        expect(single.startsWith(block.text)).toBe(true);
        expect(single.indexOf("【近期记忆变更】")).toBeLessThan(single.indexOf("问题：问"));
        const fused = renderQueryMessage("问", "[message] ord=3 :: 材料", block.text);
        expect(fused.indexOf("【近期记忆变更】")).toBeLessThan(fused.indexOf("【期外材料】"));
        expect(fused.indexOf("【期外材料】")).toBeLessThan(fused.indexOf("问题：问"));
        expect(buildStrataStatusBlock([], new Map())).toBeNull();
        const plain = renderQueryMessage("问");
        expect(plain).not.toContain("近期记忆变更");
        expect(plain.startsWith("问题：问\n\n仅依据记忆库作答")).toBe(true);
        expect(renderQueryMessage("问", undefined, "")).toBe(plain);
    });

    it("drops the oldest rows first when the ledger exceeds its budget", () => {
        // The cap the renderer prices against, apart from the transient budget.
        expect(DEFAULT_STATUS_BUDGET_TOKENS).toBe(2000);
        const rows = Array.from({ length: 30 }, (_, index) => change("update", index + 1));
        const memories = new Map(
            rows.map((row) => [row.id, memoryView(row.id, "很长的记忆正文".repeat(40))]),
        );
        // The price both sides of the ledger measure: flow rows only, no header.
        const price = (list: readonly StatusChange[]) =>
            estimateTokens(
                list
                    .map((row) => renderStatusRow(row, memories.get(row.id) ?? null))
                    .filter((row): row is string => row !== null)
                    .join("\n\n"),
            );
        // Three rows are the whole budget — priced on the newest three, the very
        // rows that must fit: they are kept, the oldest twenty-seven are dropped,
        // and the block says how many it dropped.
        const budget = price(rows.slice(-3));
        const block = buildStrataStatusBlock(rows, memories, budget)!;
        expect(block.kept).toBe(3);
        expect(block.omitted).toBe(27);
        expect(block.kept + block.omitted).toBe(rows.length);
        // The cap is hard on the priced rows, and the newest rows are the ones kept.
        expect(price(rows.slice(-block.kept))).toBeLessThanOrEqual(budget);
        expect(block.text).toContain(`更早的 ${block.omitted} 条变动未载入，已省略`);
        expect(block.text).toContain("#30 已修改为");
        expect(block.text).not.toContain("#1 已修改为");
        // A ledger whose newest row alone cannot fit yields no block at all.
        expect(buildStrataStatusBlock(rows.slice(0, 1), memories, 1)).toBeNull();
        // A whole small ledger fits the default cap without a truncation note.
        expect(buildStrataStatusBlock([change("remove", 9)], new Map())!.omitted).toBe(0);
        // The default 2000-token cap truncates this ledger, newest rows kept.
        const capped = buildStrataStatusBlock(rows, memories)!;
        expect(capped.kept).toBeGreaterThan(0);
        expect(capped.omitted).toBeGreaterThan(0);
        expect(capped.kept + capped.omitted).toBe(rows.length);
        expect(price(rows.slice(-capped.kept))).toBeLessThanOrEqual(DEFAULT_STATUS_BUDGET_TOKENS);
        expect(capped.text).toContain(`更早的 ${capped.omitted} 条变动未载入，已省略`);
        expect(capped.text).toContain("#30 已修改为");
    });

    it("prices flow rows only, exactly like the write side, so a fitting ledger is never truncated for the header", () => {
        const rows = Array.from({ length: 8 }, (_, index) => change("remove", index + 1));
        const rowText = (list: readonly StatusChange[]) =>
            list
                .map((row) => renderStatusRow(row, null))
                .filter((row): row is string => row !== null)
                .join("\n\n");
        const rowsPrice = estimateTokens(rowText(rows));
        // The composed block — header plus rows — is strictly larger than the rows
        // alone; header-inclusive pricing would truncate (or null) this block even
        // though the write side measures these very same rows as under the cap.
        const composedPrice = estimateTokens(
            PROMPTS.statusBlock.replace("{rows}", () => rowText(rows)),
        );
        expect(composedPrice).toBeGreaterThan(rowsPrice);
        const block = buildStrataStatusBlock(rows, new Map(), rowsPrice);
        expect(block).not.toBeNull();
        expect(block!.omitted).toBe(0);
        expect(block!.kept).toBe(rows.length);
        expect(block!.text).toContain("讣：#8 已删除/已归档，上文同号条目作废");
    });

    it("reads the ledger beside prefix_path and sends it inside the single query turn", async () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-status-"));
        const prefixPath = join(directory, "prefix.json");
        const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
        const fetchImpl: typeof fetch = async (_input, init) => {
            bodies.push(JSON.parse(String(init?.body)));
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            });
        };
        const config = () => connection("http://127.0.0.1:9", { prefixPath });
        const ledgerPath = statusChangesPathFor(prefixPath, "mc-mem-v1.bin");
        const plain = [{ role: "user", content: renderQueryMessage("问") }];
        const db = createStatusDb();
        try {
            // No ledger: the turn is exactly the pre-block one.
            await tryStrataAskDetailed({ query: "问", config: config(), fetchImpl });
            expect(bodies[0]?.messages).toEqual(plain);
            // Blank lines are not ledger rows, so the turn stays byte-identical.
            writeFileSync(ledgerPath, "\n   \n");
            expect(readStrataStatusDocument(config(), db)).toEqual({ ok: true, text: null });
            await tryStrataAskDetailed({ query: "问", config: config(), fetchImpl });
            expect(bodies[1]?.messages).toEqual(plain);
            // A torn line may hide a change: fail before any cache request.
            writeFileSync(ledgerPath, '\n{"op":"ad');
            expect(readStrataStatusDocument(config(), db)).toEqual({ ok: false });
            const tornOutcome = await tryStrataAskDetailed({
                query: "问",
                config: config(),
                fetchImpl,
            });
            expect(tornOutcome).toEqual({ status: "failed", reason: "status_unavailable" });
            expect(bodies).toHaveLength(2);
            // A ledger row whose memory lookup ran and found nothing confirms the
            // memory is gone: the row renders as a 讣 and rides the single turn.
            writeFileSync(
                ledgerPath,
                `${JSON.stringify({ op: "remove", id: 42, kind: "archive", ts: AT })}\n`,
            );
            const document = readStrataStatusDocument(config(), db);
            if (!document.ok) throw new Error("expected a readable status document");
            expect(document.text).toContain("【近期记忆变更】");
            expect(document.text).toContain(`〔${AT}〕讣：#42 已删除/已归档，上文同号条目作废`);
            await tryStrataAskDetailed({
                query: "问",
                config: config(),
                fetchImpl,
                statusDocument: () => readStrataStatusDocument(config(), db),
            });
            expect(bodies[2]?.messages).toHaveLength(1);
            const content = bodies[2]!.messages[0]!.content;
            expect(content.startsWith(document.text!)).toBe(true);
            expect(content).toContain("问题：问");
            // An explicit null keeps the turn without a block even with a ledger present.
            await tryStrataAskDetailed({
                query: "问",
                config: config(),
                fetchImpl,
                statusDocument: null,
            });
            expect(bodies[3]?.messages).toEqual(plain);
        } finally {
            closeQuietly(db);
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("treats an over-cap ledger as unavailable rather than sending a truncated status", () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-status-"));
        const prefixPath = join(directory, "prefix.json");
        const db = createStatusDb();
        const ledgerPath = statusChangesPathFor(prefixPath, "mc-mem-v1.bin");
        const total = 400;
        const rows = Array.from({ length: total }, (_, index) =>
            JSON.stringify({ op: "remove", id: index + 1, kind: "archive", ts: AT }),
        );
        try {
            // Far over the default cap: the block would have to drop rows, and a
            // partial status is never sent — classic retrieval answers instead.
            writeFileSync(ledgerPath, `${rows.join("\n")}\n`);
            expect(
                readStrataStatusDocument(connection("http://127.0.0.1:9", { prefixPath }), db),
            ).toEqual({ ok: false });
            // A ledger that fits still renders completely, newest rows and all.
            writeFileSync(ledgerPath, `${rows[0]}\n`);
            const fitting = readStrataStatusDocument(
                connection("http://127.0.0.1:9", { prefixPath }),
                db,
            );
            if (!fitting.ok) throw new Error("expected a readable status document");
            expect(fitting.text).toContain("讣：#1 已删除/已归档，上文同号条目作废");
        } finally {
            closeQuietly(db);
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("fails a cache query to classic retrieval when a single ledger row alone exceeds the budget", async () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-status-"));
        const prefixPath = join(directory, "prefix.json");
        const ledgerPath = statusChangesPathFor(prefixPath, "mc-mem-v1.bin");
        // The isolated test store, so the default read reaches the memory lookup.
        expect(openDatabase()).not.toBeNull();
        const giant = {
            id: 7,
            projectPath: "git:bound",
            category: "RESEARCH",
            content: "超长正文，".repeat(3000),
            status: "active",
            updatedAt: Date.parse("2026-10-01T00:00:00.000Z"),
        } as unknown as Memory;
        writeFileSync(ledgerPath, `${JSON.stringify({ op: "add", id: 7, ts: AT })}\n`);
        const bodies: unknown[] = [];
        const fetchImpl: typeof fetch = async (_input, init) => {
            bodies.push(JSON.parse(String(init?.body)));
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            });
        };
        const lookup = spyOn(storageMemory, "getMemoriesByIds").mockReturnValue([giant]);
        try {
            // The one row cannot fit the cap: no status is sent at all; the query
            // falls back to classic retrieval instead of answering the slot
            // without the newest change.
            const outcome = await tryStrataAskDetailed({
                query: "问",
                config: connection("http://127.0.0.1:9", { prefixPath }),
                fetchImpl,
            });
            expect(outcome).toEqual({ status: "failed", reason: "status_unavailable" });
            expect(bodies).toHaveLength(0);
        } finally {
            lookup.mockRestore();
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("treats a failed memory lookup as unavailable and never renders a 讣 from it", async () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-status-"));
        const prefixPath = join(directory, "prefix.json");
        const ledgerPath = statusChangesPathFor(prefixPath, "mc-mem-v1.bin");
        const db = createStatusDb();
        const config = connection("http://127.0.0.1:9", { prefixPath });
        // An add row: the exact fabrication a failed lookup must not produce.
        writeFileSync(ledgerPath, `${JSON.stringify({ op: "add", id: 7, ts: AT })}\n`);
        const lookup = spyOn(storageMemory, "getMemoriesByIds").mockImplementation(() => {
            throw new Error("database unavailable");
        });
        try {
            // No status text comes out of a failed lookup at all — an add row can
            // never surface as a 讣 — so the query falls back to classic retrieval.
            expect(readStrataStatusDocument(config, db)).toEqual({ ok: false });
            const bodies: unknown[] = [];
            const fetchImpl: typeof fetch = async (_input, init) => {
                bodies.push(JSON.parse(String(init?.body)));
                return Response.json({
                    choices: [
                        { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                    ],
                });
            };
            const outcome = await tryStrataAskDetailed({
                query: "问",
                config,
                fetchImpl,
                statusDocument: () => readStrataStatusDocument(config, db),
            });
            expect(outcome).toEqual({ status: "failed", reason: "status_unavailable" });
            expect(bodies).toHaveLength(0);
            // An IO error that is not a missing ledger is a failure too, never
            // silently "no pending".
            rmSync(ledgerPath, { force: true });
            mkdirSync(ledgerPath);
            expect(readStrataStatusDocument(config, db)).toEqual({ ok: false });
            // A missing ledger stays the clean steady state: nothing to carry.
            rmSync(ledgerPath, { recursive: true, force: true });
            expect(readStrataStatusDocument(config, db)).toEqual({ ok: true, text: null });
        } finally {
            lookup.mockRestore();
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it("reads the status document inside the queue: a ledger written between enqueue and execution rides the query", async () => {
        const directory = createTestTempDirFromPath(join(tmpdir(), "mc-strata-status-"));
        const prefixPath = join(directory, "prefix.json");
        const ledgerPath = statusChangesPathFor(prefixPath, "mc-mem-v1.bin");
        // The isolated test store, for the default-path read; the reader form
        // passes its own handle.
        expect(openDatabase()).not.toBeNull();
        const db = createStatusDb();
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let started = 0;
        const bodies: string[] = [];
        const fetchImpl: typeof fetch = async (_input, init) => {
            started++;
            const body = JSON.parse(String(init?.body)) as {
                messages: Array<{ content: string }>;
            };
            bodies.push(body.messages[0]!.content);
            if (started === 1) await gate;
            return Response.json({
                choices: [
                    { message: { content: JSON.stringify({ answer: "答案", memoryIds: [] }) } },
                ],
            });
        };
        const config = connection("http://127.0.0.1:9", { prefixPath });
        const row = `〔${AT}〕讣：#42 已删除/已归档，上文同号条目作废`;
        try {
            // The first query blocks the queue and never reads a status.
            const first = tryStrataAskDetailed({
                query: "先",
                config,
                fetchImpl,
                statusDocument: null,
            });
            for (let i = 0; i < 50 && started < 1; i++) {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
            // Both are enqueued behind it, before the ledger exists: a read frozen
            // at enqueue time would see nothing; an in-queue read sees the ledger
            // as written now and carries it.
            const second = tryStrataAskDetailed({ query: "后", config, fetchImpl });
            const third = tryStrataAskDetailed({
                query: "再",
                config,
                fetchImpl,
                statusDocument: () => readStrataStatusDocument(config, db),
            });
            writeFileSync(
                ledgerPath,
                `${JSON.stringify({ op: "remove", id: 42, kind: "archive", ts: AT })}\n`,
            );
            release();
            await Promise.all([first, second, third]);
            expect(bodies[0]).toBe(renderQueryMessage("先"));
            expect(bodies[1]).toContain(row);
            expect(bodies[2]).toContain(row);
        } finally {
            closeQuietly(db);
            rmSync(directory, { recursive: true, force: true });
        }
    });
});
