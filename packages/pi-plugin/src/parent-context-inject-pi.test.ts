/**
 * Contract tests for file-backed parent `goal` storage and subagent first-turn
 * read-only injection (`<ctx-parent-context>`).
 *
 * Hard invariant verified throughout: `todos` are NEVER read or injected into
 * subagents, and zero SQLite schema changes are required.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateSessionMeta } from "@magic-context/core/features/magic-context/storage";
import { closeQuietly } from "@magic-context/core/shared/sqlite-helpers";
import {
	buildParentContextPayload,
	isPiSubagentSession,
	PARENT_CONTEXT_TAG_CLOSE,
	PARENT_CONTEXT_TAG_OPEN,
	resolveParentSessionCandidates,
	runParentContextInjectForPi,
} from "./parent-context-inject-pi";
import {
	clearSessionGoal,
	MAX_SESSION_GOAL_CHARS,
	normalizeSessionGoal,
	readParentContextDecision,
	readSessionGoal,
	writeSessionGoal,
} from "./parent-context-store-pi";
import { scanTextPartForIds } from "./subagent-inject-pi";
import { createTestDb } from "./test-utils.test";

type UserMsg = {
	role: "user";
	content: string | Array<{ type: "text"; text: string }>;
	timestamp: number;
};

function userMessage(text: string, timestamp = 1): UserMsg {
	return { role: "user", content: text, timestamp };
}

function messageText(msg: UserMsg): string {
	if (typeof msg.content === "string") return msg.content;
	return msg.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("\n");
}

let tempDir = "";

beforeEach(() => {
	tempDir = mkdtempSync(join(tmpdir(), "mc-parent-ctx-test-"));
});

afterEach(() => {
	if (tempDir) {
		rmSync(tempDir, { recursive: true, force: true });
		tempDir = "";
	}
});

describe("parent-context-store-pi", () => {
	it("normalizes goal with three-state semantics and length cap", () => {
		expect(normalizeSessionGoal(undefined)).toBeUndefined();
		expect(normalizeSessionGoal(123)).toBeUndefined();
		expect(normalizeSessionGoal("")).toBeNull();
		expect(normalizeSessionGoal("   \n\t  ")).toBeNull();
		expect(normalizeSessionGoal("  keep  \r\nlines  ")).toBe("keep  \nlines");
		const over = "a".repeat(MAX_SESSION_GOAL_CHARS + 250);
		expect(normalizeSessionGoal(over)?.length).toBe(MAX_SESSION_GOAL_CHARS);
	});

	it("writes, reads, clears, and tolerates corrupt JSON files", () => {
		expect(readSessionGoal("ses-parent", tempDir)).toBeNull();
		writeSessionGoal("ses-parent", "Fix auth refresh race", tempDir, 100);
		expect(readSessionGoal("ses-parent", tempDir)).toBe(
			"Fix auth refresh race",
		);
		clearSessionGoal("ses-parent", tempDir);
		expect(readSessionGoal("ses-parent", tempDir)).toBeNull();

		const badPath = join(tempDir, "session-goals", "goal-ses-bad.json");
		writeFileSync(badPath, "{not-valid-json", "utf8");
		expect(readSessionGoal("ses-bad", tempDir)).toBeNull();
	});
});

describe("isPiSubagentSession", () => {
	it("detects subagents and protects primary, /fork, and forks/ sessions", () => {
		expect(
			isPiSubagentSession({
				isSubagentMeta: false,
				sessionFile: "/home/u/.pi/agent/sessions/proj/main.jsonl",
				env: {},
			}),
		).toBe(false);

		expect(
			isPiSubagentSession({
				isSubagentMeta: false,
				sessionFile:
					"/home/u/.pi/agent/sessions/proj/parent/forks/child-fork.jsonl",
				env: { PI_SUBAGENT_CHILD: "1" },
			}),
		).toBe(false);

		expect(isPiSubagentSession({ isSubagentMeta: true, env: {} })).toBe(true);
		expect(
			isPiSubagentSession({
				isSubagentMeta: false,
				env: { PI_SUBAGENT_CHILD: "1" },
			}),
		).toBe(true);
		expect(
			isPiSubagentSession({
				isSubagentMeta: false,
				sessionFile:
					"/home/u/.pi/agent/sessions/proj/parent/abc/run-0/session.jsonl",
				env: {},
			}),
		).toBe(true);
	});
});

describe("resolveParentSessionCandidates", () => {
	it("resolves header file, bare UUID, and child env fallback without self-ref", async () => {
		const parentFile = join(tempDir, "parent.jsonl");
		writeFileSync(
			parentFile,
			`${JSON.stringify({ type: "session", version: 3, id: "parent-from-file" })}\n`,
			"utf8",
		);
		expect(
			await resolveParentSessionCandidates({
				currentSessionId: "child-1",
				headerParentSession: parentFile,
				env: {
					PI_SUBAGENT_CHILD: "1",
					PI_SUBAGENT_PARENT_SESSION: "root-from-env",
				},
			}),
		).toEqual(["parent-from-file", "root-from-env"]);

		expect(
			await resolveParentSessionCandidates({
				currentSessionId: "child-1",
				headerParentSession: "bare-parent-uuid",
				env: {},
			}),
		).toEqual(["bare-parent-uuid"]);

		expect(
			await resolveParentSessionCandidates({
				currentSessionId: "same-id",
				headerParentSession: "same-id",
				env: {
					PI_SUBAGENT_CHILD: "1",
					PI_SUBAGENT_PARENT_SESSION: "same-id",
				},
			}),
		).toEqual([]);
	});
});

describe("runParentContextInjectForPi", () => {
	it("injects ONLY parent goal and NEVER leaks parent todos", async () => {
		const db = createTestDb();
		try {
			updateSessionMeta(db, "parent-1", {
				lastTodoState: JSON.stringify([
					{
						content: "SECRET_TODO_MUST_NOT_LEAK",
						status: "in_progress",
						priority: "high",
					},
				]),
			});
			writeSessionGoal(
				"parent-1",
				"Deliver zero-schema goal sharing <safe> & clean",
				tempDir,
				1000,
			);

			const messages = [userMessage("Inspect module A", 1)];
			await runParentContextInjectForPi({
				sessionId: "child-1",
				messages,
				entryIds: ["entry-1"],
				headerParentSession: "parent-1",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});

			const first = messages[0];
			expect(first).toBeDefined();
			const text = first ? messageText(first) : "";
			expect(text).toContain(PARENT_CONTEXT_TAG_OPEN);
			expect(text).toContain(PARENT_CONTEXT_TAG_CLOSE);
			expect(text).toContain(
				"Deliver zero-schema goal sharing &lt;safe&gt; &amp; clean",
			);
			expect(text).not.toContain("SECRET_TODO_MUST_NOT_LEAK");
			expect(text).not.toContain("in_progress");
		} finally {
			closeQuietly(db);
		}
	});

	it("skips completely when parent has active todos ONLY and no goal", async () => {
		const db = createTestDb();
		try {
			updateSessionMeta(db, "parent-no-goal", {
				lastTodoState: JSON.stringify([
					{
						content: "Active parent todo",
						status: "in_progress",
						priority: "high",
					},
				]),
			});

			const messages = [userMessage("Do focused task", 1)];
			await runParentContextInjectForPi({
				sessionId: "child-no-goal",
				messages,
				entryIds: ["entry-1"],
				headerParentSession: "parent-no-goal",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});

			const first = messages[0];
			expect(first ? messageText(first) : "").toBe("Do focused task");
			const decision = readParentContextDecision("child-no-goal", tempDir);
			expect(decision).toEqual({
				version: 1,
				messageId: "entry-1",
				parentSessionId: "parent-no-goal",
				decision: "no-inject",
				reason: "empty",
				readAt: 2000,
			});

			// Parent later sets a goal: turn 2 must NOT retroactively inject.
			writeSessionGoal("parent-no-goal", "Added too late", tempDir, 3000);
			const turn2 = [
				userMessage("Do focused task", 1),
				{ role: "assistant" as const, content: [], timestamp: 2 },
				userMessage("Follow up", 3),
			];
			await runParentContextInjectForPi({
				sessionId: "child-no-goal",
				messages: turn2 as never,
				entryIds: ["entry-1", "entry-a", "entry-2"],
				headerParentSession: "parent-no-goal",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 4000,
			});
			expect(messageText(turn2[0] as UserMsg)).toBe("Do focused task");
			expect(messageText(turn2[2] as UserMsg)).toBe("Follow up");
		} finally {
			closeQuietly(db);
		}
	});

	it("freezes first-turn bytes across parent edits and does not migrate after compaction", async () => {
		writeSessionGoal("parent-freeze", "Original goal v1", tempDir, 1000);

		const turn1 = [userMessage("Run task", 1)];
		await runParentContextInjectForPi({
			sessionId: "child-freeze",
			messages: turn1,
			entryIds: ["e1"],
			headerParentSession: "parent-freeze",
			env: { PI_SUBAGENT_CHILD: "1" },
			storageDir: tempDir,
			now: 2000,
		});
		const first = turn1[0];
		const frozenTurn1 = first ? messageText(first) : "";
		expect(frozenTurn1).toContain("Original goal v1");

		// Parent edits and clears goal later.
		writeSessionGoal("parent-freeze", "Changed goal v2", tempDir, 3000);

		const turn2 = [
			userMessage("Run task", 1),
			{ role: "assistant" as const, content: [], timestamp: 2 },
			userMessage("Second turn", 3),
		];
		await runParentContextInjectForPi({
			sessionId: "child-freeze",
			messages: turn2 as never,
			entryIds: ["e1", "ea", "e2"],
			headerParentSession: "parent-freeze",
			env: { PI_SUBAGENT_CHILD: "1" },
			storageDir: tempDir,
			now: 4000,
		});
		expect(messageText(turn2[0] as UserMsg)).toBe(frozenTurn1);
		expect(messageText(turn2[2] as UserMsg)).toBe("Second turn");

		// If e1 was compacted away, replay must NOT migrate onto e2.
		const compacted = [userMessage("Second turn", 3)];
		await runParentContextInjectForPi({
			sessionId: "child-freeze",
			messages: compacted,
			entryIds: ["e2"],
			headerParentSession: "parent-freeze",
			env: { PI_SUBAGENT_CHILD: "1" },
			storageDir: tempDir,
			now: 5000,
		});
		const compactedFirst = compacted[0];
		expect(compactedFirst ? messageText(compactedFirst) : "").toBe(
			"Second turn",
		);
	});

	it("falls back to root parent env when direct parent has no goal", async () => {
		writeSessionGoal("root-parent", "Root overarching goal", tempDir, 1000);
		const messages = [userMessage("Grandchild task", 1)];
		await runParentContextInjectForPi({
			sessionId: "grandchild-1",
			messages,
			entryIds: ["e1"],
			headerParentSession: "mid-parent-without-goal",
			env: {
				PI_SUBAGENT_CHILD: "1",
				PI_SUBAGENT_PARENT_SESSION: "root-parent",
			},
			storageDir: tempDir,
			now: 2000,
		});
		const first = messages[0];
		expect(first ? messageText(first) : "").toContain("Root overarching goal");
	});

	it("refuses injection when hard context limit would be exceeded", async () => {
		writeSessionGoal("parent-cap", "A".repeat(400), tempDir, 1000);
		const messages = [userMessage("Short task", 1)];
		await runParentContextInjectForPi({
			sessionId: "child-cap",
			messages,
			entryIds: ["e1"],
			headerParentSession: "parent-cap",
			env: { PI_SUBAGENT_CHILD: "1" },
			storageDir: tempDir,
			capacity: { contextLimit: 10 },
			now: 2000,
		});
		const first = messages[0];
		expect(first ? messageText(first) : "").toBe("Short task");
		expect(readParentContextDecision("child-cap", tempDir)?.decision).toBe(
			"no-inject",
		);
		expect(
			(
				readParentContextDecision("child-cap", tempDir) as {
					reason?: string;
				}
			).reason,
		).toBe("capacity-exceeded");
	});

	it("leaves non-subagent primary sessions untouched", async () => {
		writeSessionGoal("parent-prim", "Should not leak", tempDir, 1000);
		const messages = [userMessage("Primary prompt", 1)];
		await runParentContextInjectForPi({
			sessionId: "primary-1",
			messages,
			entryIds: ["e1"],
			headerParentSession: "parent-prim",
			sessionFile: "/home/u/.pi/agent/sessions/proj/main.jsonl",
			env: {},
			storageDir: tempDir,
			now: 2000,
		});
		const first = messages[0];
		expect(first ? messageText(first) : "").toBe("Primary prompt");
		expect(readParentContextDecision("primary-1", tempDir)).toBeNull();
	});

	it("strips <ctx-parent-context> when scanning for ⟦mc-mem⟧ markers", () => {
		const payload = buildParentContextPayload({
			goal: "Mention ⟦mc-mem: 42⟧ literally in parent goal",
			readAt: 1000,
		});
		expect(scanTextPartForIds(`task${payload}`).ids).toEqual([]);
	});
});
