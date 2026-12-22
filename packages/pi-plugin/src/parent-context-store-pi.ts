/**
 * File-backed sidecar store for Pi parent session mainline `goal`.
 *
 * Intentionally avoids any SQLite schema changes: parent `goal` lives under
 * `${getMagicContextStorageDir()}/session-goals/goal-<sessionId>.json`.
 * Subagent first-turn frozen replay decisions do NOT live here — they are
 * stored in the existing `session_meta.subagent_inject_decisions` JSON column
 * alongside `⟦mc-mem: …⟧` decisions for atomic CAS and safe compaction GC.
 * `todos` are NEVER read or injected into subagents here.
 */

import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { getMagicContextStorageDir } from "@magic-context/core/shared/data-path";
import { log } from "@magic-context/core/shared/logger";

export const MAX_SESSION_GOAL_CHARS = 1000;
export const SESSION_GOALS_DIRNAME = "session-goals";
const PRUNE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PRUNE_MAX_FILES = 500;

interface StoredSessionGoal {
	version: 1;
	goal: string;
	updatedAt: number;
}

function resolveGoalsDir(storageDir?: string): string {
	return join(storageDir ?? getMagicContextStorageDir(), SESSION_GOALS_DIRNAME);
}

export function sanitizeSessionFileKey(sessionId: string): string {
	if (typeof sessionId !== "string" || sessionId.length === 0) return "";
	const sanitized = sessionId.replace(/[^a-zA-Z0-9._-]/g, "-");
	if (sanitized.length === 0 || /^\.*$/.test(sanitized)) return "";
	if (sanitized === sessionId) return sanitized;
	const suffix = createHash("sha256")
		.update(sessionId)
		.digest("hex")
		.slice(0, 8);
	return `${sanitized}-${suffix}`;
}

function goalFilePath(sessionId: string, storageDir?: string): string | null {
	const key = sanitizeSessionFileKey(sessionId);
	if (!key) return null;
	return join(resolveGoalsDir(storageDir), `goal-${key}.json`);
}

/**
 * Three-state normalization for `todowrite`'s optional `goal` argument:
 * - `undefined`: caller omitted `goal` or passed a non-string (preserve existing)
 * - `null`: caller passed empty/whitespace-only string (explicitly clear)
 * - `string`: normalized, trimmed, capped non-empty goal
 */
export function normalizeSessionGoal(raw: unknown): string | null | undefined {
	if (raw === undefined || typeof raw !== "string") return undefined;
	const normalized = raw.replace(/\r\n/g, "\n").trim();
	if (normalized.length === 0) return null;
	if (normalized.length <= MAX_SESSION_GOAL_CHARS) return normalized;
	return normalized.slice(0, MAX_SESSION_GOAL_CHARS);
}

function atomicWriteJson(filePath: string, payload: unknown): void {
	const dir = dirname(filePath);
	mkdirSync(dir, { recursive: true });
	const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
	try {
		writeFileSync(tmpPath, JSON.stringify(payload), "utf8");
		renameSync(tmpPath, filePath);
	} catch (error) {
		try {
			rmSync(tmpPath, { force: true });
		} catch {
			// Best-effort temp cleanup.
		}
		throw error;
	}
}

/** Passive cleanup of parent `goal-*.json` files ONLY (never touches replay decisions). */
export function passivePruneGoalsDir(dir: string, now = Date.now()): void {
	try {
		const entries = readdirSync(dir);
		const jsonFiles = entries.filter(
			(name) => name.startsWith("goal-") && name.endsWith(".json"),
		);
		const shouldScan = jsonFiles.length > PRUNE_MAX_FILES;
		const stats: Array<{ path: string; mtimeMs: number }> = [];
		for (const name of jsonFiles) {
			const fullPath = join(dir, name);
			try {
				const st = statSync(fullPath);
				if (now - st.mtimeMs > PRUNE_MAX_AGE_MS) {
					rmSync(fullPath, { force: true });
				} else if (shouldScan) {
					stats.push({ path: fullPath, mtimeMs: st.mtimeMs });
				}
			} catch {
				// Ignore vanished/unreadable entries.
			}
		}
		if (shouldScan && stats.length > PRUNE_MAX_FILES) {
			stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
			const excess = stats.length - PRUNE_MAX_FILES;
			for (let i = 0; i < excess; i += 1) {
				const target = stats[i];
				if (!target) continue;
				try {
					rmSync(target.path, { force: true });
				} catch {
					// Best-effort prune.
				}
			}
		}
	} catch {
		// Passive pruning must never block writes.
	}
}

function isValidStoredSessionGoal(value: unknown): value is StoredSessionGoal {
	if (value === null || typeof value !== "object") return false;
	const row = value as Record<string, unknown>;
	return (
		row.version === 1 &&
		typeof row.goal === "string" &&
		row.goal.trim().length > 0 &&
		typeof row.updatedAt === "number" &&
		Number.isFinite(row.updatedAt)
	);
}

export function readSessionGoal(
	sessionId: string,
	storageDir?: string,
): string | null {
	const filePath = goalFilePath(sessionId, storageDir);
	if (!filePath) return null;
	try {
		if (!existsSync(filePath)) return null;
		const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
		if (!isValidStoredSessionGoal(parsed)) return null;
		return normalizeSessionGoal(parsed.goal) ?? null;
	} catch (error) {
		const code = (error as { code?: unknown } | null)?.code;
		if (code !== "ENOENT") {
			log(
				`[parent-context] failed to read goal for session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		return null;
	}
}

export function writeSessionGoal(
	sessionId: string,
	goal: string,
	storageDir?: string,
	now = Date.now(),
): void {
	const normalized = normalizeSessionGoal(goal);
	if (typeof normalized !== "string") return;
	const filePath = goalFilePath(sessionId, storageDir);
	if (!filePath) return;
	const payload: StoredSessionGoal = {
		version: 1,
		goal: normalized,
		updatedAt: now,
	};
	atomicWriteJson(filePath, payload);
	passivePruneGoalsDir(resolveGoalsDir(storageDir), now);
}

export function clearSessionGoal(sessionId: string, storageDir?: string): void {
	const filePath = goalFilePath(sessionId, storageDir);
	if (!filePath) return;
	try {
		rmSync(filePath, { force: true });
	} catch (error) {
		log(
			`[parent-context] failed to clear goal for session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}
