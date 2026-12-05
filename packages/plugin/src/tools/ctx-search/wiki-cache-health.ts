/**
 * Wiki planner slot cache health bridge.
 *
 * The wiki "cache" is the model server's named session slot selected by
 * `wiki.slot`: production recall only RESTORES it (`callRestorePlanner`), so a
 * cold build (one save) is the explicit reset this module exposes. The derived
 * SQLite index (`wiki.index_path`) and every wiki source file are deliberately
 * untouched — nothing here reads, rebuilds, or deletes them.
 *
 * Exported for the workbench (Bun, direct path import from the local fork — no
 * package export is added for it):
 *
 * - `getWikiCacheHealth` is strictly read-only: it never calls the model
 *   server, so `configured` proves the configuration and its trusted
 *   connection resolve — NOT that the remote slot is ready.
 * - `resetWikiCache` cold-builds and saves the slot from `wiki.asset_dir` with
 *   the same planner instructions, schema and ontology the recall path uses,
 *   over the same loopback Chat Completions protocol `planWikiHybrid` restores
 *   from. Success resolves only after the server confirms the save. Failures
 *   THROW a `WikiCacheResetError` with code `UNKNOWN_CACHE` (no configured wiki
 *   cache) or `BUSY` (a reset is already running), or a plain Error whose
 *   message describes the real failure.
 *
 * Cross-process mutual exclusion uses this module's own lock file under the
 * shared magic-context storage dir (`wiki-cache/reset.lock`). It is NOT the
 * strata `prefix_path` cache lock: the memory slots own that one, and a wiki
 * reset must never serialize against (or be mistaken for) a memory rebuild.
 */

import { randomBytes } from "node:crypto";
import {
    closeSync,
    mkdirSync,
    openSync,
    readFileSync,
    statSync,
    unlinkSync,
    writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { loadPluginConfigDetailed } from "../../config";
import {
    callPlannerTransport,
    type PlannerReply,
    type PlannerRequest,
    type PlannerSchema,
    plannerRequest,
    WIKI_ONTOLOGY_FILES,
} from "../../features/magic-context/wiki-hybrid-planner";
import { getMagicContextStorageDir } from "../../shared/data-path";
import { log } from "../../shared/logger";
import { nonEmpty, strataWikiConnectionForProject } from "./strata-ask";

/** Seed question saved into the slot; recall only varies the question. */
const WIKI_CACHE_SEED_QUESTION = "wiki cache reset seed";

const WIKI_CACHE_STATE_DIR = "wiki-cache";
const WIKI_RESET_LOCK_NAME = "reset.lock";
// A reset is bounded by the planner transport timeout (180 s); a lock without a
// process-start token is only judged by age and takes a generous multiple.
const WIKI_RESET_LOCK_STALE_MS = 15 * 60_000;

export type WikiCacheStatus = "configured" | "unconfigured";

export interface WikiCacheHealth {
    /**
     * `configured` = the wiki cache's configuration and its trusted connection
     * resolve. It is NOT proof that the remote slot is ready: readiness is only
     * observable by a restore, which the read-only health path never performs.
     */
    status: WikiCacheStatus;
    /** Configured slot basename, validated by the connection resolver. */
    slot: string | null;
    /** Configured absolute asset directory (planner prompt/schema/ontology). */
    assetDir: string | null;
    /** True only while a LIVE reset holds the wiki reset lock. */
    resetting: boolean;
    error?: string;
}

export type WikiCacheResetErrorCode = "UNKNOWN_CACHE" | "BUSY";

/** Failure carrier for resetWikiCache: thrown, never returned. */
export class WikiCacheResetError extends Error {
    readonly code: WikiCacheResetErrorCode;

    constructor(code: WikiCacheResetErrorCode, message: string) {
        super(message);
        this.name = "WikiCacheResetError";
        this.code = code;
    }
}

export interface WikiCacheOptions {
    /**
     * Directory selecting the project-tier config file. Defaults to the home
     * directory, where hosts normally run: the wiki corpus is one process-global
     * user-level root, so no project override can exist (the trust filter drops
     * the whole `wiki` block from project config).
     */
    directory?: string;
}

export interface WikiCacheResetOptions extends WikiCacheOptions {
    /** HTTP transport seam; defaults to the global fetch. */
    fetchImpl?: typeof fetch;
}

interface WikiCacheTarget {
    slot: string;
    assetDir: string;
    baseUrl: string;
    apiKey: string;
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function configTierUnreadable(loaded: ReturnType<typeof loadPluginConfigDetailed>): boolean {
    return (
        loaded.sources.userConfig === "project-file-parse-error" ||
        loaded.sources.userConfig === "project-file-io-error" ||
        loaded.sources.projectConfig === "project-file-parse-error" ||
        loaded.sources.projectConfig === "project-file-io-error"
    );
}

/**
 * Resolve the wiki cache target through the same trusted connection the recall
 * path uses. Schema recovery is not blocking: the fields this target depends on
 * are read from the effective (defaulted) config and validated directly, so an
 * unrelated recovered block cannot flip the wiki cache to unconfigured. A
 * parse/IO failure IS blocking — that tier's values were never read.
 */
function resolveWikiCacheTarget(directory: string): {
    target: WikiCacheTarget | null;
    error: string | null;
} {
    let loaded: ReturnType<typeof loadPluginConfigDetailed>;
    try {
        loaded = loadPluginConfigDetailed(directory, false);
    } catch (error) {
        return { target: null, error: `配置加载失败：${messageOf(error)}` };
    }
    if (configTierUnreadable(loaded))
        return { target: null, error: "配置未能读取（解析或读取失败）" };
    if (loaded.config.wiki?.enabled !== true) return { target: null, error: "wiki.enabled 未启用" };
    const slot = nonEmpty(loaded.config.wiki.slot);
    if (!slot) return { target: null, error: "wiki.slot 未配置" };
    const assetDir = nonEmpty(loaded.config.wiki.asset_dir);
    if (!assetDir || !isAbsolute(assetDir))
        return { target: null, error: "wiki.asset_dir 未配置或不是绝对路径" };
    // Base URL and credentials are shared by every strata target; the primary
    // bound project identifies one deterministically. Recall passes its own
    // session identity, which must equal one of these to resolve at all.
    const raw = loaded.config.memory?.strata_ask;
    const identity = nonEmpty(raw?.project) ?? nonEmpty(raw?.targets?.[0]?.project);
    if (!identity) return { target: null, error: "memory.strata_ask.project 未配置" };
    const connection = strataWikiConnectionForProject(loaded.config, identity, slot);
    if (!connection) return { target: null, error: "wiki.slot 无法绑定到可信的 strata 连接" };
    return {
        target: { slot, assetDir, baseUrl: connection.baseUrl, apiKey: connection.apiKey },
        error: null,
    };
}

function wikiCacheStateDir(): string {
    return join(getMagicContextStorageDir(), WIKI_CACHE_STATE_DIR);
}

interface WikiResetLockFile {
    raw: string;
    owner: { pid: number; nonce: string; procStart: string | null } | null;
    modifiedAt: number;
}

function wikiResetLockPath(): string {
    return join(wikiCacheStateDir(), WIKI_RESET_LOCK_NAME);
}

function readWikiResetLock(): WikiResetLockFile | null {
    const path = wikiResetLockPath();
    let raw: string;
    try {
        raw = readFileSync(path, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
    }
    let modifiedAt = Date.now();
    try {
        modifiedAt = statSync(path).mtimeMs;
    } catch {
        // Vanished between read and stat: treat the fresh timestamp as the age.
    }
    try {
        const value = JSON.parse(raw) as { pid?: unknown; nonce?: unknown; procStart?: unknown };
        if (
            Number.isSafeInteger(value.pid) &&
            (value.pid as number) > 0 &&
            typeof value.nonce === "string" &&
            value.nonce.length > 0
        ) {
            const procStart =
                typeof value.procStart === "string" && /^\d+$/.test(value.procStart)
                    ? value.procStart
                    : null;
            return {
                raw,
                owner: { pid: value.pid as number, nonce: value.nonce, procStart },
                modifiedAt,
            };
        }
    } catch {
        // A fresh empty or truncated payload may still be writing; age decides.
    }
    return { raw, owner: null, modifiedAt };
}

/** Field 22 of /proc/<pid>/stat (start time ticks), or null without /proc. */
function processStartToken(pid: number): string | null {
    let raw: string;
    try {
        raw = readFileSync(`/proc/${pid}/stat`, "utf8");
    } catch {
        return null;
    }
    const close = raw.lastIndexOf(")");
    if (close < 0) return null;
    const fields = raw
        .slice(close + 1)
        .trim()
        .split(/\s+/);
    const token = fields[19];
    return token !== undefined && /^\d+$/.test(token) ? token : null;
}

function wikiResetLockStale(lock: WikiResetLockFile): boolean {
    const owner = lock.owner;
    if (!owner) return Date.now() - lock.modifiedAt > WIKI_RESET_LOCK_STALE_MS;
    try {
        process.kill(owner.pid, 0);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
    }
    if (owner.procStart !== null) return processStartToken(owner.pid) !== owner.procStart;
    // Legacy payload or no /proc: only file age can prove abandonment.
    return Date.now() - lock.modifiedAt > WIKI_RESET_LOCK_STALE_MS;
}

/** Non-blocking probe: true while any live reset holds the wiki lock. */
function wikiResetLockHeld(): boolean {
    const lock = readWikiResetLock();
    return lock !== null && !wikiResetLockStale(lock);
}

interface WikiResetLock {
    raw: string;
    release: () => void;
}

/** Remove only the exact stale payload just observed, never a live owner's. */
function breakStaleWikiResetLock(observed: string): boolean {
    const current = readWikiResetLock();
    if (!current) return true;
    if (current.raw !== observed) return false;
    try {
        unlinkSync(wikiResetLockPath());
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return true;
}

/**
 * Non-blocking acquire: null means another live reset holds the lock. The
 * single-file lock carries pid plus the process-start token, so a reused pid is
 * never mistaken for a live owner. Normal completion releases it in `finally`.
 */
function acquireWikiResetLock(): WikiResetLock | null {
    mkdirSync(wikiCacheStateDir(), { recursive: true, mode: 0o700 });
    const path = wikiResetLockPath();
    const nonce = randomBytes(8).toString("hex");
    const raw = `${JSON.stringify({
        pid: process.pid,
        nonce,
        procStart: processStartToken(process.pid),
        startedAt: new Date().toISOString(),
    })}\n`;
    for (let attempt = 0; attempt < 2; attempt++) {
        let fd: number;
        try {
            fd = openSync(path, "wx", 0o600);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            const existing = readWikiResetLock();
            if (attempt === 0 && existing && wikiResetLockStale(existing)) {
                if (breakStaleWikiResetLock(existing.raw)) continue;
            }
            return null;
        }
        try {
            writeSync(fd, raw);
        } catch (error) {
            // Never leave an empty lock behind if the payload write fails.
            try {
                unlinkSync(path);
            } catch (cleanup) {
                if ((cleanup as NodeJS.ErrnoException).code !== "ENOENT")
                    log("wiki-cache reset lock cleanup failed", cleanup);
            }
            throw error;
        } finally {
            closeSync(fd);
        }
        return {
            raw,
            release: () => {
                try {
                    if (readFileSync(path, "utf8") === raw) unlinkSync(path);
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                        log("wiki-cache reset lock release failed", error);
                }
            },
        };
    }
    return null;
}

interface WikiCacheAssets {
    prompt: string;
    schema: PlannerSchema;
    ontology: string;
}

/** The exact planner resources the recall path sends, read from `asset_dir`. */
function readWikiCacheAssets(assetDir: string): WikiCacheAssets {
    const promptResource: unknown = JSON.parse(
        readFileSync(join(assetDir, "wiki-recall-planner.prompt.json"), "utf8"),
    );
    if (
        !promptResource ||
        typeof promptResource !== "object" ||
        !Array.isArray((promptResource as { instructions?: unknown }).instructions) ||
        !(promptResource as { instructions: unknown[] }).instructions.every(
            (part) => typeof part === "string",
        )
    )
        throw new Error("wiki 规划提示词无效");
    const schema: unknown = JSON.parse(
        readFileSync(join(assetDir, "wiki-recall-plan.schema.json"), "utf8"),
    );
    if (!schema || typeof schema !== "object" || Array.isArray(schema))
        throw new Error("wiki 规划 schema 无效");
    const ontologyDir = join(assetDir, "records/ontology/rebuilt");
    const ontology = WIKI_ONTOLOGY_FILES.map((name) =>
        readFileSync(join(ontologyDir, name), "utf8"),
    ).join("\n\n");
    return {
        prompt: (promptResource as { instructions: string[] }).instructions.join("\n\n"),
        schema: schema as PlannerSchema,
        ontology,
    };
}

function wikiChatEndpoint(baseUrl: string): string {
    return `${baseUrl.replace(/\/$/, "")}/v1/chat/completions`;
}

/** Save wire body: exactly the shape the restore path expects to find. */
function wikiCacheSaveBody(request: PlannerRequest, slot: string): Record<string, unknown> {
    return {
        model: request.model,
        messages: [
            { role: "system", content: request.instructions },
            ...request.input.map(({ role, content }) => ({ role, content })),
        ],
        max_tokens: request.max_output_tokens,
        temperature: request.temperature,
        top_p: request.top_p,
        chat_template_kwargs: { enable_thinking: false },
        response_format: {
            type: "json_schema",
            json_schema: {
                name: request.text.format.name,
                schema: request.text.format.schema,
                strict: request.text.format.strict,
            },
        },
        strata_prefix: request.strata_prefix,
        strata_session: { save: slot },
        stream: false,
    };
}

function plannerFailureText(reply: PlannerReply): string {
    const status = reply.httpStatus ? `（HTTP ${reply.httpStatus}）` : "";
    const detail = reply.errorType ?? reply.errorMessage;
    return `${reply.error ?? "wiki 槽保存失败"}${status}${detail ? `：${detail}` : ""}`;
}

/**
 * Read-only wiki cache health. Never restores the slot and never calls the
 * model server: `configured` is a configuration+connection fact only.
 */
export async function getWikiCacheHealth(options: WikiCacheOptions = {}): Promise<WikiCacheHealth> {
    const directory = options.directory ?? homedir();
    let resetting = false;
    let lockError: string | undefined;
    try {
        resetting = wikiResetLockHeld();
    } catch (error) {
        lockError = `重置锁不可读：${messageOf(error)}`;
    }
    try {
        const resolved = resolveWikiCacheTarget(directory);
        if (!resolved.target)
            return {
                status: "unconfigured",
                slot: null,
                assetDir: null,
                resetting,
                error: lockError ?? resolved.error ?? "wiki 缓存未配置",
            };
        return {
            status: "configured",
            slot: resolved.target.slot,
            assetDir: resolved.target.assetDir,
            resetting,
            ...(lockError ? { error: lockError } : {}),
        };
    } catch (error) {
        return {
            status: "unconfigured",
            slot: null,
            assetDir: null,
            resetting,
            error: lockError ?? `wiki 缓存配置不可读：${messageOf(error)}`,
        };
    }
}

/**
 * Cold-build and save the configured wiki slot. Resolves `{ slot }` only after
 * the server confirmed the save (and a usable token sidecar). Throws
 * `WikiCacheResetError` for `UNKNOWN_CACHE` / `BUSY`, a plain Error otherwise.
 */
export async function resetWikiCache(
    options: WikiCacheResetOptions = {},
): Promise<{ slot: string }> {
    const resolved = resolveWikiCacheTarget(options.directory ?? homedir());
    if (!resolved.target)
        throw new WikiCacheResetError("UNKNOWN_CACHE", resolved.error ?? "wiki 缓存未配置");
    const target = resolved.target;
    const lock = acquireWikiResetLock();
    if (!lock) throw new WikiCacheResetError("BUSY", "另一个 wiki 缓存重置正在进行");
    try {
        const assets = readWikiCacheAssets(target.assetDir);
        const request = plannerRequest(
            WIKI_CACHE_SEED_QUESTION,
            assets.ontology,
            assets.prompt,
            assets.schema,
        );
        let sidecarSkipped = false;
        const reply = await callPlannerTransport({
            fetch: options.fetchImpl ?? ((url, init) => fetch(url, init)),
            apiKey: target.apiKey,
            request,
            endpoint: wikiChatEndpoint(target.baseUrl),
            body: wikiCacheSaveBody(request, target.slot),
            rejectRedirect: true,
            decode: (value) => {
                const parsed =
                    value && typeof value === "object" && !Array.isArray(value)
                        ? (value as Record<string, unknown>)
                        : {};
                const choice =
                    Array.isArray(parsed.choices) &&
                    parsed.choices[0] &&
                    typeof parsed.choices[0] === "object"
                        ? (parsed.choices[0] as Record<string, unknown>)
                        : {};
                const message =
                    choice.message && typeof choice.message === "object"
                        ? (choice.message as Record<string, unknown>)
                        : {};
                const session =
                    parsed.session &&
                    typeof parsed.session === "object" &&
                    !Array.isArray(parsed.session)
                        ? (parsed.session as Record<string, unknown>)
                        : {};
                const saved =
                    session.saved &&
                    typeof session.saved === "object" &&
                    !Array.isArray(session.saved)
                        ? (session.saved as Record<string, unknown>)
                        : {};
                const count = (n: unknown): n is number =>
                    typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
                // A saved slot without its token sidecar cannot be restored by
                // the recall path, so that save is not a usable success.
                sidecarSkipped = session.sidecar === "skipped_recovery";
                return {
                    payload: {
                        model: parsed.model,
                        status:
                            choice.finish_reason === "stop"
                                ? "completed"
                                : choice.finish_reason === "length"
                                  ? "incomplete"
                                  : null,
                        output: [
                            {
                                type: "message",
                                role: message.role,
                                content: [{ type: "output_text", text: message.content }],
                            },
                        ],
                        usage: parsed.usage,
                    },
                    sessionConfirmed:
                        count(saved.tokens) &&
                        count(saved.bytes) &&
                        !Object.hasOwn(session, "save_error"),
                };
            },
        });
        if (reply.error !== null) throw new Error(`wiki 槽保存失败：${plannerFailureText(reply)}`);
        if (sidecarSkipped)
            throw new Error("wiki 槽保存跳过了旁档（sidecar skipped_recovery），该槽无法还原");
        return { slot: target.slot };
    } finally {
        lock.release();
    }
}
