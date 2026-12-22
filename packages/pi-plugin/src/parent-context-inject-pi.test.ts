/**
 * Contract tests for file-backed parent `goal` storage and subagent first-turn
 * read-only injection (`<ctx-parent-context>`) persisted inside the existing
 * `session_meta.subagent_inject_decisions` JSON column (zero schema changes).
 *
 * Hard invariant verified throughout: `todos` are NEVER read or injected into
 * subagents.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
	existsSync,
	mkdtempSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateSessionMeta } from "@magic-context/core/features/magic-context/storage";
import {
	appendParentGoalInjectDecision,
	appendSubagentInjectDecision,
	getParentGoalInjectDecisions,
	getSubagentInjectDecisions,
	pruneSubagentInjectDecisions,
	removeSubagentInjectDecisionByMessageId,
} from "@magic-context/core/features/magic-context/storage-meta";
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
	passivePruneGoalsDir,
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

	it("writes, reads, clears, tolerates corrupt JSON, and prunes only goal-*.json", () => {
		expect(readSessionGoal("ses-parent", tempDir)).toBeNull();
		writeSessionGoal("ses-parent", "Fix auth refresh race", tempDir, 100);
		expect(readSessionGoal("ses-parent", tempDir)).toBe(
			"Fix auth refresh race",
		);
		clearSessionGoal("ses-parent", tempDir);
		expect(readSessionGoal("ses-parent", tempDir)).toBeNull();

		const goalsDir = join(tempDir, "session-goals");
		const badPath = join(goalsDir, "goal-ses-bad.json");
		writeFileSync(badPath, "{not-valid-json", "utf8");
		expect(readSessionGoal("ses-bad", tempDir)).toBeNull();

		const oldGoal = join(goalsDir, "goal-ses-old.json");
		const nonGoalFile = join(goalsDir, "subagent-keep.json");
		writeFileSync(
			oldGoal,
			JSON.stringify({ version: 1, goal: "stale", updatedAt: 1 }),
			"utf8",
		);
		writeFileSync(nonGoalFile, "{}", "utf8");
		const oldTime = new Date(Date.now() - 31 * 86_400_000);
		utimesSync(oldGoal, oldTime, oldTime);
		utimesSync(nonGoalFile, oldTime, oldTime);
		passivePruneGoalsDir(goalsDir, Date.now());
		expect(existsSync(oldGoal)).toBe(false);
		expect(existsSync(nonGoalFile)).toBe(true);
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

describe("subagent_inject_decisions namespace coexistence", () => {
	it("keeps ⟦mc-mem⟧ and parent-goal decisions disjoint on the same messageId and GCs both", () => {
		const db = createTestDb();
		try {
			const sid = "ses-coexist";
			const memDecision = {
				messageId: "entry-1",
				decision: "inject" as const,
				text: "\n\n<ctx-subagent-inject>\nmem\n</ctx-subagent-inject>",
				ids: [11],
				readAt: 1000,
			};
			const goalDecision = {
				kind: "parent-goal" as const,
				messageId: "entry-1",
				parentSessionId: "parent-1",
				decision: "inject" as const,
				text: buildParentContextPayload({
					goal: "Keep DB intact",
					readAt: 1000,
				}),
				readAt: 1000,
			};
			const goalCapDecision = {
				kind: "parent-goal" as const,
				messageId: "entry-2",
				parentSessionId: "parent-1",
				decision: "no-inject" as const,
				reason: "capacity-exceeded" as const,
				readAt: 1001,
			};

			expect(appendSubagentInjectDecision(db, sid, memDecision).ok).toBe(true);
			expect(appendParentGoalInjectDecision(db, sid, goalDecision).ok).toBe(
				true,
			);
			// Second parent-goal write is first-writer-wins per session.
			const secondGoal = appendParentGoalInjectDecision(
				db,
				sid,
				goalCapDecision,
			);
			expect(secondGoal.ok).toBe(true);
			if (secondGoal.ok) {
				expect(secondGoal.kind).toBe("already-present");
				expect(secondGoal.decision).toEqual(goalDecision);
			}

			expect(getSubagentInjectDecisions(db, sid)).toEqual([memDecision]);
			expect(getParentGoalInjectDecisions(db, sid)).toEqual([goalDecision]);

			// Removing ⟦mc-mem⟧ by messageId preserves parent-goal on same messageId.
			expect(removeSubagentInjectDecisionByMessageId(db, sid, "entry-1")).toBe(
				true,
			);
			expect(getSubagentInjectDecisions(db, sid)).toEqual([]);
			expect(getParentGoalInjectDecisions(db, sid)).toEqual([goalDecision]);

			// Re-add memDecision, then verify prune removes both when entry-1 disappears.
			expect(appendSubagentInjectDecision(db, sid, memDecision).ok).toBe(true);
			expect(
				pruneSubagentInjectDecisions(db, sid, new Set(["entry-other"])),
			).toBe(2);
			expect(getSubagentInjectDecisions(db, sid)).toEqual([]);
			expect(getParentGoalInjectDecisions(db, sid)).toEqual([]);
		} finally {
			closeQuietly(db);
		}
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
				db,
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
				db,
				messages,
				entryIds: ["entry-1"],
				headerParentSession: "parent-no-goal",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});

			const first = messages[0];
			expect(first ? messageText(first) : "").toBe("Do focused task");
			expect(getParentGoalInjectDecisions(db, "child-no-goal")).toEqual([
				{
					kind: "parent-goal",
					messageId: "entry-1",
					parentSessionId: "parent-no-goal",
					decision: "no-inject",
					reason: "empty",
					readAt: 2000,
				},
			]);

			// Parent later sets a goal: turn 2 must NOT retroactively inject.
			writeSessionGoal("parent-no-goal", "Added too late", tempDir, 3000);
			const turn2 = [
				userMessage("Do focused task", 1),
				{ role: "assistant" as const, content: [], timestamp: 2 },
				userMessage("Follow up", 3),
			];
			await runParentContextInjectForPi({
				sessionId: "child-no-goal",
				db,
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

	it("freezes first-turn bytes across parent edits and never migrates or re-triggers after compaction", async () => {
		const db = createTestDb();
		try {
			writeSessionGoal("parent-freeze", "Original goal v1", tempDir, 1000);

			const turn1 = [userMessage("Run task", 1)];
			await runParentContextInjectForPi({
				sessionId: "child-freeze",
				db,
				messages: turn1,
				entryIds: ["e1"],
				headerParentSession: "parent-freeze",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});
			const turn1Msg = turn1[0];
			const frozenTurn1 = turn1Msg ? messageText(turn1Msg) : "";
			expect(frozenTurn1).toContain("Original goal v1");

			// Parent edits goal later.
			writeSessionGoal("parent-freeze", "Changed goal v2", tempDir, 3000);

			const turn2 = [
				userMessage("Run task", 1),
				{ role: "assistant" as const, content: [], timestamp: 2 },
				userMessage("Second turn", 3),
			];
			await runParentContextInjectForPi({
				sessionId: "child-freeze",
				db,
				messages: turn2 as never,
				entryIds: ["e1", "ea", "e2"],
				headerParentSession: "parent-freeze",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 4000,
			});
			expect(messageText(turn2[0] as UserMsg)).toBe(frozenTurn1);
			expect(messageText(turn2[2] as UserMsg)).toBe("Second turn");

			// If e1 was compacted away and pruned, replay/fresh pass must NOT migrate or re-inject onto e2.
			pruneSubagentInjectDecisions(db, "child-freeze", new Set(["e2"]));
			const compacted = [
				{ role: "assistant" as const, content: [], timestamp: 2 },
				userMessage("Second turn", 3),
			];
			await runParentContextInjectForPi({
				sessionId: "child-freeze",
				db,
				messages: compacted as never,
				entryIds: ["ea", "e2"],
				headerParentSession: "parent-freeze",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 5000,
			});
			expect(messageText(compacted[1] as UserMsg)).toBe("Second turn");
			expect(getParentGoalInjectDecisions(db, "child-freeze")).toEqual([]);
		} finally {
			closeQuietly(db);
		}
	});

	it("uses entryIdByRef and skips synthetic leading user messages absent from the map", async () => {
		const db = createTestDb();
		try {
			writeSessionGoal("parent-ref", "Ref-map goal", tempDir, 1000);
			const syntheticM0 = userMessage("<synthetic-history>", 0);
			const realTask = userMessage("Real child task", 1);
			const refMap = new Map<object, string>([[realTask, "real-e1"]]);

			await runParentContextInjectForPi({
				sessionId: "child-ref",
				db,
				messages: [syntheticM0, realTask],
				entryIds: ["stale-0", "stale-1"],
				entryIdByRef: refMap,
				headerParentSession: "parent-ref",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});
			expect(messageText(syntheticM0)).toBe("<synthetic-history>");
			expect(messageText(realTask)).toContain("Ref-map goal");
			expect(getParentGoalInjectDecisions(db, "child-ref")[0]?.messageId).toBe(
				"real-e1",
			);

			// Replay with entryIdByRef restores onto the matching message object.
			const replayM0 = userMessage("<synthetic-history>", 0);
			const replayTask = userMessage("Real child task", 1);
			const replayMap = new Map<object, string>([[replayTask, "real-e1"]]);
			await runParentContextInjectForPi({
				sessionId: "child-ref",
				db,
				messages: [replayM0, replayTask],
				entryIds: ["stale-0", "stale-1"],
				entryIdByRef: replayMap,
				headerParentSession: "parent-ref",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 3000,
			});
			expect(messageText(replayM0)).toBe("<synthetic-history>");
			expect(messageText(replayTask)).toBe(messageText(realTask));
		} finally {
			closeQuietly(db);
		}
	});

	it("realigns wire bytes to winner on FWW race and rolls back on persistence failure", async () => {
		const db = createTestDb();
		try {
			writeSessionGoal("parent-fww", "Losing goal v2", tempDir, 2000);
			const winnerPayload = buildParentContextPayload({
				goal: "Winning goal v1",
				readAt: 1000,
			});
			appendParentGoalInjectDecision(db, "child-fww", {
				kind: "parent-goal",
				messageId: "e1",
				parentSessionId: "parent-fww",
				decision: "inject",
				text: winnerPayload,
				readAt: 1000,
			});

			// Pass stale empty decisions projection to exercise CAS FWW alignment branch.
			const messages = [userMessage("Task", 1)];
			await runParentContextInjectForPi({
				sessionId: "child-fww",
				db,
				messages,
				entryIds: ["e1"],
				decisions: [],
				headerParentSession: "parent-fww",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});
			const first = messages[0];
			expect(first ? messageText(first) : "").toBe(`Task${winnerPayload}`);

			// Persistence failure rolls back appended suffix cleanly.
			const closedDb = createTestDb();
			closeQuietly(closedDb);
			writeSessionGoal("parent-fail", "Rollback me", tempDir, 1000);
			const rollbackMessages = [userMessage("Original task", 1)];
			await runParentContextInjectForPi({
				sessionId: "child-fail",
				db: closedDb,
				messages: rollbackMessages,
				entryIds: ["e1"],
				decisions: [],
				headerParentSession: "parent-fail",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});
			const rbFirst = rollbackMessages[0];
			expect(rbFirst ? messageText(rbFirst) : "").toBe("Original task");
		} finally {
			closeQuietly(db);
		}
	});

	it("does nothing when entryIds are missing and no entryIdByRef is provided", async () => {
		const db = createTestDb();
		try {
			writeSessionGoal("parent-noid", "Should not inject", tempDir, 1000);
			const messages = [userMessage("No id task", 1)];
			await runParentContextInjectForPi({
				sessionId: "child-noid",
				db,
				messages,
				headerParentSession: "parent-noid",
				env: { PI_SUBAGENT_CHILD: "1" },
				storageDir: tempDir,
				now: 2000,
			});
			const first = messages[0];
			expect(first ? messageText(first) : "").toBe("No id task");
			expect(getParentGoalInjectDecisions(db, "child-noid")).toEqual([]);
		} finally {
			closeQuietly(db);
		}
	});

	it("falls back to root parent env when direct parent has no goal", async () => {
		const db = createTestDb();
		try {
			writeSessionGoal("root-parent", "Root overarching goal", tempDir, 1000);
			const messages = [userMessage("Grandchild task", 1)];
			await runParentContextInjectForPi({
				sessionId: "grandchild-1",
				db,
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
			expect(first ? messageText(first) : "").toContain(
				"Root overarching goal",
			);
		} finally {
			closeQuietly(db);
		}
	});

	it("refuses injection when hard context limit would be exceeded", async () => {
		const db = createTestDb();
		try {
			writeSessionGoal("parent-cap", "A".repeat(400), tempDir, 1000);
			const messages = [userMessage("Short task", 1)];
			await runParentContextInjectForPi({
				sessionId: "child-cap",
				db,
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
			const decision = getParentGoalInjectDecisions(db, "child-cap")[0];
			expect(decision?.decision).toBe("no-inject");
			if (decision?.decision === "no-inject") {
				expect(decision.reason).toBe("capacity-exceeded");
			}
		} finally {
			closeQuietly(db);
		}
	});

	it("leaves non-subagent primary sessions untouched", async () => {
		const db = createTestDb();
		try {
			writeSessionGoal("parent-prim", "Should not leak", tempDir, 1000);
			const messages = [userMessage("Primary prompt", 1)];
			await runParentContextInjectForPi({
				sessionId: "primary-1",
				db,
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
			expect(getParentGoalInjectDecisions(db, "primary-1")).toEqual([]);
		} finally {
			closeQuietly(db);
		}
	});

	it("strips <ctx-parent-context> when scanning for ⟦mc-mem⟧ markers", () => {
		const payload = buildParentContextPayload({
			goal: "Mention ⟦mc-mem: 42⟧ literally in parent goal",
			readAt: 1000,
		});
		expect(scanTextPartForIds(`task${payload}`).ids).toEqual([]);
	});
});
