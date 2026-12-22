/**
 * File-backed sidecar store for Pi session mainline `goal` and subagent
 * first-turn frozen snapshots.
 *
 * Intentionally avoids any SQLite schema changes: parent `goal` and subagent
 * decisions live under `${getMagicContextStorageDir()}/session-goals/`.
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
import { join } from "node:path";
import { getMagicContextStorageDir } from "@magic-context/core/shared/data-path";
import { log, sessionLog } from "@magic-context/core/shared/logger";

export const MAX_SESSION_GOAL_CHARS = 1000;
export const SESSION_GOALS_DIRNAME = "session-goals";
const PRUNE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PRUNE_MAX_FILES = 500;

interface StoredSessionGoal {
	version: 1;
	goal: string;
	updatedAt: number;
}

export type ParentContextNoInjectReason =
	"empty" | "capacity-exceeded" | "no-parent";

const NO_INJECT_REASONS = new Set<string>([
	"empty",
	"capacity-exceeded",
	"no-parent",
]);

export type ParentContextDecision =
	| {
			version: 1;
			messageId: string;
			parentSessionId: string;
			decision: "inject";
			text: string;
			readAt: number;
	  }
	| {
			version: 1;
			messageId: string;
			parentSessionId: string | null;
			decision: "no-inject";
			reason: ParentContextNoInjectReason;
			readAt: number;
	  };

export type CommitParentContextDecisionOutcome =
	| {
			ok: true;
			kind: "written" | "already-present";
			decision: ParentContextDecision;
	  }
	| { ok: false };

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

function subagentDecisionFilePath(
	sessionId: string,
	storageDir?: string,
): string | null {
	const key = sanitizeSessionFileKey(sessionId);
	if (!key) return null;
	return join(resolveGoalsDir(storageDir), `subagent-${key}.json`);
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
	const dir = join(filePath, "..");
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

function passivePruneGoalsDir(dir: string, now: number): void {
	try {
		const entries = readdirSync(dir);
		const jsonFiles = entries.filter(
			(name) =>
				name.endsWith(".json") &&
				(name.startsWith("goal-") || name.startsWith("subagent-")),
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

function isValidParentContextDecision(
	value: unknown,
): value is ParentContextDecision {
	if (value === null || typeof value !== "object") return false;
	const row = value as Record<string, unknown>;
	if (
		row.version !== 1 ||
		typeof row.messageId !== "string" ||
		row.messageId.length === 0 ||
		typeof row.readAt !== "number" ||
		!Number.isFinite(row.readAt)
	) {
		return false;
	}
	if (row.decision === "inject") {
		return (
			typeof row.parentSessionId === "string" &&
			row.parentSessionId.length > 0 &&
			typeof row.text === "string" &&
			row.text.length > 0
		);
	}
	if (row.decision === "no-inject") {
		return (
			(typeof row.parentSessionId === "string" ||
				row.parentSessionId === null) &&
			typeof row.reason === "string" &&
			NO_INJECT_REASONS.has(row.reason)
		);
	}
	return false;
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

export function readParentContextDecision(
	sessionId: string,
	storageDir?: string,
): ParentContextDecision | null {
	const filePath = subagentDecisionFilePath(sessionId, storageDir);
	if (!filePath) return null;
	try {
		if (!existsSync(filePath)) return null;
		const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
		if (!isValidParentContextDecision(parsed)) return null;
		return parsed;
	} catch (error) {
		const code = (error as { code?: unknown } | null)?.code;
		if (code !== "ENOENT") {
			sessionLog(
				sessionId,
				`parent-context-inject: failed to read persisted decision: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		return null;
	}
}

/**
 * First-writer-wins atomic persistence for a subagent's frozen decision.
 * Returns the winning decision (existing valid decision if already present).
 */
export function commitParentContextDecision(
	sessionId: string,
	decision: ParentContextDecision,
	storageDir?: string,
): CommitParentContextDecisionOutcome {
	const filePath = subagentDecisionFilePath(sessionId, storageDir);
	if (!filePath) return { ok: false };
	const existing = readParentContextDecision(sessionId, storageDir);
	if (existing) {
		return { ok: true, kind: "already-present", decision: existing };
	}
	try {
		const dir = resolveGoalsDir(storageDir);
		mkdirSync(dir, { recursive: true });
		// Use exclusive create when possible via link/rename fallback: check once
		// more before atomic rename to stay faithful to first-writer-wins.
		const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
		writeFileSync(tmpPath, JSON.stringify(decision), {
			encoding: "utf8",
			flag: "wx",
		});
		const raceCheck = readParentContextDecision(sessionId, storageDir);
		if (raceCheck) {
			try {
				rmSync(tmpPath, { force: true });
			} catch {
				// Best-effort temp cleanup.
			}
			return { ok: true, kind: "already-present", decision: raceCheck };
		}
		renameSync(tmpPath, filePath);
		passivePruneGoalsDir(dir, decision.readAt);
		return { ok: true, kind: "written", decision };
	} catch (error) {
		const raced = readParentContextDecision(sessionId, storageDir);
		if (raced) {
			return { ok: true, kind: "already-present", decision: raced };
		}
		sessionLog(
			sessionId,
			`parent-context-inject: failed to persist decision: ${error instanceof Error ? error.message : String(error)}`,
		);
		return { ok: false };
	}
}

export function writeParentContextDecision(
	sessionId: string,
	decision: ParentContextDecision,
	storageDir?: string,
): boolean {
	const outcome = commitParentContextDecision(sessionId, decision, storageDir);
	return outcome.ok && outcome.kind === "written";
}
