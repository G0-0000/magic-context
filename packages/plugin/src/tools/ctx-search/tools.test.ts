import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPluginConfigDetailed } from "../../config";
import { replaceAllCompartments } from "../../features/magic-context/compartment-storage";
import { computeNormalizedHash, insertMemory } from "../../features/magic-context/memory";
import * as storageMemory from "../../features/magic-context/memory/storage-memory";
import { supersededMemory } from "../../features/magic-context/memory/storage-memory";
import { indexMessagesAfterOrdinal } from "../../features/magic-context/message-index";
import { runMigrations } from "../../features/magic-context/migrations";
import type {
    GitCommitSearchResult,
    MessageSearchResult,
    UnifiedSearchResult,
} from "../../features/magic-context/search";
import * as searchModule from "../../features/magic-context/search";
import {
    MAX_UNIFIED_SEARCH_LIMIT,
    searchMessageHistory,
} from "../../features/magic-context/search";
import { getOrCreateSessionMeta, queueMemoryMutation } from "../../features/magic-context/storage";
import { initializeDatabase } from "../../features/magic-context/storage-db";
import { addNote } from "../../features/magic-context/storage-notes";
import * as wikiSearchModule from "../../features/magic-context/wiki-search";
import {
    insertTag,
    markTagDropped,
    updateTagStatus,
} from "../../features/magic-context/storage-tags";
import {
    injectM0M1,
    materializeM0,
    renderMemoryBlockV2,
} from "../../hooks/magic-context/inject-compartments";
import { estimateTokens } from "../../hooks/magic-context/read-session-formatting";
import * as logger from "../../shared/logger";
import { Database } from "../../shared/sqlite";
import { closeQuietly } from "../../shared/sqlite-helpers";
import { createTestTempDirFromPath } from "../../shared/test-temp-dir";
import { statusChangesPathFor } from "./flow-render";
import { resolveOpenCodeStrataAsk, resolveOpenCodeWikiStrataConnection, STRATA_ASK_FOOTER, STRATA_ASK_T4, strataWikiConnectionForProject } from "./strata-ask";
import { createCtxSearchTools } from "./tools";
import { createWikiDisabledMemoryFixture, createWikiTestFixture } from "./__tests__/wiki-fixture";

const toolContext = (sessionID = "ses-search", directory?: string, messageID?: string) =>
    ({ sessionID, directory, messageID }) as never;
const EXPAND_HINT =
    "Use ctx_expand(start, end) with the range from any message result above to read the conversation context. If the host no longer holds those messages, ctx_expand returns indexed text from the search archive only, with no surrounding messages or tool output.";
const NOTE_EXPAND_HINT =
    "Use ctx_expand(start=N-10, end=N) around any note @msg anchor above to read the surrounding conversation context.";

function createTestDb(): Database {
    const db = new Database(":memory:");
    initializeDatabase(db);
    runMigrations(db);
    return db;
}

describe("createCtxSearchTools", () => {
    let db: Database;

    beforeEach(() => {
        db = createTestDb();
    });

    afterEach(() => {
        closeQuietly(db);
    });

    it("traces only enabled nonblank calls with original query whitespace", async () => {
        const previous = process.env.MAGIC_CONTEXT_SEARCH_TRACE;
        const logged = spyOn(logger, "log").mockImplementation(() => {});
        const tools = createCtxSearchTools({ db, resolveProjectPath: () => undefined });
        try {
            delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            await tools.ctx_search.execute({ query: " off ", from: "invalid" }, toolContext());
            process.env.MAGIC_CONTEXT_SEARCH_TRACE = "1";
            await tools.ctx_search.execute({ query: "   " }, toolContext());
            await tools.ctx_search.execute({ query: "  original  ", from: "invalid" }, toolContext("ses-search", undefined, "msg-1"));
            expect(logged.mock.calls).toEqual([["ctx_search.query", { query: "  original  ", sessionId: "ses-search", messageId: "msg-1" }]]);
        } finally {
            logged.mockRestore();
            if (previous === undefined) delete process.env.MAGIC_CONTEXT_SEARCH_TRACE;
            else process.env.MAGIC_CONTEXT_SEARCH_TRACE = previous;
        }
    });

    it("hosted reranking reaches OpenCode output and cancellation without exposing the key", async () => {
        const originalSearch = searchModule.unifiedSearch;
        // Repeated comparisons must not change retrieval counters and reorder tied hits.
        const search = spyOn(searchModule, "unifiedSearch").mockImplementation(
            (database, session, project, query, options) =>
                originalSearch(database, session, project, query, {
                    ...options,
                    countRetrievals: false,
                    measurementDisabled: true,
                }),
        );
        const key = "FAKE_OPENCODE_RERANK_KEY_765";
        let mode = "success";
        let calls = 0;
        let started: (() => void) | undefined;
        const server = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            async fetch(req) {
                calls++;
                expect(req.headers.get("Authorization")).toBe(`Bearer ${key}`);
                const { documents } = (await req.json()) as { documents: string[] };
                if (mode === "abort") {
                    started?.();
                    return new Promise<Response>(() => {});
                }
                if (mode === "failure") return new Response(key, { status: 401 });
                return Response.json({
                    results: documents.map((_, index) => ({ index, relevance_score: index })),
                });
            },
        });
        const query = "why does prompt cache budget stay stable";
        for (let i = 0; i < 3; i++)
            insertMemory(db, {
                projectPath: "git:rerank",
                category: "RESEARCH",
                content: `prompt cache budget stable memory ${i}`,
            });
        const deps = {
            db,
            resolveProjectPath: () => "git:rerank",
            embeddingEnabled: false,
            memoryEnabled: true,
            readMessages: () => [],
            rerankConnectionFile: "/nonexistent/rerank-test-765",
        };
        const config = {
            provider: "remote" as const,
            endpoint: String(server.url),
            model: "reranker",
            api_key: key,
            timeout_ms: 1500,
            top_n: 20,
        };
        try {
            const defaults = createCtxSearchTools(deps);
            const off = createCtxSearchTools({
                ...deps,
                rerankConfig: { provider: "off", timeout_ms: 1500, top_n: 20 },
            });
            const baseline = await defaults.ctx_search.execute(
                { query, sources: ["memory"] },
                toolContext(),
            );
            expect(baseline).toBe(
                await off.ctx_search.execute({ query, sources: ["memory"] }, toolContext()),
            );
            expect(calls).toBe(0);
            const tools = createCtxSearchTools({ ...deps, rerankConfig: config });
            const success = await tools.ctx_search.execute(
                { query, sources: ["memory"] },
                toolContext(),
            );
            expect(success).not.toContain("Reranking skipped");
            expect(success).not.toBe(baseline);
            mode = "failure";
            expect(
                await tools.ctx_search.execute({ query, sources: ["memory"] }, toolContext()),
            ).toBe(`${baseline}\nReranking skipped: http_401`);
            mode = "abort";
            const seen = new Promise<void>((resolve) => {
                started = resolve;
            });
            const controller = new AbortController();
            const pending = tools.ctx_search.execute({ query, sources: ["memory"] }, {
                sessionID: "ses-search",
                abort: controller.signal,
            } as never);
            await seen;
            controller.abort(new Error(key));
            const aborted = await pending;
            expect(aborted).toBe(`${baseline}\nReranking skipped: aborted`);
            expect(aborted).not.toContain(key);
            expect(calls).toBe(3);
        } finally {
            search.mockRestore();
            server.stop(true);
        }
    });

    it("validates required query", async () => {
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "/repo/project",
            memoryEnabled: false,
            embeddingEnabled: false,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute({ query: "   " }, toolContext());

        expect(result).toBe("Error: 'query' is required.");
    });

    it("rejects an invalid date instead of silently searching without it", async () => {
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "/repo/project",
            memoryEnabled: false,
            embeddingEnabled: false,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute(
            { query: "needle", from: "2026-02-30" },
            toolContext(),
        );

        expect(result).toBe("Error: Invalid 'from' date; use YYYY-MM-DD or a full ISO datetime.");
    });

    it("formats empty search results", async () => {
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "/repo/project",
            memoryEnabled: false,
            embeddingEnabled: false,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute({ query: "missing" }, toolContext());

        expect(result).toBe(
            'No results found for "missing" across notes, memories, primers, git commits, or message history.',
        );
    });

    it("explains when the reporter-shaped memory match set is entirely visible", async () => {
        const matchingIds = new Set([6, 3, 49, 55, 51, 50, 7]);
        for (let id = 1; id <= 55; id += 1) {
            const memory = insertMemory(db, {
                projectPath: "git:reporter",
                category: "RESEARCH",
                content: matchingIds.has(id)
                    ? `Odoo reporter memory ${id}`
                    : `unrelated reporter memory ${id}`,
            });
            expect(memory.id).toBe(id);
        }
        // Equal FTS scores break ties by update time, not by insertion speed.
        db.prepare("UPDATE memories SET updated_at = id").run();
        const visibleIds = [3, 4, 54, 5, 7, 49, 53, 6, 50, 51, 52, 55];
        db.prepare("INSERT INTO session_meta (session_id, memory_block_ids) VALUES (?, ?)").run(
            "ses-reporter",
            JSON.stringify(visibleIds),
        );
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "git:reporter",
            memoryEnabled: true,
            embeddingEnabled: false,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute(
            { query: "Odoo", sources: ["memory"] },
            toolContext("ses-reporter"),
        );

        expect(result).toBe(
            'No hidden results found for "Odoo".\n\nMemories: 7 matches found, all already visible in your project-memory block (ids 55, 51, 50, 49, 7, 6, 3).',
        );
    });

    it("returns hidden memories and reports additional visible matches", async () => {
        const memories = ["visible one", "visible two", "hidden three"].map((label) =>
            insertMemory(db, {
                projectPath: "git:mixed",
                category: "RESEARCH",
                content: `Aurora ${label}`,
            }),
        );
        db.prepare("UPDATE memories SET updated_at = id").run();
        db.prepare("INSERT INTO session_meta (session_id, memory_block_ids) VALUES (?, ?)").run(
            "ses-mixed",
            JSON.stringify([memories[0]?.id, memories[1]?.id]),
        );
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "git:mixed",
            memoryEnabled: true,
            embeddingEnabled: false,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute(
            { query: "Aurora", sources: ["memory"] },
            toolContext("ses-mixed"),
        );

        expect(result).toContain(`id=${memories[2]?.id}`);
        expect(result).not.toContain(`id=${memories[0]?.id} `);
        expect(result).toContain(
            `Memories: 2 additional matches suppressed because they are already visible in your project-memory block (ids ${memories[1]?.id}, ${memories[0]?.id}).`,
        );
    });

    it("hides a forced m[1] memory using the persisted visible manifest", async () => {
        const dir = createTestTempDirFromPath(join(tmpdir(), "mc-search-m1-"));
        try {
            const projectPath = "git:search-m1";
            const sessionId = "ses-search-m1";
            const original = insertMemory(db, {
                projectPath,
                category: "RESEARCH",
                content: "original memory ".repeat(40),
                importance: 100,
            });
            const replacement = insertMemory(db, {
                projectPath,
                category: "RESEARCH",
                content: "M1SearchToken replacement ".repeat(40),
                importance: 1,
            });
            const options = {
                db,
                sessionId,
                projectPath,
                projectDirectory: dir,
                injectDocs: false,
                memoryInjectionBudgetTokens: estimateTokens(renderMemoryBlockV2([original])) + 2,
            };
            materializeM0({ ...options, state: getOrCreateSessionMeta(db, sessionId) });
            supersededMemory(db, original.id, replacement.id);
            queueMemoryMutation(db, {
                projectPath,
                mutationType: "superseded",
                targetMemoryId: original.id,
                supersededById: replacement.id,
            });
            const refreshed = injectM0M1({
                ...options,
                state: getOrCreateSessionMeta(db, sessionId),
                isCacheBustingPass: true,
            });
            expect(refreshed.m1Text).toContain(`#${replacement.id}: M1SearchToken`);
            const hidden = insertMemory(db, {
                projectPath,
                category: "RESEARCH",
                content: "M1SearchToken hidden memory",
            });
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => projectPath,
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            });
            const result = await tools.ctx_search.execute(
                { query: "M1SearchToken", sources: ["memory"] },
                toolContext(sessionId),
            );
            expect(result).toContain(`id=${hidden.id}`);
            expect(result).not.toContain(`id=${replacement.id} `);
            expect(result).toContain(
                `Memories: 1 additional match suppressed because it is already visible in your project-memory block (ids ${replacement.id}).`,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("explains when matching raw messages are still in the live tail", async () => {
        indexMessagesAfterOrdinal(
            db,
            "ses-live-tail",
            [
                {
                    ordinal: 1,
                    id: "live-1",
                    role: "user",
                    parts: [{ type: "text", text: "boundaryneedle first" }],
                },
                {
                    ordinal: 2,
                    id: "live-2",
                    role: "assistant",
                    parts: [{ type: "text", text: "boundaryneedle second" }],
                },
            ],
            0,
            2,
        );
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "git:messages",
            memoryEnabled: false,
            embeddingEnabled: false,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute(
            { query: "boundaryneedle", sources: ["message"] },
            toolContext("ses-live-tail"),
        );

        expect(result).toBe(
            'No hidden results found for "boundaryneedle".\n\nMessage history: 2 raw-message matches are newer than the last compartment boundary (already in your context).',
        );
    });

    it.each([
        true,
        false,
    ])("finds a dropped message with summary=%s and hides its present neighbors", async (summarized) => {
        const sessionId = "ses-dropped-live-tail";
        indexMessagesAfterOrdinal(
            db,
            sessionId,
            [1, 2, 3, 4].map((ordinal) => ({
                ordinal,
                id: `live-${ordinal}`,
                role: "user",
                parts: [
                    {
                        type: "text",
                        text: ordinal === 1 ? "earlier context" : `dropneedle distinct ${ordinal}`,
                    },
                ],
            })),
            0,
        );
        if (summarized)
            replaceAllCompartments(db, sessionId, [
                {
                    sequence: 1,
                    startMessage: 1,
                    endMessage: 1,
                    title: "Earlier",
                    content: "Earlier",
                    p1: "Earlier",
                },
            ]);
        insertTag(db, sessionId, "live-2:p0", "message", 50, 1);
        markTagDropped(db, sessionId, 1);
        insertTag(db, sessionId, "live-3:p0", "message", 50, 2);
        updateTagStatus(db, sessionId, 2, "compacted");
        insertTag(db, "other-session", "live-4:p0", "message", 50, 1);
        markTagDropped(db, "other-session", 1);
        const search = createCtxSearchTools({
            db,
            resolveProjectPath: () => "git:messages",
            memoryEnabled: false,
            embeddingEnabled: false,
        }).ctx_search;

        const result = await search.execute(
            { query: "dropneedle", sources: ["message"] },
            toolContext(sessionId),
        );
        expect(result).toContain("ordinal=2");
        expect(result).toContain("dropped from context");
        expect(result).toContain("ctx_expand(message=2)");
        expect(result).not.toContain("distinct 3");
        expect(result).not.toContain("distinct 4");
        expect(result).toContain(
            "2 raw-message matches are newer than the last compartment boundary (already in your context).",
        );
    });

    it("filters present live-tail FTS matches before ranking and LIMIT", async () => {
        const sessionId = "ses-crowded-live-tail";
        indexMessagesAfterOrdinal(
            db,
            sessionId,
            Array.from({ length: 85 }, (_, index) => ({
                ordinal: index + 1,
                id: `msg-${index + 1}`,
                role: "assistant",
                parts: [
                    {
                        type: "text",
                        text:
                            index === 84
                                ? `crowdneedle dropped text ${"unrelated ".repeat(200)}`
                                : "crowdneedle",
                    },
                ],
            })),
            0,
        );
        insertTag(db, sessionId, "msg-85:p0", "message", 50, 1);
        markTagDropped(db, sessionId, 1);
        const search = createCtxSearchTools({
            db,
            resolveProjectPath: () => "git:messages",
            memoryEnabled: false,
            embeddingEnabled: false,
        }).ctx_search;
        const result = await search.execute(
            { query: "crowdneedle", sources: ["message"], limit: 1 },
            toolContext(sessionId),
        );
        expect(result).toContain("ordinal=85");
        expect(result).toContain("ctx_expand(message=85)");
        expect(result).toContain(
            "84 raw-message matches are newer than the last compartment boundary (already in your context).",
        );
    });

    const lane = (sessionId: string, route: string, cutoff: number, query: string) =>
        searchMessageHistory(db, {
            sessionId,
            query,
            limit: 10,
            maxOrdinal: cutoff,
            includeDroppedTailMessages: true,
            probes: route === "probes" ? [query] : [],
            relaxedRecall: true,
            collectDiagnostics: route === "diagnostic",
            dateRange:
                route === "dated" ? { from: 1_600_000_000_000, to: 1_800_000_000_000 } : null,
        }).results.map((result) => result.messageOrdinal);

    for (const route of ["plain", "diagnostic", "probes", "dated"]) {
        it(`${route} text search does not borrow a split-part drop from an ID with a colon`, () => {
            const sessionId = `ses-colon-${route}`;
            indexMessagesAfterOrdinal(
                db,
                sessionId,
                ["a0", "a", "a:p3"].map((id, index) => ({
                    id,
                    ordinal: index + 1,
                    role: "user",
                    createdAt: 1_700_000_000_000 + index * 1000,
                    parts: [
                        {
                            type: "text",
                            text:
                                index === 1 ? "colonneedle present message" : "other conversation",
                        },
                    ],
                })),
                0,
            );
            insertTag(db, sessionId, "a:p0", "message", 40, 1);
            insertTag(db, sessionId, "a:p3:p0", "message", 40, 2);
            markTagDropped(db, sessionId, 2);
            expect(lane(sessionId, route, 1, "colonneedle")).toEqual([]);
        });
    }

    it("keeps the last summarized ordinal searchable without any tag", () => {
        const sessionId = "ses-summary-end-hit";
        indexMessagesAfterOrdinal(
            db,
            sessionId,
            [1, 2].map((ordinal) => ({
                ordinal,
                id: `msg-${ordinal}`,
                role: "user",
                parts: [{ type: "text", text: "endneedle" }],
            })),
            0,
        );
        expect(lane(sessionId, "plain", 1, "endneedle")).toEqual([1]);
    });

    for (const resolvedAfter of [false, true]) {
        it(`uses historical search coverage for an unresolved ${resolvedAfter ? "middle" : "last"} compartment`, async () => {
            const sessionId = `ses-search-unresolved-${resolvedAfter}`;
            const messages = Array.from({ length: 12 }, (_, index) => ({
                ordinal: index + 1,
                id: `m${index + 1}`,
                role: index % 2 ? "assistant" : "user",
                parts: [{ type: "text", text: `unresneedle message ${index + 1}` }],
            }));
            indexMessagesAfterOrdinal(db, sessionId, messages, 0);
            replaceAllCompartments(db, sessionId, [
                { sequence: 0, startMessage: 1, endMessage: 2, title: "First", content: "First" },
                { sequence: 1, startMessage: 3, endMessage: 6, title: "Stale", content: "Stale" },
                ...(resolvedAfter
                    ? [
                          {
                              sequence: 2,
                              startMessage: 7,
                              endMessage: 8,
                              title: "Next",
                              content: "Next",
                          },
                      ]
                    : []),
            ]);
            db.prepare(
                "UPDATE compartments SET rebase_status = 'unresolved' WHERE session_id = ? AND sequence = 1",
            ).run(sessionId);
            for (let ordinal = 3; ordinal <= 6; ordinal++) {
                insertTag(db, sessionId, `m${ordinal}:p0`, "message", 50, ordinal);
                markTagDropped(db, sessionId, ordinal);
            }
            const search = createCtxSearchTools({
                db,
                resolveProjectPath: () => "git:messages",
                memoryEnabled: false,
                embeddingEnabled: false,
            }).ctx_search;
            const found = String(
                await search.execute(
                    { query: "unresneedle", sources: ["message"], limit: 20 },
                    toolContext(sessionId),
                ),
            );
            const boundary = resolvedAfter ? 8 : 2;
            expect([...found.matchAll(/ordinal=(\d+)/g)].map((match) => Number(match[1]))).toEqual(
                Array.from({ length: boundary }, (_, index) => index + 1),
            );
            expect(found).toContain(`${12 - boundary} raw-message matches`);
        });
    }

    it("recovers legacy exact-ID text tags and content-derived Pi text tags", () => {
        const sessionId = "ses-legacy-tag-identity";
        indexMessagesAfterOrdinal(
            db,
            sessionId,
            [1, 2].map((ordinal) => ({
                ordinal,
                id: `msg-${ordinal}`,
                role: "user",
                parts: [{ type: "text", text: "identityneedle" }],
            })),
            0,
        );
        insertTag(db, sessionId, "msg-1", "message", 40, 1);
        insertTag(db, sessionId, "msg-2:mc-text-v1:abcd:1234:o0", "message", 40, 2);
        markTagDropped(db, sessionId, 1);
        markTagDropped(db, sessionId, 2);
        expect(lane(sessionId, "plain", 0, "identityneedle").sort()).toEqual([1, 2]);
    });

    it("explains why commit search is unavailable for a non-repository project", async () => {
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "dir:no-repo",
            memoryEnabled: false,
            embeddingEnabled: false,
            gitCommitsEnabled: true,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute(
            { query: "release", sources: ["git_commit"] },
            toolContext("ses-dir", "/tmp/cortexkit-search-no-repo"),
        );

        expect(result).toBe(
            'No hidden results found for "release".\n\nGit commits: no git repository — commit search unavailable for this project.',
        );
    });

    it("treats empty sources and limit 0 as the omitted defaults so required-all filler matches a clean search", async () => {
        const run = async (args: { query: string; sources?: never[]; limit?: number }) => {
            const isolated = createTestDb();
            try {
                for (const [content, label] of [
                    ["Needle alpha", "first"],
                    ["Needle alpha alpha", "second"],
                    ["Needle alpha alpha alpha", "third"],
                ]) {
                    insertMemory(isolated, {
                        projectPath: "/repo/project",
                        category: "RESEARCH",
                        content: `${content} ${label} result.`,
                    });
                }
                const isolatedTools = createCtxSearchTools({
                    db: isolated,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: true,
                    embeddingEnabled: false,
                    readMessages: () => [],
                });
                return await isolatedTools.ctx_search.execute(args, toolContext());
            } finally {
                closeQuietly(isolated);
            }
        };

        const clean = await run({ query: "Needle alpha" });
        const filler = await run({ query: "Needle alpha", sources: [], limit: 0 });

        expect(filler).toBe(clean);
        expect(clean).toContain("Found 3 results");
        expect(clean).toContain("first result");
        expect(clean).toContain("second result");
        expect(clean).toContain("third result");
    });

    // A model-supplied limit is the only bound on the result size, so an
    // unbounded one (limit: 1e6) could dump the archive into a single tool
    // result. The cap matches the Rust module's ctx_search.
    it("caps a huge limit at the maximum result count", async () => {
        const isolated = createTestDb();
        try {
            for (let index = 0; index < 40; index += 1) {
                insertMemory(isolated, {
                    projectPath: "/repo/project",
                    category: "RESEARCH",
                    content: `Needle bravo entry number ${index} result.`,
                });
            }
            const isolatedTools = createCtxSearchTools({
                db: isolated,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            });
            const result = await isolatedTools.ctx_search.execute(
                { query: "Needle bravo", sources: ["memory"], limit: 1_000_000 },
                toolContext(),
            );
            expect(result).toContain(`Found ${MAX_UNIFIED_SEARCH_LIMIT} results`);
        } finally {
            closeQuietly(isolated);
        }
    });

    it("formats message results with inline ranges and one trailing expand hint", async () => {
        replaceAllCompartments(db, "ses-message", [
            {
                sequence: 1,
                startMessage: 1,
                endMessage: 10,
                startMessageId: "m1",
                endMessageId: "m10",
                title: "Compartment",
                content: "Summary",
            },
        ]);
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "/repo/project",
            memoryEnabled: false,
            embeddingEnabled: false,
            readMessages: () => [
                {
                    ordinal: 5,
                    id: "m5",
                    role: "assistant",
                    parts: [{ type: "text", text: "Alpha migration details are here." }],
                },
                {
                    ordinal: 6,
                    id: "m6",
                    role: "user",
                    parts: [{ type: "text", text: "More alpha migration context." }],
                },
            ],
        });
        indexMessagesAfterOrdinal(
            db,
            "ses-message",
            [
                ...Array.from({ length: 4 }, (_, index) => ({
                    ordinal: index + 1,
                    id: `covered-${index + 1}`,
                    role: "system",
                    parts: [],
                })),
                {
                    ordinal: 5,
                    id: "m5",
                    role: "assistant",
                    parts: [{ type: "text", text: "Alpha migration details are here." }],
                },
                {
                    ordinal: 6,
                    id: "m6",
                    role: "user",
                    parts: [{ type: "text", text: "More alpha migration context." }],
                },
            ],
            0,
            6,
        );

        const result = await tools.ctx_search.execute(
            { query: "alpha migration", sources: ["message"] },
            toolContext("ses-message"),
        );

        expect(result).toContain("[1] [message] score=1.00 ordinal=6 range=3-9 role=user");
        expect(result).toContain("[2] [message] score=0.50 ordinal=5 range=2-8 role=assistant");
        expect(result.split(EXPAND_HINT).length - 1).toBe(1);
        expect(result.endsWith(EXPAND_HINT)).toBe(true);
        expect(result).not.toContain("Expand with ctx_expand(start=");
    });

    it("omits the consolidated expand hint for memory-only results", async () => {
        insertMemory(db, {
            projectPath: "/repo/project",
            category: "ARCHITECTURE_DECISIONS",
            content: "Alpha memory only search result.",
        });
        const tools = createCtxSearchTools({
            db,
            resolveProjectPath: () => "/repo/project",
            memoryEnabled: true,
            embeddingEnabled: false,
            readMessages: () => [],
        });

        const result = await tools.ctx_search.execute(
            { query: "alpha", sources: ["memory"] },
            toolContext(),
        );

        expect(result).toContain("[1] [memory]");
        expect(result).not.toContain(EXPAND_HINT);
        expect(result).not.toContain("ctx_expand");
    });

    it("formats note results with note ids, status labels, and anchor expand hints", async () => {
        const spy = spyOn(searchModule, "unifiedSearch").mockImplementation(
            async () =>
                [
                    {
                        source: "note",
                        content: "Keep the dry-run fallback until telemetry stabilizes.",
                        score: 0.88,
                        noteId: 7,
                        status: "dismissed",
                        createdAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
                        anchorOrdinal: 44,
                        sourceSessionId: "ses-search",
                    },
                ] as UnifiedSearchResult[],
        );
        try {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: false,
                embeddingEnabled: false,
                readMessages: () => [],
            });

            const result = await tools.ctx_search.execute(
                { query: "telemetry fallback", sources: ["note"] },
                toolContext(),
            );

            expect(result).toContain("[1] [note]");
            expect(result).toContain("id=#7 status=dismissed");
            expect(result).toContain("@msg 44");
            expect(result).toContain(NOTE_EXPAND_HINT);
        } finally {
            spy.mockRestore();
        }
    });

    it("omits note anchors and footer hints for foreign-session smart notes", async () => {
        const spy = spyOn(searchModule, "unifiedSearch").mockImplementation(
            async () =>
                [
                    {
                        source: "note",
                        content: "Foreign session note should not expose an expandable anchor.",
                        score: 0.73,
                        noteId: 8,
                        status: "ready",
                        createdAt: Date.now(),
                        anchorOrdinal: 45,
                        sourceSessionId: "ses-other",
                    },
                ] as UnifiedSearchResult[],
        );
        try {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: false,
                embeddingEnabled: false,
                readMessages: () => [],
            });

            const result = await tools.ctx_search.execute(
                { query: "foreign anchor", sources: ["note"] },
                toolContext("ses-search"),
            );

            expect(result).toContain("[1] [note]");
            expect(result).not.toContain("@msg 45");
            expect(result).not.toContain(NOTE_EXPAND_HINT);
        } finally {
            spy.mockRestore();
        }
    });

    it("resolves a `#1234` query directly to the matching memory without calling unifiedSearch", async () => {
        const memory = insertMemory(db, {
            projectPath: "/repo/project",
            category: "ARCHITECTURE_DECISIONS",
            content: "Direct id hit for the short-circuit.",
        });
        const spy = spyOn(searchModule, "unifiedSearch").mockImplementation(async () => {
            throw new Error("unifiedSearch must not run for ID-shaped queries");
        });
        try {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            });

            const result = await tools.ctx_search.execute(
                { query: `#${memory.id}` },
                toolContext(),
            );

            expect(result).toContain("[1] [memory]");
            expect(result).toContain(`id=${memory.id}`);
            expect(result).toContain("Direct id hit for the short-circuit.");
            const emptySources = await tools.ctx_search.execute(
                { query: `#${memory.id}`, sources: [] },
                toolContext(),
            );
            expect(emptySources).toBe(result);
        } finally {
            spy.mockRestore();
        }
    });

    it("runs explicit wiki-only ID-shaped queries for visible and invisible memory IDs when sources repeat", async () => {
        const visible = insertMemory(db, {
            projectPath: "/repo/wiki-id",
            category: "RESEARCH",
            content: "Visible memory with an ID-shaped query.",
        });
        const invisible = insertMemory(db, {
            projectPath: "/repo/wiki-id",
            category: "RESEARCH",
            content: "Invisible memory with an ID-shaped query.",
        });
        db.prepare("INSERT INTO session_meta (session_id, memory_block_ids) VALUES (?, ?)").run(
            "ses-wiki-id",
            JSON.stringify([visible.id]),
        );
        const fixture = createWikiTestFixture(db, "/repo/wiki-id", "Wiki fixture hit", "guides/wiki.md");
        const wiki = spyOn(wikiSearchModule, "searchWikiCorpus");
        try {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/wiki-id",
                memoryEnabled: true,
                embeddingEnabled: true,
                wiki: fixture.wiki,
                resolveStrataAsk: fixture.resolveStrataAsk,
                resolveWikiStrataConnection: fixture.resolveWikiStrataConnection,
                readMessages: () => [],
            });

            for (const memory of [visible, invisible]) {
                const result = await tools.ctx_search.execute(
                    { query: `#${memory.id}`, sources: ["wiki", "wiki"] },
                    toolContext("ses-wiki-id", "/repo/wiki-id"),
                );
                expect(result).toContain("[wiki]");
                expect(result).toContain("Wiki fixture hit");
                expect(result).toContain("guides/wiki.md");
            }
            expect(wiki).toHaveBeenCalledTimes(2);
            expect(wiki.mock.calls.map((call) => call[0]?.query)).toEqual([
                `#${visible.id}`,
                `#${invisible.id}`,
            ]);
            const mixed = await tools.ctx_search.execute(
                { query: `#${invisible.id}`, sources: ["wiki", "memory"] },
                toolContext("ses-wiki-id", "/repo/wiki-id"),
            );
            expect(mixed).toContain(`[memory]`);
            expect(wiki).toHaveBeenCalledTimes(2);
            expect(fixture.resolverCalls).toHaveLength(2);
            const withoutMemory = await tools.ctx_search.execute(
                { query: `#${invisible.id}`, sources: ["note", "wiki"] },
                toolContext("ses-wiki-id", "/repo/wiki-id"),
            );
            expect(withoutMemory).toContain("[wiki]");
            expect(withoutMemory).not.toContain("[memory]");
            expect(wiki).toHaveBeenCalledTimes(3);
            expect(fixture.resolverCalls).toEqual(Array(3).fill("/repo/wiki-id"));
            expect(fixture.answerRequests).toHaveLength(0);
            expect(fixture.plannerRequests).toHaveLength(3);
            for (const call of fixture.plannerRequests) {
                expect(call.url).toBe("http://127.0.0.1:8080/v1/chat/completions");
                expect(call.init.redirect).toBe("error");
                expect(call.init.headers).toEqual({ "content-type": "application/json", authorization: "Bearer dummy-key" });
                expect(call.body.strata_session).toEqual({ restore: fixture.wiki.slot });
                expect(call.body.response_format.json_schema.strict).toBe(true);
                expect(call.body.messages.map((message: { role: string }) => message.role)).toEqual(["system", "user", "user"]);
                expect(JSON.stringify(call.body.strata_session)).not.toContain(fixture.connection.slotFile);
                expect(JSON.stringify(call.body.strata_session)).not.toContain("splice");
                expect(JSON.stringify(call.body.strata_session)).not.toContain("save");
            }
            const collision = createCtxSearchTools({
                db, resolveProjectPath: () => "/repo/wiki-id", memoryEnabled: false, embeddingEnabled: true,
                wiki: { ...fixture.wiki, slot: fixture.connection.slotFile }, resolveWikiStrataConnection: fixture.resolveWikiStrataConnection,
            });
            const blocked = await collision.ctx_search.execute({ query: "wiki fixture", sources: ["wiki"] }, toolContext("ses-wiki-id", "/repo/wiki-id"));
            expect(blocked).toContain("Wiki: source unavailable");
            expect(fixture.plannerRequests).toHaveLength(3);
            expect(fixture.answerRequests).toHaveLength(0);
        } finally {
            wiki.mockRestore();
            fixture.cleanup();
        }
    });

    it("uses Wiki connection with project-memory ask disabled", async () => {
        const fixture = createWikiDisabledMemoryFixture(db);
        try {
            expect(resolveOpenCodeStrataAsk(fixture.cwd)).toBeNull();
            const tools = createCtxSearchTools({
                db, resolveProjectPath: () => fixture.project, embeddingEnabled: true,
                wiki: fixture.wiki, resolveStrataAsk: resolveOpenCodeStrataAsk, readMessages: () => [],
            });
            const result = await tools.ctx_search.execute(
                { query: "wiki fixture", sources: ["wiki"] }, toolContext("ses-wiki-disabled", fixture.cwd),
            );
            expect(result).toContain("[wiki]");
            expect(fixture.plannerRequests).toHaveLength(1);
            expect(fixture.plannerRequests[0]!.url).toBe(`${fixture.answerBaseUrl}/v1/chat/completions`);
            expect(fixture.plannerRequests[0]!.body.strata_session).toEqual({ restore: fixture.wiki.slot });
            expect(fixture.plannerRequests[0]!.init.redirect).toBe("error");
            expect(fixture.plannerRequests[0]!.init.headers).toEqual({ "content-type": "application/json", authorization: "Bearer dummy-key" });
            expect(fixture.answerRequests).toHaveLength(0);
            const memory = await tools.ctx_search.execute({ query: "wiki fixture", sources: ["memory"] }, toolContext("ses-wiki-disabled", fixture.cwd));
            expect(memory).not.toContain(STRATA_ASK_FOOTER);
            expect(fixture.plannerRequests).toHaveLength(1);
            expect(fixture.answerRequests).toHaveLength(0);
            expect(fixture.unexpectedRequests).toHaveLength(0);
            expect(resolveOpenCodeWikiStrataConnection(fixture.cwd, "git:other", fixture.wiki.slot)).toBeNull();
            expect(resolveOpenCodeWikiStrataConnection(fixture.cwd, fixture.project, fixture.connection.slotFile)).toBeNull();
            writeFileSync(fixture.configPath, JSON.stringify({
                compaction: { enabled: "invalid" },
                memory: { strata_ask: { ...fixture.config.memory.strata_ask, enabled: false } },
            }));
            expect(loadPluginConfigDetailed(fixture.cwd, false).loadOutcome).toBe("schema-recovery");
            expect(resolveOpenCodeWikiStrataConnection(fixture.cwd, fixture.project, fixture.wiki.slot)).toBeNull();
        } finally {
            fixture.cleanup();
        }
    });

    it("resolves Wiki credentials from the existing environment-key setting", async () => {
        const envName = "MC_TEST_WIKI_STRATA_KEY";
        const previous = process.env[envName];
        const fixture = createWikiTestFixture(db, "/repo/wiki-env", "Wiki fixture hit", "guides/wiki.md");
        try {
            process.env[envName] = "  wiki-env-key  ";
            const tools = createCtxSearchTools({
                db, resolveProjectPath: () => "/repo/wiki-env", embeddingEnabled: true, wiki: fixture.wiki,
                resolveWikiStrataConnection: (_, project, slot) => strataWikiConnectionForProject(
                    { memory: { strata_ask: { ...fixture.config.memory.strata_ask, api_key: null, api_key_env: envName } } }, project, slot,
                ),
            });
            const result = await tools.ctx_search.execute({ query: "wiki fixture", sources: ["wiki"] }, toolContext("ses-wiki-env", "/repo/wiki-env"));
            expect(result).toContain("[wiki]");
            expect(fixture.plannerRequests).toHaveLength(1);
            expect(fixture.plannerRequests[0]!.init.headers).toEqual({ "content-type": "application/json", authorization: "Bearer wiki-env-key" });
            expect(fixture.plannerRequests[0]!.body.strata_session).toEqual({ restore: fixture.wiki.slot });
            process.env[envName] = "bad\r\nkey";
            const blocked = await tools.ctx_search.execute({ query: "wiki fixture", sources: ["wiki"] }, toolContext("ses-wiki-env", "/repo/wiki-env"));
            expect(blocked).toContain("Wiki: source unavailable");
            expect(fixture.plannerRequests).toHaveLength(1);
        } finally {
            if (previous === undefined) delete process.env[envName]; else process.env[envName] = previous;
            fixture.cleanup();
        }
    });

    it("passes raw edge newlines to the wiki lane from the tool without changing other query normalization", async () => {
        const queries = ["\nalpha", "alpha\n", "\ralpha", "alpha\r"];
        const originalSearch = searchModule.unifiedSearch;
        const search = spyOn(searchModule, "unifiedSearch").mockImplementation(
            (database, session, project, query, options) =>
                originalSearch(database, session, project, query, options),
        );
        const fixture = createWikiTestFixture(db, "/repo/wiki-id", "Wiki fixture hit", "guides/wiki.md");
        const wiki = spyOn(wikiSearchModule, "searchWikiCorpus");
        try {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/wiki-id",
                memoryEnabled: false,
                embeddingEnabled: true,
                wiki: fixture.wiki,
                resolveStrataAsk: fixture.resolveStrataAsk,
                resolveWikiStrataConnection: fixture.resolveWikiStrataConnection,
                readMessages: () => [],
            });
            for (const query of queries) {
                await tools.ctx_search.execute(
                    { query, sources: ["wiki"] },
                    toolContext("ses-wiki-id", "/repo/wiki-id"),
                );
            }
            expect(wiki.mock.calls.map((call) => call[0]?.query)).toEqual(queries);
            expect(search.mock.calls.map((call) => call[3])).toEqual([
                "alpha",
                "alpha",
                "alpha",
                "alpha",
            ]);
        } finally {
            wiki.mockRestore();
            search.mockRestore();
            fixture.cleanup();
        }
    });

    it("falls through to unifiedSearch when the bare-id query has no matching memory", async () => {
        const spy = spyOn(searchModule, "unifiedSearch").mockImplementation(
            async () =>
                [
                    {
                        source: "memory",
                        content: "Numeric query that survived into text search.",
                        score: 0.5,
                        memoryId: 1,
                        category: "USER_DIRECTIVES",
                        matchType: "fts",
                    },
                ] as UnifiedSearchResult[],
        );
        try {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            });

            const result = await tools.ctx_search.execute({ query: "7234" }, toolContext());

            // The id short-circuit found nothing for 7234, so the call must
            // reach the normal text lanes (which we mocked here).
            expect(result).toContain("[1] [memory]");
            expect(result).toContain("Numeric query that survived into text search.");
        } finally {
            spy.mockRestore();
        }
    });

    it("does NOT treat a phrase containing a number as an id lookup", async () => {
        const spy = spyOn(searchModule, "unifiedSearch").mockImplementation(
            async () =>
                [
                    {
                        source: "memory",
                        content: "Text search hit, not an id lookup.",
                        score: 0.6,
                        memoryId: 1,
                        category: "USER_DIRECTIVES",
                        matchType: "fts",
                    },
                ] as UnifiedSearchResult[],
        );
        try {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            });

            const result = await tools.ctx_search.execute({ query: "fix bug 1234" }, toolContext());

            expect(result).toContain("Text search hit, not an id lookup.");
        } finally {
            spy.mockRestore();
        }
    });

    describe("strata session-file cache", () => {
        const query = "where is the sqlite path";
        const prefix = JSON.stringify([
            { role: "system", content: "sys" },
            { role: "user", content: "mem" },
            { role: "assistant", content: "ack" },
        ]);
        const connection = {
            baseUrl: "http://127.0.0.1:9",
            apiKey: "strata-tool-key",
            apiKeyEnv: null,
            model: "qwen-test",
            slotFile: "mc-mem-v1.bin",
            prefixPath: "/tmp/unused-prefix.json",
            project: "/repo/project",
            maxTokens: 64,
            timeoutMs: 1500,
            transientBudgetTokens: 1000,
            contextDocsBudgetTokens: 4000,
        };

        const fusionSources = ["git_commit", "primer", "note", "message"] as const;
        const defaultFusionSources = ["memory", ...fusionSources] as const;

        async function classic(sources?: Array<(typeof fusionSources)[number]>): Promise<string> {
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: false,
                embeddingEnabled: false,
                readMessages: () => [],
            });
            return String(
                await tools.ctx_search.execute(
                    sources ? { query, sources } : { query },
                    toolContext("ses-search", "/repo/project"),
                ),
            );
        }

        it("does not resolve or call the network when the query is not a bare query", async () => {
            let calls = 0;
            let resolved = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    calls++;
                    return Response.json({ n_restored: 1 });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            try {
                const baseline = await classic();
                const tools = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: false,
                    embeddingEnabled: false,
                    readMessages: () => [],
                    resolveStrataAsk: () => {
                        resolved++;
                        return {
                            ...connection,
                            baseUrl: String(server.url).replace(/\/$/, ""),
                            prefixPath,
                        };
                    },
                });
                const result = await tools.ctx_search.execute(
                    { query, sources: [] },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(result).toBe(baseline);
                expect(calls).toBe(0);
                expect(resolved).toBe(0);
            } finally {
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("fuses selected mixed sources and preserves them on fallback", async () => {
            const evidence = insertMemory(db, {
                projectPath: "/repo/project",
                category: "RESEARCH",
                content: "真实记忆 | 内容",
            });
            db.prepare("INSERT INTO session_meta (session_id, memory_block_ids) VALUES (?, ?)").run(
                "ses-search",
                JSON.stringify([evidence.id]),
            );
            let wikiDiagnostic: "partial" | "unavailable" | null = null;
            const spy = spyOn(searchModule, "unifiedSearch").mockImplementation(
                async (_db, _session, _project, _query, options) => {
                    if (wikiDiagnostic === "partial" && options?.diagnostics) {
                        options.diagnostics.wikiPartial = true;
                    }
                    if (wikiDiagnostic === "unavailable" && options?.diagnostics) {
                        options.diagnostics.wikiUnavailable = "fff_unavailable";
                    }
                    return [
                        {
                            source: "message",
                            content: options?.sources?.includes("memory")
                                ? "full archive marker"
                                : "selected archive marker",
                            score: 1,
                            messageOrdinal: 3,
                            messageId: "m3",
                            role: "user",
                            sessionId: "ses-search",
                            messageTimeMs: null,
                        },
                    ];
                },
            );
            let mode: "hit" | "miss" | "json-miss" | "invalid" | "failed" | "400" | "409" = "hit";
            let requests = 0;
            let content = "";
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    requests++;
                    content = ((await req.json()) as { messages: Array<{ content: string }> })
                        .messages[0]!.content;
                    if (mode === "failed" || mode === "400" || mode === "409") {
                        return new Response(null, {
                            status: mode === "failed" ? 404 : Number(mode),
                        });
                    }
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content:
                                        mode === "hit"
                                            ? JSON.stringify({
                                                  answer: "融合答案",
                                                  memoryIds: [evidence.id],
                                                  externalRefs: ["note:7"],
                                              })
                                            : mode === "json-miss"
                                              ? JSON.stringify({
                                                    answer: "记忆库中无",
                                                    memoryIds: [],
                                                    externalRefs: [],
                                                })
                                              : mode === "invalid"
                                                ? "旧格式"
                                                : "记忆库中无",
                                },
                            },
                        ],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-mixed-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const common = {
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                wiki: { enabled: true, source_root: "/tmp/global-wiki" },
            };
            const tools = createCtxSearchTools({
                ...common,
                resolveStrataAsk: () => ({
                    ...connection,
                    baseUrl: String(server.url).replace(/\/$/, ""),
                    prefixPath,
                }),
            });
            const ctx = toolContext("ses-search", "/repo/project");
            const sources: Array<"message" | "memory" | "note"> = [
                "message",
                "memory",
                "note",
                "memory",
            ];
            const args = { query, sources, limit: 2 };
            try {
                const baseline = await createCtxSearchTools(common).ctx_search.execute(
                    { query, sources: ["message", "note"], limit: 2 },
                    ctx,
                );
                const fullBaseline = await createCtxSearchTools(common).ctx_search.execute(
                    args,
                    ctx,
                );
                expect(baseline).toContain("selected archive marker");
                expect(fullBaseline).toContain("full archive marker");
                expect(baseline).not.toBe(fullBaseline);
                spy.mockClear();
                expect(await tools.ctx_search.execute(args, ctx)).toBe(
                    `答案：\n融合答案\n\n依据记忆：\n| 记忆编号 | 记忆缩略 |\n| --- | --- |\n| #${evidence.id} | 真实记忆 \\| 内容 |\n${STRATA_ASK_FOOTER}（取非记忆原文时，sources 须排除 memory，例如 sources:['note']）`,
                );
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual(["message", "note"]);
                expect(spy.mock.calls[0]?.[4]?.wikiFallback).toBe(false);
                expect(spy.mock.calls[0]?.[4]?.limit).toBe(2);
                expect(content).toContain("selected archive marker");
                expect(content).toContain(`问题：${query}`);
                for (const diagnostic of ["partial", "unavailable"] as const) {
                    wikiDiagnostic = diagnostic;
                    const diagnosticAnswer = await tools.ctx_search.execute({ query }, ctx);
                    expect(diagnosticAnswer).toContain("融合答案");
                    expect(diagnosticAnswer).toContain(
                        diagnostic === "partial"
                            ? "Wiki: more matches may exist beyond the bounded first page; this result may be incomplete."
                            : "Wiki: source unavailable (fff_unavailable).",
                    );
                }
                wikiDiagnostic = null;
                expect(args).toEqual({
                    query,
                    sources: ["message", "memory", "note", "memory"],
                    limit: 2,
                });
                const beforeInvalid = requests;
                spy.mockClear();
                const invalid = await tools.ctx_search.execute(
                    { query, sources: ["memory", "unknown"] } as never,
                    ctx,
                );
                expect(invalid).toContain("full archive marker");
                expect(requests).toBe(beforeInvalid);
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual(["memory"]);
                for (mode of ["miss", "json-miss", "invalid", "failed"] as const) {
                    spy.mockClear();
                    expect(await tools.ctx_search.execute(args, ctx)).toBe(baseline);
                    expect(spy).toHaveBeenCalledTimes(1);
                    expect(spy.mock.calls[0]?.[4]?.sources).toEqual(["message", "note"]);
                }
                for (mode of ["400", "409"] as const) {
                    rmSync(`${prefixPath}.sidecar-stale.json`, { force: true });
                    spy.mockClear();
                    const before = requests;
                    expect(await tools.ctx_search.execute(args, ctx)).toBe(fullBaseline);
                    expect(requests).toBe(before + 1);
                    expect(spy).toHaveBeenCalledTimes(2);
                    expect(spy.mock.calls[0]?.[4]?.sources).toEqual(["message", "note"]);
                    expect(spy.mock.calls[1]?.[4]?.sources).toEqual(["message", "memory", "note"]);
                    expect(spy.mock.calls[1]?.[4]?.limit).toBe(2);
                }
                rmSync(`${prefixPath}.sidecar-stale.json`, { force: true });
                writeFileSync(statusChangesPathFor(prefixPath, "mc-mem-v1.bin"), "{broken\n");
                const before = requests;
                spy.mockClear();
                expect(await tools.ctx_search.execute(args, ctx)).toBe(fullBaseline);
                expect(requests).toBe(before);
                expect(spy).toHaveBeenCalledTimes(2);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual(["message", "note"]);
                expect(spy.mock.calls[1]?.[4]?.sources).toEqual(["message", "memory", "note"]);
                expect(args).toEqual({
                    query,
                    sources: ["message", "memory", "note", "memory"],
                    limit: 2,
                });
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("pre-runs the default internal sources once, sends non-memory materials and leaves prefix.json untouched", async () => {
            const spy = spyOn(searchModule, "unifiedSearch").mockResolvedValue([
                {
                    source: "message",
                    content: "sqlite archive marker",
                    score: 1,
                    messageOrdinal: 3,
                    messageId: "m3",
                    role: "user",
                    sessionId: "ses-search",
                    messageTimeMs: null,
                },
            ]);
            let chatMessages: Array<{ role: string; content: string }> = [];
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    chatMessages = (
                        (await req.json()) as { messages: Array<{ role: string; content: string }> }
                    ).messages;
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({ answer: "答案一行", memoryIds: [] }),
                                    reasoning_content: "skip",
                                },
                            },
                        ],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            try {
                const tools = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: false,
                    embeddingEnabled: false,
                    readMessages: () => [],
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                const result = await tools.ctx_search.execute(
                    { query },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(result).toContain("答案一行");
                expect(result).toContain("本答案由项目记忆缓存合成");
                expect(result).not.toContain("Found ");
                expect(result).not.toContain("skip");
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual([...defaultFusionSources]);
                expect(chatMessages[0]?.content).toContain("sqlite archive marker");
                expect(chatMessages[0]?.content).toContain(`问题：${query}`);
                expect(readFileSync(prefixPath, "utf8")).toBe(prefix);
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("passes the real user and executing assistant ids only for wiki gating", async () => {
            const search = spyOn(searchModule, "unifiedSearch").mockResolvedValue([]);
            let reads = 0;
            let currentAssistantPresent = false;
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: false,
                embeddingEnabled: false,
                readMessages: () => {
                    reads++;
                    return [
                        { ordinal: 2, id: "u2", role: "user", parts: [{ type: "text" }] },
                        { ordinal: 3, id: "a3", role: "assistant", parts: [] },
                        {
                            ordinal: 4,
                            id: "u4",
                            role: "user",
                            storeType: "user",
                            parts: [{ type: "image", mime: "image/png" }],
                        },
                        // OpenCode 2 projects these host-only rows as role=user;
                        // none is the real current prompt.
                        { ordinal: 5, id: "sh5", role: "user", storeType: "shell", parts: [] },
                        {
                            ordinal: 6,
                            id: "sy6",
                            role: "user",
                            storeType: "synthetic",
                            parts: [],
                        },
                        { ordinal: 7, id: "sk7", role: "user", storeType: "skill", parts: [] },
                        {
                            ordinal: 8,
                            id: "a8",
                            role: "assistant",
                            parts: [{ type: "text", text: "dnsmasq earlier" }],
                        },
                        ...(currentAssistantPresent
                            ? [{ ordinal: 9, id: "a9", role: "assistant" as const, parts: [] }]
                            : []),
                    ];
                },
            });
            try {
                await tools.ctx_search.execute(
                    { query: "dnsmasq" },
                    toolContext("ses-search", "/repo/project", "a9"),
                );
                expect(search.mock.calls[0]?.[4]?.wikiFallback).toBe(true);
                // The current a9 is absent; earlier a8 must not be selected by position.
                expect(search.mock.calls[0]?.[4]?.currentQueryMessageIds).toEqual(["u4"]);
                currentAssistantPresent = true;
                await tools.ctx_search.execute(
                    { query: "dnsmasq" },
                    toolContext("ses-search", "/repo/project", "a9"),
                );
                expect(search.mock.calls[1]?.[4]?.currentQueryMessageIds).toEqual(["u4", "a9"]);
                await tools.ctx_search.execute(
                    { query: "dnsmasq", sources: ["note"] },
                    toolContext("ses-search", "/repo/project", "a9"),
                );
                expect(reads).toBe(2);
                expect(search.mock.calls[2]?.[4]?.currentQueryMessageIds).toBeUndefined();
            } finally {
                search.mockRestore();
            }
        });

        it("adds the wiki source to the fusion pre-run only when user config enables it", async () => {
            for (const enabled of [false, true]) {
                const spy = spyOn(searchModule, "unifiedSearch").mockResolvedValue([
                    {
                        source: "message",
                        content: "sqlite archive marker",
                        score: 1,
                        messageOrdinal: 3,
                        messageId: "m3",
                        role: "user",
                        sessionId: "ses-search",
                        messageTimeMs: null,
                    },
                ]);
                const server = Bun.serve({
                    port: 0,
                    hostname: "127.0.0.1",
                    fetch() {
                        return Response.json({
                            choices: [
                                {
                                    message: {
                                        content: JSON.stringify({
                                            answer: "答案一行",
                                            memoryIds: [],
                                        }),
                                    },
                                },
                            ],
                            session: { splice: { resume_ok: true } },
                        });
                    },
                });
                const dir = createTestTempDirFromPath(join(tmpdir(), "mc-wiki-fusion-"));
                const prefixPath = join(dir, "prefix.json");
                writeFileSync(prefixPath, prefix);
                const wiki = { enabled, source_root: "/tmp/global-wiki" };
                try {
                    const tools = createCtxSearchTools({
                        db,
                        resolveProjectPath: () => "/repo/project",
                        memoryEnabled: false,
                        embeddingEnabled: false,
                        readMessages: () => [],
                        wiki,
                        resolveStrataAsk: () => ({
                            ...connection,
                            baseUrl: String(server.url).replace(/\/$/, ""),
                            prefixPath,
                        }),
                    });
                    await tools.ctx_search.execute(
                        { query },
                        toolContext("ses-search", "/repo/project"),
                    );
                    expect(spy.mock.calls[0]?.[4]?.sources).toEqual(
                        enabled ? [...defaultFusionSources, "wiki"] : [...defaultFusionSources],
                    );
                    expect(spy.mock.calls[0]?.[4]?.wiki).toEqual(wiki);
                    expect(spy.mock.calls[0]?.[4]?.wikiFallback).toBe(true);
                } finally {
                    spy.mockRestore();
                    server.stop(true);
                    rmSync(dir, { recursive: true, force: true });
                }
            }
        });

        it("lets memory and suppressed-visible memory prevent wiki in the default fusion pre-run", async () => {
            const gateQuery = "default memory wiki gate needle";
            const memory = insertMemory(db, {
                projectPath: "/repo/project",
                category: "RESEARCH",
                content: `${gateQuery} stored only in project memory`,
            });
            const originalSearch = searchModule.unifiedSearch;
            const search = spyOn(searchModule, "unifiedSearch").mockImplementation(
                (database, session, project, searchQuery, options) =>
                    originalSearch(database, session, project, searchQuery, options),
            );
            const wiki = spyOn(wikiSearchModule, "searchWikiCorpus").mockResolvedValue({
                hits: [
                    {
                        path: "unused.md",
                        line: 1,
                        snippet: "wiki must not run",
                        preview: "wiki must not run",
                        modifiedAtMs: Date.parse("2026-01-15T00:00:00.000Z"),
                    },
                ],
                partial: false,
            });
            let requests = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    requests++;
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({ answer: "记忆答案", memoryIds: [] }),
                                },
                            },
                        ],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-memory-wiki-gate-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                wiki: { enabled: true, source_root: "/tmp/wiki-must-not-run" },
                resolveStrataAsk: () => ({
                    ...connection,
                    baseUrl: String(server.url).replace(/\/$/, ""),
                    prefixPath,
                }),
            });
            try {
                for (const suppress of [false, true]) {
                    if (suppress) {
                        db.prepare(
                            `INSERT INTO session_meta (session_id, memory_block_ids) VALUES (?, ?)
                             ON CONFLICT(session_id) DO UPDATE SET memory_block_ids=excluded.memory_block_ids`,
                        ).run("ses-search", JSON.stringify([memory.id]));
                    }
                    const before = requests;
                    const output = await tools.ctx_search.execute(
                        { query: gateQuery },
                        toolContext("ses-search", "/repo/project"),
                    );
                    expect(output).toContain("记忆答案");
                    expect(requests).toBe(before + 1);
                }
                expect(wiki).not.toHaveBeenCalled();
                expect(search).toHaveBeenCalledTimes(2);
                for (const call of search.mock.calls) {
                    expect(call[4]?.sources).toContain("memory");
                    expect(call[4]?.sources).toContain("wiki");
                    expect(call[4]?.wikiFallback).toBe(true);
                    expect(call[4]?.memoryGateOnly).toBe(true);
                }
            } finally {
                search.mockRestore();
                wiki.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("keeps a note over gate-only memory at limit one in the default fusion pre-run", async () => {
            const limitQuery = "memory gate limit note needle";
            insertMemory(db, {
                projectPath: "/repo/project",
                category: "RESEARCH",
                content: `${limitQuery} memory only`,
            });
            addNote(db, "session", {
                sessionId: "ses-search",
                content: `${limitQuery} note survives the limit`,
            });
            const originalSearch = searchModule.unifiedSearch;
            const search = spyOn(searchModule, "unifiedSearch").mockImplementation(
                (database, session, project, searchQuery, options) =>
                    originalSearch(database, session, project, searchQuery, options),
            );
            const wiki = spyOn(wikiSearchModule, "searchWikiCorpus").mockResolvedValue({
                hits: [],
                partial: false,
            });
            let requests = 0;
            let content = "";
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    requests++;
                    content = ((await req.json()) as { messages: Array<{ content: string }> })
                        .messages[0]!.content;
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({ answer: "限额答案", memoryIds: [] }),
                                },
                            },
                        ],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-memory-gate-limit-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                wiki: { enabled: true, source_root: "/tmp/wiki-must-not-run" },
                resolveStrataAsk: () => ({
                    ...connection,
                    baseUrl: String(server.url).replace(/\/$/, ""),
                    prefixPath,
                }),
            });
            try {
                const output = await tools.ctx_search.execute(
                    { query: limitQuery, limit: 1 },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(output).toContain("限额答案");
                expect(content).toContain("note survives the limit");
                expect(requests).toBe(1);
                expect(wiki).not.toHaveBeenCalled();
                expect(search).toHaveBeenCalledTimes(1);
                expect(search.mock.calls[0]?.[4]?.memoryGateOnly).toBe(true);
            } finally {
                search.mockRestore();
                wiki.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("passes fallback shard body and path to one answer call and keeps existing citations", async () => {
            const fallbackQuery = "wiki fallback needle";
            const shardText = `first line ${fallbackQuery}\noriginal shard body marker`;
            const search = spyOn(searchModule, "unifiedSearch").mockResolvedValue([{
                source: "wiki", content: shardText, snippet: shardText, score: null, rankWeight: 1,
                path: "guide.md", startByte: 17, endByte: 85, fallback: true,
            }]);
            let requests = 0;
            let content = "";
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    requests++;
                    content = ((await req.json()) as { messages: Array<{ content: string }> }).messages[0]!.content;
                    return Response.json({
                        choices: [{ message: { content: JSON.stringify({ answer: "wiki 融合答案", memoryIds: [] }) } }],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-wiki-fallback-fusion-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                wiki: { enabled: true },
                resolveStrataAsk: () => ({ ...connection, baseUrl: String(server.url).replace(/\/$/, ""), prefixPath }),
            });
            try {
                const output = await tools.ctx_search.execute(
                    { query: fallbackQuery }, toolContext("ses-search", "/repo/project"),
                );
                expect(search).toHaveBeenCalledTimes(1);
                expect(search.mock.calls[0]?.[4]?.wikiFallback).toBe(true);
                expect(requests).toBe(1);
                expect(content).toContain("guide.md");
                expect(content).toContain("original shard body marker");
                expect(output).toContain("wiki 融合答案");
                expect(output).toContain("Wiki 小节：\n- [wiki] guide.md bytes=17-85");
                expect(output).not.toContain("original shard body marker");

                const raw = await tools.ctx_search.execute(
                    { query: fallbackQuery, sources: ["wiki"] }, toolContext("ses-search", "/repo/project"),
                );
                expect(requests).toBe(1);
                expect(raw).toContain("guide.md");
                expect(raw).toContain(shardText);
            } finally {
                search.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("appends reserved hits on fusion answered and miss, never on classic fallback or into the model turn", async () => {
            const messageResult: MessageSearchResult = {
                source: "message",
                content: "reserved snippet body",
                score: 1,
                messageOrdinal: 7,
                messageId: "m7",
                role: "user",
                sessionId: "ses-reserved-full",
                messageTimeMs: 1767225600000,
            };
            const gitResult: GitCommitSearchResult = {
                source: "git_commit",
                content: "reserved commit subject",
                score: 1,
                sha: "sha-reserved-1",
                shortSha: "sres1",
                author: null,
                committedAtMs: 1767225600000,
                matchType: "fts",
            };
            const APPENDIX = [
                "保留命中：",
                "- [message] ses-rese 2026-01-01T00:00:00.000Z reserved snippet body",
                '  ctx_expand(sessionId: "ses-reserved-full", message: 7)',
                "- [git_commit] sres1 2026-01-01T00:00:00.000Z reserved commit subject",
            ].join("\n");
            let mode: "hit" | "miss" | "409" = "hit";
            let chatMessages: Array<{ role: string; content: string }> = [];
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    chatMessages = (
                        (await req.json()) as { messages: Array<{ role: string; content: string }> }
                    ).messages;
                    if (mode === "409") return new Response(null, { status: 409 });
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content:
                                        mode === "hit"
                                            ? JSON.stringify({ answer: "保留答案", memoryIds: [] })
                                            : "记忆库中无",
                                },
                            },
                        ],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-reserved-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            // Only fusion pre-runs pass the collector; plain classic calls
            // (sources given or not) never see it.
            const spy = spyOn(searchModule, "unifiedSearch").mockImplementation(
                async (_db, _session, _project, _query, options) => {
                    if (options?.sources) {
                        options.collectReservedCandidates?.({
                            messages: [messageResult],
                            gitCommits: [gitResult],
                            currentSessionMessages: [],
                        });
                    } else {
                        expect(options?.collectReservedCandidates).toBeUndefined();
                    }
                    return [messageResult, gitResult];
                },
            );
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: false,
                embeddingEnabled: false,
                readMessages: () => [],
                resolveStrataAsk: () => ({
                    ...connection,
                    baseUrl: String(server.url).replace(/\/$/, ""),
                    prefixPath,
                }),
            });
            try {
                const classicText = await classic([...fusionSources]);
                const answered = await tools.ctx_search.execute(
                    { query },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(answered).toBe(
                    `答案：\n保留答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}\n\n${APPENDIX}`,
                );
                // Reserved hits never enter the model turn.
                expect(chatMessages[0]?.content).not.toContain("保留命中：");
                expect(chatMessages[0]?.content).not.toContain("ctx_expand(sessionId:");
                mode = "miss";
                const missed = await tools.ctx_search.execute(
                    { query },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(missed).toBe(`${classicText}\n\n${APPENDIX}`);
                mode = "409";
                const fullFallback = await tools.ctx_search.execute(
                    { query },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(fullFallback).toBe(classicText);
                expect(fullFallback).not.toContain("保留命中：");
                // Three fusion pre-runs collected candidates; the plain classic
                // baseline and the full-classic fallback never did.
                const collectors = spy.mock.calls.map(
                    (call) =>
                        (call[4] as { collectReservedCandidates?: unknown } | undefined)
                            ?.collectReservedCandidates,
                );
                expect(collectors.filter(Boolean)).toHaveLength(3);
                expect(collectors[collectors.length - 1]).toBeUndefined();
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("reuses the one default classic pre-run on a cache miss", async () => {
            let chatMessages: Array<{ role: string; content: string }> = [];
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    chatMessages = (
                        (await req.json()) as { messages: Array<{ role: string; content: string }> }
                    ).messages;
                    return Response.json({ choices: [{ message: { content: "记忆库中无" } }] });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const spy = spyOn(searchModule, "unifiedSearch");
            try {
                const baseline = await classic([...fusionSources]);
                spy.mockClear();
                const tools = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: false,
                    embeddingEnabled: false,
                    readMessages: () => [],
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                const result = await tools.ctx_search.execute(
                    { query },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(result).toBe(baseline);
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual([...defaultFusionSources]);
                expect(chatMessages[0]?.content).toBe(
                    STRATA_ASK_T4.replace("{status}", "").replace("{q}", query),
                );
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("reuses the one default classic pre-run when Strata fails", async () => {
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch: () => new Response(null, { status: 404 }),
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const spy = spyOn(searchModule, "unifiedSearch");
            try {
                const baseline = await classic([...fusionSources]);
                spy.mockClear();
                const tools = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: false,
                    embeddingEnabled: false,
                    readMessages: () => [],
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                expect(
                    await tools.ctx_search.execute(
                        { query },
                        toolContext("ses-search", "/repo/project"),
                    ),
                ).toBe(baseline);
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual([...defaultFusionSources]);
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("logs a failing timestamp side-query and returns classic without calling Strata", async () => {
            let calls = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    calls++;
                    return new Response(null, { status: 404 });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const search = spyOn(searchModule, "unifiedSearch").mockResolvedValue([
                {
                    source: "message",
                    content: "sqlite archive",
                    score: 1,
                    messageOrdinal: 3,
                    messageId: "m3",
                    role: "user",
                    sessionId: "ses-search",
                    messageTimeMs: null,
                },
            ]);
            const originalPrepare = db.prepare.bind(db);
            const prepare = spyOn(db, "prepare").mockImplementation((sql) => {
                if (sql.includes("SELECT message_ordinal, message_time_ms")) {
                    throw new Error("side-query failed");
                }
                return originalPrepare(sql);
            });
            const logged = spyOn(logger, "log").mockImplementation(() => {});
            try {
                const baseline = await classic([...fusionSources]);
                search.mockClear();
                const tools = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: true,
                    embeddingEnabled: false,
                    readMessages: () => [],
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                expect(
                    await tools.ctx_search.execute(
                        { query },
                        toolContext("ses-search", "/repo/project"),
                    ),
                ).toBe(baseline);
                expect(search).toHaveBeenCalledTimes(1);
                search.mockImplementation(async (_db, _session, _project, _query, options) =>
                    options?.sources
                        ? [
                              {
                                  source: "message",
                                  content: "sqlite archive",
                                  score: 1,
                                  messageOrdinal: 3,
                                  messageId: "m3",
                                  role: "user",
                                  sessionId: "ses-search",
                                  messageTimeMs: null,
                              },
                          ]
                        : [
                              {
                                  source: "memory",
                                  content: "sqlite memory hit",
                                  score: 1,
                                  memoryId: 123,
                                  category: "RESEARCH",
                                  matchType: "fts",
                              },
                          ],
                );
                for (const marker of ["sidecar-stale", "pending-write"]) {
                    const markerPath = `${prefixPath}.${marker}.json`;
                    writeFileSync(
                        markerPath,
                        marker === "sidecar-stale"
                            ? JSON.stringify({ reason: "skipped_recovery", at: "now" })
                            : "{}",
                    );
                    search.mockClear();
                    const result = await tools.ctx_search.execute(
                        { query },
                        toolContext("ses-search", "/repo/project"),
                    );
                    expect(result).toContain("sqlite memory hit");
                    expect(search).toHaveBeenCalledTimes(2);
                    expect(search.mock.calls[1]?.[4]?.sources).toBeUndefined();
                    rmSync(markerPath);
                }
                writeFileSync(statusChangesPathFor(prefixPath, "mc-mem-v1.bin"), '{"op":"rem');
                search.mockClear();
                expect(
                    await tools.ctx_search.execute(
                        { query },
                        toolContext("ses-search", "/repo/project"),
                    ),
                ).toContain("sqlite memory hit");
                expect(search).toHaveBeenCalledTimes(2);
                expect(search.mock.calls[1]?.[4]?.sources).toBeUndefined();
                expect(calls).toBe(0);
                expect(logged).toHaveBeenCalledWith(
                    "[ctx_search] transient-material fallback: side-query failed",
                );
            } finally {
                logged.mockRestore();
                prepare.mockRestore();
                search.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("does not leak a matching memory into fusion's failed-search fallback", async () => {
            insertMemory(db, {
                projectPath: "/repo/project",
                category: "RESEARCH",
                content: "where is the sqlite path /secret/memory-only",
            });
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch: () => new Response(null, { status: 404 }),
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const common = {
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            };
            const ctx = toolContext("ses-search", "/repo/project");
            try {
                const baseline = await createCtxSearchTools(common).ctx_search.execute(
                    { query, sources: [...fusionSources] },
                    ctx,
                );
                const classicAll = await createCtxSearchTools(common).ctx_search.execute(
                    { query },
                    ctx,
                );
                expect(classicAll).toContain("/secret/memory-only");
                const fused = createCtxSearchTools({
                    ...common,
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                const result = await fused.ctx_search.execute({ query }, ctx);
                expect(result).toBe(baseline);
                expect(result).not.toContain("/secret/memory-only");
            } finally {
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("answers or terminally misses memory-only without classic; failure falls back to memory once", async () => {
            let mode: "answered" | "miss" | "json-miss" | "invalid" | "failed" = "answered";
            let chatMessages: Array<{ role: string; content: string }> = [];
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    if (mode === "failed") return new Response(null, { status: 404 });
                    chatMessages = (
                        (await req.json()) as { messages: Array<{ role: string; content: string }> }
                    ).messages;
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content:
                                        mode === "miss"
                                            ? "记忆库中无"
                                            : mode === "json-miss"
                                              ? JSON.stringify({
                                                    answer: "记忆库中无",
                                                    memoryIds: [],
                                                })
                                              : mode === "invalid"
                                                ? "旧格式"
                                                : JSON.stringify({
                                                      answer: "记忆答案",
                                                      memoryIds: [],
                                                  }),
                                },
                            },
                        ],
                        session: { restored: { tokens: 3 } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const spy = spyOn(searchModule, "unifiedSearch");
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                resolveStrataAsk: () => ({
                    ...connection,
                    baseUrl: String(server.url).replace(/\/$/, ""),
                    prefixPath,
                }),
            });
            const ctx = toolContext("ses-search", "/repo/project");
            try {
                insertMemory(db, {
                    projectPath: "/repo/project",
                    category: "RESEARCH",
                    content: "where is the sqlite path /data/context.db",
                });
                const fallbackTool = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: true,
                    embeddingEnabled: false,
                    readMessages: () => [],
                });
                const baseline = await fallbackTool.ctx_search.execute(
                    { query, sources: ["memory"] },
                    ctx,
                );
                spy.mockClear();
                const answered = await tools.ctx_search.execute(
                    { query, sources: ["memory"] },
                    ctx,
                );
                expect(answered).toBe(
                    `答案：\n记忆答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
                );
                expect(spy).toHaveBeenCalledTimes(0);
                expect(chatMessages[0]?.content).toBe(
                    STRATA_ASK_T4.replace("{status}", "").replace("{q}", query),
                );
                mode = "miss";
                expect(
                    await tools.ctx_search.execute({ query, sources: ["memory", "memory"] }, ctx),
                ).toBe(`记忆库中无\n${STRATA_ASK_FOOTER}`);
                expect(spy).toHaveBeenCalledTimes(0);
                mode = "json-miss";
                expect(await tools.ctx_search.execute({ query, sources: ["memory"] }, ctx)).toBe(
                    `记忆库中无\n${STRATA_ASK_FOOTER}`,
                );
                mode = "invalid";
                expect(await tools.ctx_search.execute({ query, sources: ["memory"] }, ctx)).toBe(
                    baseline,
                );
                expect(spy).toHaveBeenCalledTimes(1);
                spy.mockClear();
                mode = "failed";
                const failed = await tools.ctx_search.execute({ query, sources: ["memory"] }, ctx);
                expect(failed).toBe(baseline);
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual(["memory"]);
                expect(readFileSync(prefixPath, "utf8")).toBe(prefix);
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("carries the status document on both cache routes, with materials only on fusion", async () => {
            const contents: string[] = [];
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    const body = (await req.json()) as { messages: Array<{ content: string }> };
                    contents.push(body.messages[0]!.content);
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({ answer: "记忆答案", memoryIds: [] }),
                                },
                            },
                        ],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            writeFileSync(
                statusChangesPathFor(prefixPath, "mc-mem-v1.bin"),
                `${JSON.stringify({ op: "remove", id: 42, kind: "archive", ts: "2026-11-01T00:00:00.000Z" })}\n`,
            );
            const spy = spyOn(searchModule, "unifiedSearch").mockResolvedValue([
                {
                    source: "message",
                    content: "sqlite archive marker",
                    score: 1,
                    messageOrdinal: 3,
                    messageId: "m3",
                    role: "user",
                    sessionId: "ses-search",
                    messageTimeMs: null,
                },
            ]);
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                resolveStrataAsk: () => ({
                    ...connection,
                    baseUrl: String(server.url).replace(/\/$/, ""),
                    prefixPath,
                }),
            });
            const ctx = toolContext("ses-search", "/repo/project");
            const cancellation = "已删除/已归档，上文同号条目作废";
            try {
                // memory-only: the status document rides along, materials never do.
                expect(await tools.ctx_search.execute({ query, sources: ["memory"] }, ctx)).toBe(
                    `答案：\n记忆答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
                );
                expect(spy).toHaveBeenCalledTimes(0);
                expect(contents[0]).toContain("【近期记忆变更】");
                expect(contents[0]).toContain(`讣：#42 ${cancellation}`);
                expect(contents[0]).not.toContain("【期外材料】");
                // The status document is one block ahead of the question, and fusion
                // carries that very same block.
                const memoryOnly = contents[0]!;
                const statusPrefix = memoryOnly.slice(0, memoryOnly.indexOf(`问题：${query}`));
                expect(statusPrefix.startsWith("【近期记忆变更】")).toBe(true);
                expect(statusPrefix.endsWith("\n\n")).toBe(true);
                // fusion: status document, then materials, then the question.
                expect(await tools.ctx_search.execute({ query }, ctx)).toBe(
                    `答案：\n记忆答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
                );
                expect(spy).toHaveBeenCalledTimes(1);
                const fused = contents[1]!;
                expect(fused.startsWith(statusPrefix)).toBe(true);
                expect(fused.slice(statusPrefix.length).startsWith("【期外材料】")).toBe(true);
                expect(fused).toContain("sqlite archive marker");
                expect(fused.indexOf("【近期记忆变更】")).toBeLessThan(
                    fused.indexOf("【期外材料】"),
                );
                expect(fused.indexOf("【期外材料】")).toBeLessThan(fused.indexOf(`问题：${query}`));
                expect(readFileSync(prefixPath, "utf8")).toBe(prefix);
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("falls back to classic retrieval when the status document cannot be read", async () => {
            let chatRequests = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    chatRequests++;
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({ answer: "记忆答案", memoryIds: [] }),
                                },
                            },
                        ],
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            writeFileSync(
                statusChangesPathFor(prefixPath, "mc-mem-v1.bin"),
                `${JSON.stringify({ op: "add", id: 7, ts: "2026-11-01T00:00:00.000Z" })}\n`,
            );
            const memory = insertMemory(db, {
                projectPath: "/repo/project",
                category: "RESEARCH",
                content: "where is the sqlite path statusfallbackmemory",
            });
            const lookup = spyOn(storageMemory, "getMemoriesByIds").mockImplementation(() => {
                throw new Error("database unavailable");
            });
            const common = {
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            };
            const ctx = toolContext("ses-search", "/repo/project");
            try {
                const baseline = await createCtxSearchTools(common).ctx_search.execute(
                    { query, sources: ["memory"] },
                    ctx,
                );
                const classicAll = await createCtxSearchTools(common).ctx_search.execute(
                    { query },
                    ctx,
                );
                const routedTools = createCtxSearchTools({
                    ...common,
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                const routed = await routedTools.ctx_search.execute(
                    { query, sources: ["memory"] },
                    ctx,
                );
                const fused = await routedTools.ctx_search.execute({ query }, ctx);
                // An unavailable status must rerun the full classic search, not
                // reuse the fusion route's non-memory materials.
                expect(baseline).toContain(`id=${memory.id}`);
                expect(routed).toBe(baseline);
                expect(routed).toContain("statusfallbackmemory");
                expect(classicAll).toContain("statusfallbackmemory");
                expect(fused).toBe(classicAll);
                expect(fused).toContain(`id=${memory.id}`);
                expect(chatRequests).toBe(0);
            } finally {
                lookup.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("sends retained removals and corrections on both routes whether or not the slot contains the old entries", async () => {
            const messages: string[] = [];
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    const body = (await req.json()) as { messages: Array<{ content: string }> };
                    messages.push(body.messages[0]!.content);
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({ answer: "记忆答案", memoryIds: [] }),
                                },
                            },
                        ],
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-retained-"));
            const prefixPath = join(dir, "prefix.json");
            const ledgerPath = statusChangesPathFor(prefixPath, "mc-mem-v1.bin");
            const ctx = toolContext("ses-search", "/repo/project");
            try {
                const archived = insertMemory(db, {
                    projectPath: "/repo/project",
                    category: "RESEARCH",
                    content: "where is sqlite archived old",
                });
                const updated = insertMemory(db, {
                    projectPath: "/repo/project",
                    category: "RESEARCH",
                    content: "where is sqlite updated old",
                });
                storageMemory.updateMemoryStatus(db, archived.id, "archived");
                const current = "where is sqlite updated new";
                storageMemory.updateMemoryContent(
                    db,
                    updated.id,
                    current,
                    computeNormalizedHash(current),
                );
                const ts = "2026-01-01T00:00:00.000Z";
                const row = (op: string, id: number) =>
                    JSON.stringify({
                        op,
                        id,
                        ts,
                        ...(op === "remove" ? { kind: "archive" } : {}),
                    });
                const added = [row("add", archived.id), row("add", updated.id)];
                const changed = [row("remove", archived.id), row("update", updated.id)];
                const routed = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: true,
                    embeddingEnabled: false,
                    readMessages: () => [],
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                const oldEntries = `#${archived.id} [RESEARCH] 〔${ts}〕：\n${archived.content}\n\n#${updated.id} [RESEARCH] 〔${ts}〕：\n${updated.content}`;
                for (const [oldSlot, addRecordedLate] of [
                    [oldEntries, false],
                    [oldEntries, true],
                    ["no memory entries", false],
                    ["no memory entries", true],
                ] as const) {
                    const rows = addRecordedLate ? [...changed, ...added] : [...added, ...changed];
                    writeFileSync(ledgerPath, `${rows.join("\n")}\n`);
                    writeFileSync(
                        prefixPath,
                        JSON.stringify([
                            { role: "system", content: "sys" },
                            { role: "user", content: oldSlot },
                            { role: "assistant", content: "ack" },
                        ]),
                    );
                    const before = messages.length;
                    expect(
                        await routed.ctx_search.execute({ query, sources: ["memory"] }, ctx),
                    ).toBe(
                        `答案：\n记忆答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
                    );
                    expect(await routed.ctx_search.execute({ query }, ctx)).toBe(
                        `答案：\n记忆答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
                    );
                    expect(messages).toHaveLength(before + 2);
                    for (const message of messages.slice(before)) {
                        expect(message).toContain(`讣：#${archived.id} 已删除/已归档`);
                        expect(message).toContain(
                            `正：#${updated.id} 已修改为：「${current}」，上文旧文作废`,
                        );
                        expect(message).not.toContain("增：");
                    }
                }
            } finally {
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("falls back with real memories after a restored edit or a torn status ledger", async () => {
            let chatRequests = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    chatRequests++;
                    return Response.json({ choices: [{ message: { content: "stale answer" } }] });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            const ledgerPath = statusChangesPathFor(prefixPath, "mc-mem-v1.bin");
            const common = {
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
            };
            const ctx = toolContext("ses-search", "/repo/project");
            const originalSearch = searchModule.unifiedSearch;
            const search = spyOn(searchModule, "unifiedSearch").mockImplementation(
                (database, session, project, text, options) =>
                    originalSearch(database, session, project, text, {
                        ...options,
                        countRetrievals: false,
                        measurementDisabled: true,
                    }),
            );
            try {
                const memory = insertMemory(db, {
                    projectPath: "/repo/project",
                    category: "RESEARCH",
                    content: "where is the sqlite path stale_before_restore",
                });
                writeFileSync(
                    prefixPath,
                    JSON.stringify([
                        { role: "system", content: "sys" },
                        {
                            role: "user",
                            content: `#${memory.id} [RESEARCH] 〔${new Date(memory.updatedAt).toISOString()}〕：\n${memory.content}`,
                        },
                        { role: "assistant", content: "ack" },
                    ]),
                );
                const ts = "2026-01-01T00:00:00.000Z";
                storageMemory.updateMemoryStatus(db, memory.id, "archived");
                const add = JSON.stringify({ op: "add", id: memory.id, ts });
                const remove = JSON.stringify({ op: "remove", id: memory.id, kind: "archive", ts });
                writeFileSync(ledgerPath, `${remove}\n`);
                // Model the dashboard: it restores and edits the database and
                // mutation log without appending an update to this slot's ledger.
                storageMemory.updateMemoryStatus(db, memory.id, "active");
                const content = "where is the sqlite path restorededitmemory";
                storageMemory.updateMemoryContent(
                    db,
                    memory.id,
                    content,
                    computeNormalizedHash(content),
                );
                const mutation = queueMemoryMutation(db, {
                    projectPath: "/repo/project",
                    mutationType: "update",
                    targetMemoryId: memory.id,
                    newContent: content,
                    queuedAt: Date.parse(ts) + 1000,
                });
                expect(mutation.queuedAt).toBeGreaterThan(Date.parse(ts));
                expect(readFileSync(ledgerPath, "utf8")).toBe(`${remove}\n`);
                expect(readFileSync(prefixPath, "utf8")).toContain("stale_before_restore");
                const classic = createCtxSearchTools(common);
                const baselineMemory = await classic.ctx_search.execute(
                    { query, sources: ["memory"] },
                    ctx,
                );
                const baselineAll = await classic.ctx_search.execute({ query }, ctx);
                expect(baselineMemory).toContain(`id=${memory.id}`);
                expect(baselineMemory).toContain("restorededitmemory");
                expect(baselineAll).toContain("restorededitmemory");
                const routed = createCtxSearchTools({
                    ...common,
                    resolveStrataAsk: () => ({
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    }),
                });
                // Do not rely on timestamps or mutation-log coverage: every live
                // remove is uncertain, including a restore without a known edit.
                const ledgers = [
                    `${remove}\n`,
                    `${JSON.stringify({ op: "update", id: memory.id, ts })}\n{"op":"rem`,
                    `${add}\n${remove}\n`,
                    `${remove}\n${add}\n`,
                ];
                for (const ledger of ledgers) {
                    writeFileSync(ledgerPath, ledger);
                    search.mockClear();
                    const memoryOnly = await routed.ctx_search.execute(
                        { query, sources: ["memory"] },
                        ctx,
                    );
                    expect(memoryOnly).toBe(baselineMemory);
                    expect(memoryOnly).not.toContain("讣");
                    expect(search).toHaveBeenCalledTimes(1);
                    expect(search.mock.calls[0]?.[4]?.sources).toEqual(["memory"]);
                    search.mockClear();
                    const fused = await routed.ctx_search.execute({ query }, ctx);
                    expect(fused).toBe(baselineAll);
                    expect(fused).not.toContain("讣");
                    expect(search).toHaveBeenCalledTimes(2);
                    expect(search.mock.calls[0]?.[4]?.sources).toEqual([...defaultFusionSources]);
                    expect(search.mock.calls[1]?.[4]?.sources).toBeUndefined();
                }
                // The dashboard can also restore an edit for an ID absent from
                // the slot. The retained remove still forces full fallback.
                writeFileSync(
                    prefixPath,
                    JSON.stringify([
                        { role: "system", content: "sys" },
                        { role: "user", content: "no memory entries" },
                        { role: "assistant", content: "ack" },
                    ]),
                );
                writeFileSync(ledgerPath, `${add}\n${remove}\n`);
                expect(await routed.ctx_search.execute({ query, sources: ["memory"] }, ctx)).toBe(
                    baselineMemory,
                );
                expect(await routed.ctx_search.execute({ query }, ctx)).toBe(baselineAll);
                expect(chatRequests).toBe(0);
            } finally {
                search.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("accepts limit on cache-routed queries and keeps it on the classic materials", async () => {
            let chatMessages: Array<{ role: string; content: string }> = [];
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                async fetch(req) {
                    chatMessages = (
                        (await req.json()) as { messages: Array<{ role: string; content: string }> }
                    ).messages;
                    return Response.json({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({ answer: "限额答案", memoryIds: [] }),
                                },
                            },
                        ],
                        session: { splice: { resume_ok: true } },
                    });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const spy = spyOn(searchModule, "unifiedSearch");
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: true,
                embeddingEnabled: false,
                readMessages: () => [],
                resolveStrataAsk: () => ({
                    ...connection,
                    baseUrl: String(server.url).replace(/\/$/, ""),
                    prefixPath,
                }),
            });
            const ctx = toolContext("ses-search", "/repo/project");
            try {
                const fused = await tools.ctx_search.execute({ query, limit: 2 }, ctx);
                expect(fused).toBe(
                    `答案：\n限额答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
                );
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0]?.[4]?.sources).toEqual([...defaultFusionSources]);
                expect(spy.mock.calls[0]?.[4]?.limit).toBe(2);
                spy.mockClear();
                const memoryOnly = await tools.ctx_search.execute(
                    { query, sources: ["memory"], limit: 2 },
                    ctx,
                );
                expect(memoryOnly).toBe(
                    `答案：\n限额答案\n\n依据记忆：\n无可核验的记忆依据\n${STRATA_ASK_FOOTER}`,
                );
                expect(spy).toHaveBeenCalledTimes(0);
                expect(chatMessages[0]?.content).toBe(
                    STRATA_ASK_T4.replace("{status}", "").replace("{q}", query),
                );
            } finally {
                spy.mockRestore();
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("does not call the network for other sources, dates, or an id list", async () => {
            let calls = 0;
            let resolved = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    calls++;
                    return Response.json({ n_restored: 1 });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const tools = createCtxSearchTools({
                db,
                resolveProjectPath: () => "/repo/project",
                memoryEnabled: false,
                embeddingEnabled: false,
                readMessages: () => [],
                resolveStrataAsk: () => {
                    resolved++;
                    return {
                        ...connection,
                        baseUrl: String(server.url).replace(/\/$/, ""),
                        prefixPath,
                    };
                },
            });
            const ctx = toolContext("ses-search", "/repo/project");
            try {
                await tools.ctx_search.execute({ query, sources: [] }, ctx);
                await tools.ctx_search.execute({ query, sources: ["note"] }, ctx);
                await tools.ctx_search.execute({ query, from: "2026-01-01" }, ctx);
                await tools.ctx_search.execute({ query, to: "2026-02-01" }, ctx);
                await tools.ctx_search.execute({ query: "#1035" }, ctx);
                await tools.ctx_search.execute(
                    { query, sources: ["memory", "note"], from: "2026-01-01" },
                    ctx,
                );
                await tools.ctx_search.execute(
                    { query, sources: ["memory", "note"], to: "2026-02-01" },
                    ctx,
                );
                await tools.ctx_search.execute(
                    { query: "#1035", sources: ["memory", "note"] },
                    ctx,
                );
                expect(calls).toBe(0);
                expect(resolved).toBe(0);
            } finally {
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("does not call the network when the project identity does not match", async () => {
            let calls = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    calls++;
                    return Response.json({ n_restored: 1 });
                },
            });
            const dir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(dir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            const live = {
                ...connection,
                baseUrl: String(server.url).replace(/\/$/, ""),
                prefixPath,
                project: "git:bound",
            };
            try {
                let resolved = 0;
                const forProject = (projectPath: string | undefined, useStrata: boolean) =>
                    createCtxSearchTools({
                        db,
                        resolveProjectPath: () => projectPath,
                        memoryEnabled: false,
                        embeddingEnabled: false,
                        readMessages: () => [],
                        ...(useStrata
                            ? {
                                  resolveStrataAsk: () => {
                                      resolved++;
                                      return live;
                                  },
                              }
                            : {}),
                    });
                const ctx = toolContext("ses-search", "/repo/project");
                const mismatchBaseline = await forProject("git:other", false).ctx_search.execute(
                    { query },
                    ctx,
                );
                const unresolvedBaseline = await forProject(undefined, false).ctx_search.execute(
                    { query },
                    ctx,
                );
                expect(String(unresolvedBaseline)).toContain(
                    "Error: Could not resolve project identity for search:",
                );
                expect(await forProject("git:other", true).ctx_search.execute({ query }, ctx)).toBe(
                    mismatchBaseline,
                );
                expect(await forProject(undefined, true).ctx_search.execute({ query }, ctx)).toBe(
                    unresolvedBaseline,
                );
                expect(resolved).toBe(1);
                expect(calls).toBe(0);
            } finally {
                server.stop(true);
                rmSync(dir, { recursive: true, force: true });
            }
        });

        it("treats a substitution failure as disabled with zero network", async () => {
            let calls = 0;
            const server = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch() {
                    calls++;
                    return Response.json({ n_restored: 1 });
                },
            });
            const xdg = createTestTempDirFromPath(join(tmpdir(), "mc-strata-xdg-"));
            const prefixDir = createTestTempDirFromPath(join(tmpdir(), "mc-strata-prefix-"));
            const prefixPath = join(prefixDir, "prefix.json");
            writeFileSync(prefixPath, prefix);
            mkdirSync(join(xdg, "cortexkit"), { recursive: true });
            writeFileSync(
                join(xdg, "cortexkit", "magic-context.jsonc"),
                JSON.stringify({
                    memory: {
                        strata_ask: {
                            enabled: true,
                            base_url: String(server.url).replace(/\/$/, ""),
                            api_key: "still-valid",
                            model: "qwen-test",
                            slot_file: "mc-mem-v1.bin",
                            prefix_path: `${prefixPath}{env:MC_STRATA_MISSING_LANG}`,
                            project: "/repo/project",
                        },
                    },
                }),
            );
            const previous = process.env.XDG_CONFIG_HOME;
            const previousLang = process.env.MC_STRATA_MISSING_LANG;
            delete process.env.MC_STRATA_MISSING_LANG;
            process.env.XDG_CONFIG_HOME = xdg;
            try {
                const baseline = await classic();
                const tools = createCtxSearchTools({
                    db,
                    resolveProjectPath: () => "/repo/project",
                    memoryEnabled: false,
                    embeddingEnabled: false,
                    readMessages: () => [],
                    resolveStrataAsk: () => resolveOpenCodeStrataAsk("/repo/project"),
                });
                const result = await tools.ctx_search.execute(
                    { query },
                    toolContext("ses-search", "/repo/project"),
                );
                expect(result).toBe(baseline);
                expect(calls).toBe(0);
            } finally {
                server.stop(true);
                if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
                else process.env.XDG_CONFIG_HOME = previous;
                if (previousLang === undefined) delete process.env.MC_STRATA_MISSING_LANG;
                else process.env.MC_STRATA_MISSING_LANG = previousLang;
                rmSync(xdg, { recursive: true, force: true });
                rmSync(prefixDir, { recursive: true, force: true });
            }
        });
    });
});
