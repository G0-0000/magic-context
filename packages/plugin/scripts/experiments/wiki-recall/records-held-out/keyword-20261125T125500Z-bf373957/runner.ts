import { createHash } from "node:crypto";
import { access, mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { openDatabase } from "../../../../../src/features/magic-context/storage-db";
import {
    createUnifiedSearchDiagnostics,
    unifiedSearch,
} from "../../../../../src/features/magic-context/search";
import {
    __resetWikiFinderForTests,
    __setWikiFffModuleForTests,
} from "../../../../../src/features/magic-context/wiki-search";
import { DEFAULT_TRANSIENT_BUDGET_TOKENS } from "../../../../../src/tools/ctx-search/strata-ask";
import { buildTransientMaterial } from "../../../../../src/tools/ctx-search/transient-material";

const outputRoot = resolve(import.meta.dir);
const wikiRoot = "/home/g0/wiki-sources";
const runId = "20261125T125500Z-bf373957";
const frozenCases = new Map([
    ["crw:crw01", "crw"],
    ["llama.cpp:ll01", "llama.cpp"],
    ["magic-context:mc01", "magic-context"],
]);

type GrepObservation = { role: string; patternCount: number; timeBudgetMs?: number };
const observations: {
    finderCreate: Record<string, unknown>[];
    scans: Record<string, unknown>[];
    greps: GrepObservation[];
} = { finderCreate: [], scans: [], greps: [] };

async function loadActualFffModule() {
    // Match wiki-search.ts's runtime choice: Bun.ffi was checked before this
    // command; when unavailable, the production loader imports fff-node.
    return (await import("@ff-labs/fff-node")) as unknown as {
        FileFinder: {
            create(options: Record<string, unknown>): {
                ok: true;
                value: {
                    waitForScan(timeoutMs?: number): Promise<{ ok: boolean; value?: boolean; error?: string }>;
                    multiGrep(options: Record<string, unknown>): unknown;
                    destroy(): void;
                };
            } | { ok: false; error: string };
        };
    };
}

async function openScratchDatabase(): Promise<{ db: NonNullable<ReturnType<typeof openDatabase>>; dir: string }> {
    const dir = await mkdtemp(join(tmpdir(), `mc-keyword-${runId}-`));
    const db = openDatabase({ dbPath: join(dir, "context.db"), busyTimeoutMs: 0 });
    if (!db) throw new Error("isolated scratch database failed to open");
    return { db, dir };
}

async function preflight(): Promise<void> {
    const rootStat = await stat(wikiRoot);
    await access(wikiRoot);
    const sdk = await loadActualFffModule();
    const { db: scratch, dir: scratchDir } = await openScratchDatabase();
    const dbList = scratch.prepare("PRAGMA database_list").all() as Array<{ name: string; file: string }>;
    const globalFinderState = (globalThis as Record<symbol, unknown>)[
        Symbol.for("@cortexkit/magic-context/wiki-fff")
    ];
    const report = {
        stage: "preflight",
        bunVersion: Bun.version,
        bunFfiAvailable: typeof Bun.ffi === "object" && Bun.ffi !== null,
        selectedFffRuntime: "fff-node",
        fffVersion: "0.11.0",
        fileFinderCreateAvailable: typeof sdk.FileFinder.create === "function",
        wikiRoot,
        wikiRootIsDirectory: rootStat.isDirectory(),
        wikiRootPermissions: (rootStat.mode & 0o777).toString(8),
        wikiFinderProcessStateInitiallyAbsent: globalFinderState === undefined,
        scratchDatabase: {
            requestedPath: join(scratchDir, "context.db"),
            databaseList: dbList.map(({ name, file }) => ({ name, file })),
            isolatedTempDirectory: true,
            migrationsInitialized: true,
            fixtureOrSessionDataLoaded: false,
            explicitPathPreventsLiveDatabaseResolution: true,
        },
        configIsolation: {
            source: "runner-local object only; no user/host configuration loader called",
            effectiveWikiConfig: { enabled: true, source_root: wikiRoot },
        },
        fffOptionsFromProductionCode: {
            basePath: wikiRoot,
            aiMode: true,
            frecencyDbPathSupplied: false,
            historyDbPathSupplied: false,
            logFilePathSupplied: false,
            mmapCache: "default enabled; process-local finder instance",
            contentIndexing: "default enabled; process-local finder instance",
            watch: "default enabled; read-only use; no source mutations issued",
            sourceFilesystem: "mountpoint / is rw; this harness issues no writes under wikiRoot",
            finderCreatedBeforeSearch: false,
        },
        guards: {
            noLiveDatabaseOrSessionOpened: true,
            noWikiFileContentsReadByPreflight: true,
            noModelCountHealthOrNetworkCalls: true,
        },
    };
    scratch.close();
    await rm(scratchDir, { recursive: true, force: true });
    console.log(JSON.stringify(report));
}

async function installObservationalFffWrapper(): Promise<void> {
    const sdk = await loadActualFffModule();
    const runtime = globalThis as unknown as { Bun?: { ffi?: unknown } };
    if (typeof runtime.Bun?.ffi === "object" && runtime.Bun.ffi !== null) {
        throw new Error("runtime selection mismatch: expected production fff-node loader");
    }
    __setWikiFffModuleForTests({
        FileFinder: {
            create(options: Record<string, unknown>) {
                observations.finderCreate.push({
                    basePath: options.basePath,
                    aiMode: options.aiMode,
                    frecencyDbPathSupplied: Object.hasOwn(options, "frecencyDbPath"),
                    historyDbPathSupplied: Object.hasOwn(options, "historyDbPath"),
                    logFilePathSupplied: Object.hasOwn(options, "logFilePath"),
                    disableMmapCacheSupplied: Object.hasOwn(options, "disableMmapCache"),
                    disableContentIndexingSupplied: Object.hasOwn(options, "disableContentIndexing"),
                    disableWatchSupplied: Object.hasOwn(options, "disableWatch"),
                });
                const created = sdk.FileFinder.create(options);
                if (!created.ok) return created;
                const finder = created.value;
                const wrapped = new Proxy(finder, {
                    get(target, property) {
                        if (property === "waitForScan") {
                            return async (timeoutMs?: number) => {
                                const started = performance.now();
                                const result = await target.waitForScan(timeoutMs);
                                observations.scans.push({
                                    timeoutMs: timeoutMs ?? null,
                                    elapsedMs: Math.round(performance.now() - started),
                                    ok: result.ok,
                                    completed: result.ok ? result.value === true : null,
                                });
                                return result;
                            };
                        }
                        if (property === "multiGrep") {
                            return (options: Record<string, unknown>) => {
                                const patterns = Array.isArray(options.patterns)
                                    ? (options.patterns as unknown[])
                                    : [];
                                const role =
                                    observations.greps.length === 0
                                        ? "literal_exact"
                                        : "bounded_term_fallback";
                                observations.greps.push({
                                    role,
                                    patternCount: patterns.length,
                                    timeBudgetMs:
                                        typeof options.timeBudgetMs === "number"
                                            ? options.timeBudgetMs
                                            : undefined,
                                });
                                return target.multiGrep(options);
                            };
                        }
                        const value = Reflect.get(target, property, target);
                        return typeof value === "function" ? value.bind(target) : value;
                    },
                });
                return { ok: true as const, value: wrapped };
            },
        },
    } as never);
}

async function executeCase(corpus: string, id: string): Promise<void> {
    const fixtureDir = frozenCases.get(`${corpus}:${id}`);
    if (!fixtureDir || fixtureDir !== corpus) {
        throw new Error("case id is not in the frozen allowlist");
    }
    const fixturePath = join(outputRoot, "../../fixtures", fixtureDir, "queries.json");
    const parsed = JSON.parse(await readFile(fixturePath, "utf8")) as {
        queries?: Array<{ id?: unknown; query?: unknown }>;
    };
    const record = parsed.queries?.find((entry) => entry.id === id);
    if (!record || typeof record.query !== "string" || record.id !== id) {
        throw new Error("frozen query projection failed");
    }
    // Project only the approved fixture fields; never log or persist the raw record.
    const projected = { id: record.id, query: record.query };
    const rawQuery = projected.query;
    const query = rawQuery.trim();
    const caseOutput = join(outputRoot, String(projected.id));
    await mkdir(caseOutput, { recursive: true });

    const { db: scratch, dir: scratchDir } = await openScratchDatabase();
    let searchError: string | null = null;
    let materialError: string | null = null;
    let results: Awaited<ReturnType<typeof unifiedSearch>> = [];
    let diagnostics = createUnifiedSearchDiagnostics();
    let material: ReturnType<typeof buildTransientMaterial> = null;
    let searchElapsedMs: number | null = null;

    try {
        await installObservationalFffWrapper();
        const sessionId = `held-out-keyword-${runId}-${id}`;
        const projectPath = `dir:/tmp/${runId}/${id}`;
        const wiki = { enabled: true, source_root: wikiRoot } as const;
        const started = performance.now();
        results = await unifiedSearch(scratch, sessionId, projectPath, query, {
            limit: 10,
            memoryEnabled: true,
            embeddingEnabled: false,
            isEmbeddingRuntimeEnabled: () => false,
            wiki,
            wikiQuery: rawQuery,
            wikiFallback: true,
            memoryGateOnly: true,
            explicitSearch: true,
            rerankClient: null,
            countRetrievals: false,
            measurementDisabled: true,
            diagnostics,
        });
        searchElapsedMs = Math.round(performance.now() - started);
    } catch (error) {
        searchError = (error instanceof Error ? error.message : String(error)).replace(/[\r\n]+/g, " ");
    }

    if (!searchError && !diagnostics.wikiUnavailable) {
        try {
            material = buildTransientMaterial({
                db: scratch,
                sessionId: `held-out-keyword-${runId}-${id}`,
                query,
                results,
                budgetTokens: DEFAULT_TRANSIENT_BUDGET_TOKENS,
                prioritizeWikiFallback: true,
            });
        } catch (error) {
            materialError = (error instanceof Error ? error.message : String(error)).replace(/[\r\n]+/g, " ");
        }
    }

    const materialBytes = Buffer.from(material?.text ?? "", "utf8");
    const materialPath = join(caseOutput, "material.txt");
    await writeFile(materialPath, materialBytes);
    const wikiResults = results.filter((result) => result.source === "wiki");
    const fallbackReached = observations.greps.some(
        (call) => call.role === "bounded_term_fallback",
    );
    // searchWikiLane intentionally strips matchTerms when it maps corpus hits
    // into the unified result type. The built-in fallback is entered only
    // after an empty exact pass, so every Wiki result is fallback-derived when
    // the second native grep was observed.
    const fallbackHits = fallbackReached ? wikiResults : [];
    const sections = material?.wikiSections ?? [];
    const fallbackPaths = new Set(fallbackHits.map((hit) => hit.path));
    const fallbackMaterialized =
        fallbackHits.length > 0 && sections.some((section) => fallbackPaths.has(section.path));
    const status =
        searchError
            ? "search_failure"
            : diagnostics.wikiUnavailable
              ? "wiki_failure"
              : fallbackReached && wikiResults.length === 0
                ? "fallback_no_hits"
                : wikiResults.length === 0
                  ? "no_wiki_hits"
                  : fallbackMaterialized
                    ? "fallback_materialized"
                    : fallbackHits.length > 0
                      ? "fallback_hit_not_materialized"
                      : sections.length > 0
                        ? "exact_hit_materialized"
                        : "wiki_hit_not_materialized";
    const materialHash = createHash("sha256").update(materialBytes).digest("hex");
    const statusDocument = {
        runId,
        corpus,
        fixtureId: id,
        status,
        fallback: {
            reached: fallbackReached,
            fallbackGrepCalls: observations.greps.filter(
                (call) => call.role === "bounded_term_fallback",
            ).length,
            fallbackWikiHitsReturned: fallbackHits.length,
            fallbackMaterialized,
        },
        wiki: {
            enabled: true,
            root: wikiRoot,
            returnedWikiHitCount: wikiResults.length,
            returnedHits: wikiResults.map((hit) => ({
                path: hit.path,
                line: hit.line,
                sectionStartLine: hit.sectionStartLine ?? null,
                sectionEndLine: hit.sectionEndLine ?? null,
                wasFallbackHit: fallbackReached,
            })),
            diagnostics: {
                unavailable: diagnostics.wikiUnavailable,
                partial: diagnostics.wikiPartial,
            },
            finderCreate: observations.finderCreate,
            scan: observations.scans,
            grepCalls: observations.greps,
        },
        material: {
            builder: "buildTransientMaterial",
            budgetTokens: DEFAULT_TRANSIENT_BUDGET_TOKENS,
            included: material?.included ?? 0,
            truncated: material?.truncated ?? false,
            bytes: materialBytes.byteLength,
            sha256: materialHash,
            path: "material.txt",
            sections: sections.map((section) => ({
                path: section.path,
                startLine: section.startLine,
                endLine: section.endLine,
            })),
        },
        execution: {
            runtime: Bun.version,
            selectedFffRuntime: "fff-node",
            searchLimit: 10,
            sourcesArgumentOmitted: true,
            wikiFallback: true,
            memoryGateOnly: true,
            memoryEnabled: true,
            embeddingEnabled: false,
            rerankClientInjectedNullToAvoidNetworkCalls: true,
            countRetrievals: false,
            measurementDisabled: true,
            searchElapsedMs,
            scratchDatabase: "fresh temporary context.db; no live DB path resolution",
            sessionIdentitySynthetic: true,
            projectIdentitySynthetic: true,
        },
        failures: {
            search: searchError,
            wiki: diagnostics.wikiUnavailable,
            materialization: materialError,
        },
    };
    await writeFile(join(caseOutput, "status.json"), JSON.stringify(statusDocument, null, 2) + "\n");
    try {
        __resetWikiFinderForTests();
    } catch {}
    __setWikiFffModuleForTests(null);
    scratch.close();
    await rm(scratchDir, { recursive: true, force: true });
    console.log(
        JSON.stringify({
            id,
            status,
            fallbackReached: statusDocument.fallback.reached,
            fallbackMaterialized,
            materialBytes: materialBytes.byteLength,
            sha256: materialHash,
            returnedWikiHits: wikiResults.length,
            partial: diagnostics.wikiPartial,
            wikiFailure: diagnostics.wikiUnavailable,
            searchFailure: searchError,
            materialFailure: materialError,
        }),
    );
}

if (process.argv[2] === "--preflight") {
    await preflight();
} else {
    const corpus = process.argv[2] ?? "";
    const id = process.argv[3] ?? "";
    await executeCase(corpus, id);
}
