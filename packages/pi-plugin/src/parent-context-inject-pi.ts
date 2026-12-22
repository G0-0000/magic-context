/**
 * Pi transform-time read-only parent `goal` injection for subagents.
 *
 * Hard contract:
 *  - ZERO SQLite schema changes: parent `goal` lives in file-backed sidecar
 *    `goal-<sessionId>.json` (`parent-context-store-pi.ts`); subagent frozen
 *    first-turn decisions live in the EXISTING `session_meta.subagent_inject_decisions`
 *    JSON column (tagged `kind: "parent-goal"`) alongside `⟦mc-mem: …⟧`
 *    decisions, sharing atomic CAS first-writer-wins and compaction-safe GC.
 *  - NEVER reads or injects `todos` into subagents. If the parent has no
 *    non-empty `goal`, skip completely (`no-inject: empty`).
 *  - First-turn only + byte-stable replay from persisted decision (prompt-cache
 *    safe across subsequent turns and `subagent_resume`).
 *  - Only runs on subagent sessions (`isSubagentMeta`, `PI_SUBAGENT_CHILD=1`,
 *    or `run-<N>/session.jsonl`). Skips ordinary primary sessions, user `/fork`
 *    sessions, and `forks/` subagents (which already inherit parent history).
 */

import { stat } from "node:fs/promises";
import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import {
	type AppendParentGoalInjectOutcome,
	appendParentGoalInjectDecision,
	getParentGoalInjectDecisions,
	type ParentGoalInjectDecision,
} from "@magic-context/core/features/magic-context/storage-meta-persisted";
import { estimateTokens } from "@magic-context/core/hooks/magic-context/read-session-formatting";
import { sessionLog } from "@magic-context/core/shared/logger";
import type { Database } from "@magic-context/core/shared/sqlite";
import { readPiSessionIdFromFile } from "./clone-inheritance";
import { readSessionGoal } from "./parent-context-store-pi";
import {
	appendPayloadToMessage,
	stripPayloadSuffix,
} from "./subagent-inject-pi";
import { tokenizePiMessages } from "./tokenize-pi-messages";

export type AgentMessage = ContextEvent["messages"][number];
type UserMessage = Extract<AgentMessage, { role: "user" }>;

export const PARENT_CONTEXT_TAG_OPEN = "<ctx-parent-context>";
export const PARENT_CONTEXT_TAG_CLOSE = "</ctx-parent-context>";

const RUN_CHILD_SESSION_FILE_RE = /[\\/]run-\d+[\\/]session\.jsonl$/;
const FORK_CHILD_SESSION_FILE_RE =
	/[\\/]forks[\\/](?:[^/\\]+[\\/])?[^/\\]+\.jsonl$/;
const BARE_SAFE_SESSION_ID_RE = /^[a-zA-Z0-9._-]+$/;

function escapeXmlText(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

function collectTextParts(message: UserMessage): string[] {
	const { content } = message;
	if (typeof content === "string") return content.length > 0 ? [content] : [];
	const parts: string[] = [];
	for (const part of content) {
		if (
			part.type === "text" &&
			typeof part.text === "string" &&
			part.text.length > 0
		) {
			parts.push(part.text);
		}
	}
	return parts;
}

interface ResolvedUserMessage {
	index: number;
	message: UserMessage;
	messageId: string;
}

function resolveUserMessages(
	messages: AgentMessage[],
	entryIds: readonly (string | undefined)[] | null | undefined,
	entryIdByRef?: ReadonlyMap<object, string> | null,
): ResolvedUserMessage[] {
	if (!entryIdByRef && (!entryIds || entryIds.length === 0)) {
		return [];
	}
	const resolved: ResolvedUserMessage[] = [];
	for (let i = 0; i < messages.length; i += 1) {
		const msg = messages[i];
		if (msg?.role !== "user") continue;
		const userMsg = msg as UserMessage;
		if (collectTextParts(userMsg).join("").trim().length === 0) continue;
		if (entryIdByRef) {
			const byRef = entryIdByRef.get(msg as object);
			if (typeof byRef === "string") {
				resolved.push({ index: i, message: userMsg, messageId: byRef });
			}
			continue;
		}
		const messageId = entryIds?.[i];
		if (typeof messageId === "string") {
			resolved.push({ index: i, message: userMsg, messageId });
		}
	}
	return resolved;
}

function estimateMessagesTokens(messages: AgentMessage[]): number {
	const counts = tokenizePiMessages(messages as unknown[]);
	return counts.conversation + counts.toolCall;
}

/**
 * Determine whether the current session is a subagent child eligible for
 * parent `goal` injection (and prevented from overwriting parent `goal`).
 */
export function isPiSubagentSession(args: {
	isSubagentMeta?: boolean;
	sessionFile?: string | null;
	env?: NodeJS.ProcessEnv;
}): boolean {
	if (
		typeof args.sessionFile === "string" &&
		FORK_CHILD_SESSION_FILE_RE.test(args.sessionFile)
	) {
		return false;
	}
	if (args.isSubagentMeta === true) return true;
	const env = args.env ?? process.env;
	if (env.PI_SUBAGENT_CHILD === "1") return true;
	if (
		typeof args.sessionFile === "string" &&
		RUN_CHILD_SESSION_FILE_RE.test(args.sessionFile)
	) {
		return true;
	}
	return false;
}

/** Convenience helper to read `sessionFile` from a Pi extension context. */
export function readContextSessionFile(ctx: {
	sessionManager?: { getSessionFile?: () => string | undefined };
}): string | undefined {
	try {
		const file = ctx.sessionManager?.getSessionFile?.();
		return typeof file === "string" && file.length > 0 ? file : undefined;
	} catch {
		return undefined;
	}
}

async function resolveHeaderParentSessionId(
	raw: unknown,
): Promise<string | null> {
	if (typeof raw !== "string") return null;
	const parent = raw.trim();
	if (parent.length === 0) return null;
	try {
		if ((await stat(parent)).isFile()) {
			return await readPiSessionIdFromFile(parent);
		}
	} catch (error) {
		const code = (error as { code?: unknown } | null)?.code;
		if (code !== "ENOENT" && code !== "ENOTDIR") {
			return null;
		}
	}
	if (!/[\\/]/.test(parent) && BARE_SAFE_SESSION_ID_RE.test(parent)) {
		return parent;
	}
	return null;
}

/**
 * Resolve ordered candidate parent session IDs:
 *   1. Per-session header `parentSession` (file path or bare UUID)
 *   2. Root parent env `PI_SUBAGENT_PARENT_SESSION` (when `PI_SUBAGENT_CHILD=1`)
 * Deduplicated and excluding `currentSessionId`.
 */
export async function resolveParentSessionCandidates(args: {
	currentSessionId: string;
	headerParentSession?: unknown;
	env?: NodeJS.ProcessEnv;
}): Promise<string[]> {
	const candidates: string[] = [];
	const push = (id: string | null | undefined) => {
		if (typeof id !== "string") return;
		const trimmed = id.trim();
		if (trimmed.length === 0 || trimmed === args.currentSessionId) return;
		if (!candidates.includes(trimmed)) candidates.push(trimmed);
	};

	const fromHeader = await resolveHeaderParentSessionId(
		args.headerParentSession,
	);
	push(fromHeader);

	const env = args.env ?? process.env;
	if (env.PI_SUBAGENT_CHILD === "1") {
		push(env.PI_SUBAGENT_PARENT_SESSION);
	}

	return candidates;
}

/** Render the read-only parent goal block. NEVER includes todos. */
export function buildParentContextPayload(args: {
	goal: string;
	readAt: number;
}): string {
	return `\n\n${PARENT_CONTEXT_TAG_OPEN}\nParent session mainline goal (read-only snapshot; first read at ${new Date(args.readAt).toISOString()}):\n${escapeXmlText(args.goal)}\nNote: Background context from the parent session only. Follow your own task instructions and boundaries.\n${PARENT_CONTEXT_TAG_CLOSE}`;
}

export async function runParentContextInjectForPi(args: {
	sessionId: string;
	db: Database;
	messages: AgentMessage[];
	entryIds?: readonly (string | undefined)[] | null;
	entryIdByRef?: ReadonlyMap<object, string> | null;
	/** Per-context projection so replay reads session_meta once. */
	decisions?: readonly ParentGoalInjectDecision[];
	isSubagentMeta?: boolean;
	sessionFile?: string | null;
	headerParentSession?: unknown;
	capacity?: { contextLimit: number | undefined };
	env?: NodeJS.ProcessEnv;
	storageDir?: string;
	now?: number;
}): Promise<AgentMessage[]> {
	const { sessionId, db, messages, entryIdByRef, storageDir } = args;
	const resolved = resolveUserMessages(messages, args.entryIds, entryIdByRef);
	if (resolved.length === 0) return messages;

	// --- Replay FIRST: byte restoration from frozen persisted decision. ---
	const existing = (args.decisions ??
		getParentGoalInjectDecisions(db, sessionId))[0];
	if (existing) {
		if (existing.decision === "inject") {
			const match = resolved.find(
				(item) => item.messageId === existing.messageId,
			);
			if (match) {
				appendPayloadToMessage(match.message, existing.text);
			}
		}
		return messages;
	}

	// --- Subagent gate: primary sessions and /fork sessions are untouched. ---
	if (
		!isPiSubagentSession({
			isSubagentMeta: args.isSubagentMeta,
			sessionFile: args.sessionFile,
			env: args.env,
		})
	) {
		return messages;
	}

	// --- First-turn only gate: never retroactively rewrite earlier turns or
	// re-inject after compaction pruned the original first-turn decision. ---
	const first = resolved[0];
	if (
		resolved.length !== 1 ||
		!first ||
		first.index !== messages.length - 1 ||
		messages.some((message) => message?.role === "assistant")
	) {
		return messages;
	}

	const now = args.now ?? Date.now();
	const candidates = await resolveParentSessionCandidates({
		currentSessionId: sessionId,
		headerParentSession: args.headerParentSession,
		env: args.env,
	});

	let matchedParentId: string | null = null;
	let matchedGoal: string | null = null;
	for (const candidateId of candidates) {
		const goal = readSessionGoal(candidateId, storageDir);
		if (goal) {
			matchedParentId = candidateId;
			matchedGoal = goal;
			break;
		}
	}

	if (!matchedParentId || !matchedGoal) {
		try {
			appendParentGoalInjectDecision(db, sessionId, {
				kind: "parent-goal",
				messageId: first.messageId,
				parentSessionId: candidates[0] ?? null,
				decision: "no-inject",
				reason: candidates.length === 0 ? "no-parent" : "empty",
				readAt: now,
			});
		} catch (error) {
			sessionLog(
				sessionId,
				`parent-context-inject: WARN no-inject persistence failed for ${first.messageId} (${error instanceof Error ? error.message : String(error)}); retrying next pass`,
			);
		}
		return messages;
	}

	const payload = buildParentContextPayload({
		goal: matchedGoal,
		readAt: now,
	});

	// Hard context-window check before appending.
	const contextLimit = args.capacity?.contextLimit;
	if (
		typeof contextLimit === "number" &&
		Number.isFinite(contextLimit) &&
		contextLimit > 0
	) {
		const wireTokens = estimateMessagesTokens(messages);
		const payloadTokens = estimateTokens(payload);
		if (wireTokens + payloadTokens > contextLimit) {
			try {
				appendParentGoalInjectDecision(db, sessionId, {
					kind: "parent-goal",
					messageId: first.messageId,
					parentSessionId: matchedParentId,
					decision: "no-inject",
					reason: "capacity-exceeded",
					readAt: now,
				});
			} catch (error) {
				sessionLog(
					sessionId,
					`parent-context-inject: WARN capacity no-inject persistence failed for ${first.messageId} (${error instanceof Error ? error.message : String(error)})`,
				);
			}
			sessionLog(
				sessionId,
				`parent-context-inject: payload does not fit the model context window (wire ~${wireTokens} + payload ~${payloadTokens} > ${contextLimit}); skipping`,
			);
			return messages;
		}
	}

	const decision: ParentGoalInjectDecision = {
		kind: "parent-goal",
		messageId: first.messageId,
		parentSessionId: matchedParentId,
		decision: "inject",
		text: payload,
		readAt: now,
	};

	const appended = appendPayloadToMessage(first.message, payload);
	if (!appended) {
		sessionLog(
			sessionId,
			`parent-context-inject: WARN append blocked for ${first.messageId}; decision NOT persisted`,
		);
		return messages;
	}

	let outcome: AppendParentGoalInjectOutcome;
	try {
		outcome = appendParentGoalInjectDecision(db, sessionId, decision);
	} catch (error) {
		stripPayloadSuffix(first.message, payload);
		sessionLog(
			sessionId,
			`parent-context-inject: WARN decision persistence failed for ${first.messageId} (${error instanceof Error ? error.message : String(error)}); rolled back wire append`,
		);
		return messages;
	}
	if (!outcome.ok) {
		stripPayloadSuffix(first.message, payload);
		sessionLog(
			sessionId,
			`parent-context-inject: decision CAS failed for ${first.messageId}; rolled back wire append`,
		);
		return messages;
	}

	// First-writer-wins alignment.
	if (
		outcome.decision.decision === "no-inject" ||
		outcome.decision.text !== payload
	) {
		if (stripPayloadSuffix(first.message, payload)) {
			if (outcome.decision.decision === "inject") {
				appendPayloadToMessage(first.message, outcome.decision.text);
			}
		}
	}

	sessionLog(
		sessionId,
		`parent-context-inject: ${outcome.decision.decision} for ${first.messageId} (parent=${matchedParentId}, chars=${matchedGoal.length})`,
	);

	return messages;
}
