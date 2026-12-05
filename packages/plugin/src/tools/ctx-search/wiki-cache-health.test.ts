// Focused tests for the wiki planner slot cache bridge: all I/O is mocked.
// Nothing here touches the live model server, the wiki SQLite index, wiki
// source files, or the user's real config/data directories.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PLANNER_MODEL } from "../../features/magic-context/wiki-hybrid-planner";
import { getMagicContextStorageDir } from "../../shared/data-path";
import { createTestTempDirFromPath } from "../../shared/test-temp-dir";
import { getWikiCacheHealth, resetWikiCache, WikiCacheResetError } from "./wiki-cache-health";

const SLOT = "wiki-test-slot.bin";
const MEMORY_SLOT = "mc-mem-v1.bin";
const ONTOLOGY_FILES = [
    "SCHEMA.md",
    "CATEGORIES.md",
    "PROJECT-CARDS.md",
    "PROJECT-RELATIONSHIPS.md",
    "COVERAGE.md",
    "ACCEPTANCE.md",
    "GENERATION-PLAN.md",
] as const;
const PROMPT_INSTRUCTIONS = ["系统提示词", "第二段"];
const ONTOLOGY = ONTOLOGY_FILES.map((name) => `# ${name}\n正文 ${name}`).join("\n\n");
const SCHEMA = {
    type: "object",
    properties: { queries: { type: "array" } },
    required: ["queries"],
};

interface FetchCall {
    url: string;
    init?: RequestInit;
    body: any;
}

interface WikiFixture {
    root: string;
    project: string;
    assetDir: string;
    lockPath: string;
    calls: FetchCall[];
    cleanup: () => void;
}

type SaveReply = { session?: unknown; model?: string; content?: string };

function saveReply(overrides: SaveReply = {}): Response {
    return Response.json({
        model: overrides.model ?? PLANNER_MODEL,
        choices: [
            {
                message: {
                    role: "assistant",
                    content: overrides.content ?? JSON.stringify({ queries: [] }),
                },
                finish_reason: "stop",
            },
        ],
        session: overrides.session ?? { saved: { tokens: 5, bytes: 100 } },
    });
}

function recordingFetch(calls: FetchCall[], reply: () => Response) {
    return (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init, body: JSON.parse(String(init?.body)) });
        return reply();
    }) as typeof fetch;
}

function writeAssets(root: string): string {
    const assetDir = join(root, "assets");
    mkdirSync(join(assetDir, "records/ontology/rebuilt"), { recursive: true });
    writeFileSync(
        join(assetDir, "wiki-recall-planner.prompt.json"),
        JSON.stringify({ instructions: PROMPT_INSTRUCTIONS }),
    );
    writeFileSync(join(assetDir, "wiki-recall-plan.schema.json"), JSON.stringify(SCHEMA));
    for (const name of ONTOLOGY_FILES) {
        writeFileSync(join(assetDir, "records/ontology/rebuilt", name), `# ${name}\n正文 ${name}`);
    }
    return assetDir;
}

function writeConfig(root: string, overrides: { wiki?: unknown; strata?: unknown } = {}): void {
    const configHome = join(root, "config");
    mkdirSync(join(configHome, "cortexkit"), { recursive: true });
    writeFileSync(
        join(configHome, "cortexkit", "magic-context.jsonc"),
        JSON.stringify({
            wiki: overrides.wiki ?? {
                enabled: true,
                slot: SLOT,
                asset_dir: join(root, "assets"),
                index_path: join(root, "wiki.db"),
                embedding_model_id: "provider:wiki-input:" + "a".repeat(64),
            },
            memory: {
                strata_ask: overrides.strata ?? {
                    enabled: true,
                    base_url: "http://127.0.0.1:8080",
                    api_key: "test-key",
                    model: "test-model",
                    slot_file: MEMORY_SLOT,
                    prefix_path: join(root, "slot", "prefix.json"),
                    project: "git:1111111111111111111111111111111111111111",
                },
            },
        }),
    );
}

/** Isolated XDG homes + config tier; the lock lives under the temp data home. */
function withFixture(
    run: (fixture: WikiFixture) => Promise<void>,
    config: { wiki?: unknown; strata?: unknown } = {},
): Promise<void> {
    const root = createTestTempDirFromPath(join(tmpdir(), "mc-wiki-cache-health-"));
    const project = join(root, "project");
    mkdirSync(project, { recursive: true });
    const previousConfig = process.env.XDG_CONFIG_HOME;
    const previousData = process.env.XDG_DATA_HOME;
    process.env.XDG_CONFIG_HOME = join(root, "config");
    process.env.XDG_DATA_HOME = join(root, "data");
    const assetDir = writeAssets(root);
    writeConfig(root, config);
    const calls: FetchCall[] = [];
    const fixture: WikiFixture = {
        root,
        project,
        assetDir,
        lockPath: join(getMagicContextStorageDir(), "wiki-cache", "reset.lock"),
        calls,
        cleanup: () => {
            if (previousConfig === undefined) delete process.env.XDG_CONFIG_HOME;
            else process.env.XDG_CONFIG_HOME = previousConfig;
            if (previousData === undefined) delete process.env.XDG_DATA_HOME;
            else process.env.XDG_DATA_HOME = previousData;
            rmSync(root, { recursive: true, force: true });
        },
    };
    return (async () => {
        try {
            await run(fixture);
        } finally {
            fixture.cleanup();
        }
    })();
}

/** Hold the lock with a live owner: this process, legacy payload (pid only). */
function holdLock(fixture: WikiFixture): void {
    mkdirSync(dirname(fixture.lockPath), { recursive: true });
    writeFileSync(fixture.lockPath, `${JSON.stringify({ pid: process.pid, nonce: "held" })}\n`);
}

describe("getWikiCacheHealth", () => {
    test("configured: reports slot and asset dir, not resetting, never calls the server", async () => {
        await withFixture(async (fixture) => {
            const health = await getWikiCacheHealth({ directory: fixture.project });
            expect(health.status).toBe("configured");
            expect(health.slot).toBe(SLOT);
            expect(health.assetDir).toBe(fixture.assetDir);
            expect(health.resetting).toBe(false);
            expect(health.error).toBeUndefined();
        });
    });

    test("unconfigured when wiki is disabled, with the reason surfaced", async () => {
        await withFixture(
            async (fixture) => {
                const health = await getWikiCacheHealth({ directory: fixture.project });
                expect(health.status).toBe("unconfigured");
                expect(health.slot).toBeNull();
                expect(health.error).toContain("wiki.enabled");
            },
            { wiki: { enabled: false } },
        );
    });

    test("unconfigured when the wiki slot collides with a memory slot", async () => {
        await withFixture(
            async (fixture) => {
                const health = await getWikiCacheHealth({ directory: fixture.project });
                expect(health.status).toBe("unconfigured");
                expect(health.error).toContain("无法绑定");
            },
            { wiki: { enabled: true, slot: MEMORY_SLOT, asset_dir: join(tmpdir(), "unused") } },
        );
    });

    test("resetting is true while a live lock is held", async () => {
        await withFixture(async (fixture) => {
            holdLock(fixture);
            const health = await getWikiCacheHealth({ directory: fixture.project });
            expect(health.resetting).toBe(true);
        });
    });
});

describe("resetWikiCache", () => {
    test("saves the configured slot with the recall prefix and releases the lock", async () => {
        await withFixture(async (fixture) => {
            const result = await resetWikiCache({
                directory: fixture.project,
                fetchImpl: recordingFetch(fixture.calls, () => saveReply()),
            });
            expect(result).toEqual({ slot: SLOT });
            expect(fixture.calls).toHaveLength(1);
            const call = fixture.calls[0]!;
            expect(call.url).toBe("http://127.0.0.1:8080/v1/chat/completions");
            expect((call.init?.headers as Record<string, string>).authorization).toBe(
                "Bearer test-key",
            );
            expect(call.body.strata_session).toEqual({ save: SLOT });
            expect(call.body.strata_prefix).toEqual({ messages: 2 });
            expect(call.body.model).toBe(PLANNER_MODEL);
            expect(call.body.messages[0]).toEqual({
                role: "system",
                content: PROMPT_INSTRUCTIONS.join("\n\n"),
            });
            expect(call.body.messages[1]).toEqual({ role: "user", content: ONTOLOGY });
            expect(call.body.stream).toBe(false);
            expect(existsSync(fixture.lockPath)).toBe(false);
        });
    });

    test("unknown cache: throws UNKNOWN_CACHE and never calls the server", async () => {
        await withFixture(
            async (fixture) => {
                const failure = await resetWikiCache({
                    directory: fixture.project,
                    fetchImpl: recordingFetch(fixture.calls, () => saveReply()),
                }).catch((error) => error);
                expect(failure).toBeInstanceOf(WikiCacheResetError);
                expect((failure as WikiCacheResetError).code).toBe("UNKNOWN_CACHE");
                expect(fixture.calls).toHaveLength(0);
            },
            { wiki: { enabled: false } },
        );
    });

    test("busy: a live held lock yields BUSY, leaves that lock in place, and calls nothing", async () => {
        await withFixture(async (fixture) => {
            holdLock(fixture);
            const failure = await resetWikiCache({
                directory: fixture.project,
                fetchImpl: recordingFetch(fixture.calls, () => saveReply()),
            }).catch((error) => error);
            expect(failure).toBeInstanceOf(WikiCacheResetError);
            expect((failure as WikiCacheResetError).code).toBe("BUSY");
            expect(fixture.calls).toHaveLength(0);
            expect(existsSync(fixture.lockPath)).toBe(true);
        });
    });

    test("a stale lock from a dead owner is reclaimed and the reset completes", async () => {
        await withFixture(async (fixture) => {
            mkdirSync(dirname(fixture.lockPath), { recursive: true });
            writeFileSync(
                fixture.lockPath,
                `${JSON.stringify({ pid: 2147483646, nonce: "dead" })}\n`,
            );
            const result = await resetWikiCache({
                directory: fixture.project,
                fetchImpl: recordingFetch(fixture.calls, () => saveReply()),
            });
            expect(result).toEqual({ slot: SLOT });
            expect(fixture.calls).toHaveLength(1);
            expect(existsSync(fixture.lockPath)).toBe(false);
        });
    });

    test("an unconfirmed save fails with the server's reason and releases the lock", async () => {
        await withFixture(async (fixture) => {
            for (const session of [{}, { save_error: { kind: "storage", reason: "disk full" } }]) {
                const failure = await resetWikiCache({
                    directory: fixture.project,
                    fetchImpl: recordingFetch(fixture.calls, () => saveReply({ session })),
                }).catch((error) => error);
                expect(failure).toBeInstanceOf(Error);
                expect((failure as Error).message).toContain("wiki 槽保存失败");
                expect(existsSync(fixture.lockPath)).toBe(false);
            }
            expect(fixture.calls).toHaveLength(2);
        });
    });

    test("a save that skipped its token sidecar is not a usable success", async () => {
        await withFixture(async (fixture) => {
            const failure = await resetWikiCache({
                directory: fixture.project,
                fetchImpl: recordingFetch(fixture.calls, () =>
                    saveReply({
                        session: { saved: { tokens: 5, bytes: 100 }, sidecar: "skipped_recovery" },
                    }),
                ),
            }).catch((error) => error);
            expect(failure).toBeInstanceOf(Error);
            expect((failure as Error).message).toContain("旁档");
            expect(existsSync(fixture.lockPath)).toBe(false);
        });
    });

    test("a reply from an unexpected model is rejected by the transport", async () => {
        await withFixture(async (fixture) => {
            const failure = await resetWikiCache({
                directory: fixture.project,
                fetchImpl: recordingFetch(fixture.calls, () => saveReply({ model: "other-model" })),
            }).catch((error) => error);
            expect((failure as Error).message).toContain("wiki 槽保存失败");
        });
    });
});
