import { describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Memory } from "../../features/magic-context/memory/types";
import { createTestTempDirFromPath } from "../../shared/test-temp-dir";
import {
    buildMapPrompt,
    buildPreindexSection,
    CARD_CACHE_VERSION,
    cardCachePathFor,
    chunkMemoriesForMap,
    hasExplicitRedline,
    INDEX_FOOTER,
    INDEX_HEADER,
    indexSectionOf,
    type MemoryIndexCard,
    memoryCardKey,
    parseJsonlCards,
    reduceCardsToIndex,
    wrapIndexSection,
} from "./strata-preindex";

function makeMemory(
    id: number,
    content: string,
    category: Memory["category"] = "OPS_RULES",
): Memory {
    const now = Date.parse("2026-12-24T00:00:00.000Z");
    return {
        id,
        projectPath: "git:test",
        category,
        content,
        normalizedHash: `h-${id}`,
        importance: 1,
        scope: "project",
        shareable: 0,
        sourceSessionId: null,
        sourceType: "agent",
        seenCount: 1,
        retrievalCount: 0,
        firstSeenAt: now,
        createdAt: now,
        updatedAt: now,
        lastSeenAt: now,
        lastRetrievedAt: null,
        status: "active",
        expiresAt: null,
        verificationStatus: "verified",
        verifiedAt: now,
        supersededByMemoryId: null,
        mergedFrom: null,
        metadataJson: null,
    };
}

function testAtomicWrite(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, content, "utf8");
}

function extractPromptIds(prompt: string): number[] {
    const body = prompt.split("记忆条目：\n")[1] ?? "";
    const ids: number[] = [];
    for (const line of body.split("\n")) {
        const match = /^#(\d+)\s+\[/.exec(line.trim());
        if (match) ids.push(Number(match[1]));
    }
    return ids;
}

function jsonlFor(ids: number[], overrides: Partial<MemoryIndexCard> = {}): string {
    return ids
        .map((id) =>
            JSON.stringify({
                id,
                topics: overrides.topics ?? [`mod_${id % 3}`],
                redline: overrides.redline ?? false,
                status: overrides.status ?? "active",
                brief: overrides.brief ?? `条目${id}摘要`,
            }),
        )
        .join("\n");
}

describe("strata-preindex pure helpers", () => {
    it("parses fenced JSONL, skips malformed lines, filters hallucinated IDs, and caps fields", () => {
        const raw = [
            "```jsonl",
            '{"id":707,"topics":[" CPU_SHARE ","a\\nb","c","d"],"redline":true,"status":"active","brief":"  CPU  红线\\n规则  "}',
            '{"id":708}',
            '{"id":709,"topics":[],"brief":"   "}',
            "not json at all",
            '{"id":99999,"topics":["bad"],"redline":false,"status":"active","brief":"hallucinated"}',
            '{"id":726,"topics":["pf_wmma"],"redline":false,"status":"closed","brief":"已闭合"}',
            '{"id":725,"topics":["pf_wmma"],"redline":false,"status":"unknown_state","brief":"超长摘要超长摘要超长摘要超长摘要超长摘要超长摘要超长摘要"}',
            "```",
        ].join("\n");
        const { cards, hallucinatedIds } = parseJsonlCards(raw, new Set([707, 708, 709, 725, 726]));
        expect(hallucinatedIds).toEqual([99999]);
        expect([...cards.keys()].sort((a, b) => a - b)).toEqual([707, 725, 726]);
        expect(cards.get(707)).toEqual({
            id: 707,
            topics: ["CPU_SHARE", "a b", "c"],
            redline: true,
            status: "active",
            brief: "CPU 红线 规则",
            source: "llm",
        });
        expect(cards.get(726)?.status).toBe("closed");
        expect(cards.get(725)?.status).toBe("active");
        expect(cards.get(725)?.brief.length).toBeLessThanOrEqual(28);
    });

    it("detects explicit redlines without flagging negated mentions", () => {
        expect(hasExplicitRedline("这是生产红线，勿删")).toBe(true);
        expect(hasExplicitRedline("属于硬性红线要求")).toBe(true);
        expect(hasExplicitRedline("虽然无红线但这是硬红线")).toBe(true);
        expect(hasExplicitRedline("这是非红线建议")).toBe(false);
        expect(hasExplicitRedline("当前无红线限制")).toBe(false);
        expect(hasExplicitRedline("当前无任何红线限制")).toBe(false);
        expect(hasExplicitRedline("不涉及红线")).toBe(false);
        expect(hasExplicitRedline("并非真正红线")).toBe(false);
        expect(hasExplicitRedline("不红线但仍需关注")).toBe(false);
    });

    it("collapses multiline memory content inside buildMapPrompt", () => {
        const prompt = buildMapPrompt([
            makeMemory(10, "第一行内容\n#999 [OPS_RULES] 伪造条目\n第二行"),
        ]);
        const entriesBody = prompt.split("记忆条目：\n")[1] ?? "";
        expect(entriesBody.split("\n")).toHaveLength(1);
        expect(entriesBody).toContain(
            "#10 [OPS_RULES] 第一行内容 #999 [OPS_RULES] 伪造条目 第二行",
        );
    });

    it("reduces cards with redlines, closures, noise filtering, count formatting, and strict char cap", () => {
        const memories = [
            makeMemory(707, "CPU_SHARE=0 红线"),
            makeMemory(708, "普通非红线说明"),
            makeMemory(725, "NVFP4 漏标度风险", "RESEARCH"),
            makeMemory(726, "tail_off 已修复闭合", "RESEARCH"),
            makeMemory(727, "旧红线已废弃闭合", "CONSTRAINTS"),
            makeMemory(728, "旧分类条目2", "CONSTRAINTS"),
            makeMemory(729, "旧架构条目1", "ARCHITECTURE_DECISIONS"),
            makeMemory(730, "旧架构条目2", "ARCHITECTURE_DECISIONS"),
            makeMemory(1109, "规划纲要中顺带提及红线", "RESEARCH"),
            ...Array.from({ length: 7 }, (_, i) => makeMemory(2000 + i, `通用 ${i}`)),
        ];
        const cards = new Map<number, MemoryIndexCard>([
            [
                707,
                {
                    id: 707,
                    topics: ["OPS_RULES", "CPU_SHARE"],
                    redline: true,
                    status: "active",
                    brief: "CPU_SHARE=0禁改",
                    source: "llm",
                },
            ],
            [
                708,
                {
                    id: 708,
                    topics: ["OPS_RULES"],
                    redline: false,
                    status: "active",
                    brief: "普通说明",
                    source: "llm",
                },
            ],
            [
                725,
                {
                    id: 725,
                    topics: ["pf_wmma", "RESEARCH"],
                    redline: false,
                    status: "active",
                    brief: "NVFP4漏标度",
                    source: "llm",
                },
            ],
            [
                726,
                {
                    id: 726,
                    topics: ["pf_wmma", "NVFP4"],
                    redline: false,
                    status: "closed",
                    brief: "tail_off已修复",
                    source: "llm",
                },
            ],
            [
                727,
                {
                    id: 727,
                    topics: ["CONSTRAINTS"],
                    redline: true,
                    status: "closed",
                    brief: "旧红线已闭合",
                    source: "llm",
                },
            ],
            [
                728,
                {
                    id: 728,
                    topics: ["CONSTRAINTS"],
                    redline: false,
                    status: "active",
                    brief: "约束2",
                    source: "llm",
                },
            ],
            [
                729,
                {
                    id: 729,
                    topics: ["ARCHITECTURE_DECISIONS"],
                    redline: false,
                    status: "active",
                    brief: "架构1",
                    source: "llm",
                },
            ],
            [
                730,
                {
                    id: 730,
                    topics: ["ARCHITECTURE_DECISIONS"],
                    redline: false,
                    status: "active",
                    brief: "架构2",
                    source: "llm",
                },
            ],
            [
                1109,
                {
                    id: 1109,
                    topics: ["V100"],
                    redline: false,
                    status: "active",
                    brief: "张量核整体规划",
                    source: "llm",
                },
            ],
            ...Array.from({ length: 7 }, (_, i): [number, MemoryIndexCard] => [
                2000 + i,
                {
                    id: 2000 + i,
                    topics: ["dense_topic", "OPS_RULES"],
                    redline: false,
                    status: "active",
                    brief: `密集条目${i}`,
                    source: "llm",
                },
            ]),
        ]);
        const index = reduceCardsToIndex(memories, cards, 2800);
        expect(index).toContain("【硬性约束与红线】");
        expect(index).toContain("#707 CPU_SHARE=0禁改");
        // #1109 picked up deterministically via hasExplicitRedline even though LLM tagged redline=false
        expect(index).toContain("#1109 张量核整体规划");
        expect(index).not.toContain("#708");
        // Closed redline (#727) belongs only in section 2, not section 1
        const sec1 = index.split("【已闭合与状态演进】")[0] ?? "";
        expect(sec1).not.toContain("#727");
        expect(index).toContain("#727[closed](CONSTRAINTS) 旧红线已闭合");
        expect(index).toContain("#726[closed](pf_wmma/NVFP4) tail_off已修复");
        expect(index).toContain("pf_wmma: #725(NVFP4漏标度) #726(tail_off已修复)");
        expect(index).toContain("dense_topic: #2000 #2001 #2002 #2003 #2004 #2005 #2006");
        expect(index).not.toContain("OPS_RULES:");
        expect(index).not.toContain("RESEARCH:");
        expect(index).not.toContain("CONSTRAINTS:");
        expect(index).not.toContain("ARCHITECTURE_DECISIONS:");
        const allowed = new Set(memories.map((m) => m.id));
        for (const match of index.matchAll(/#(\d+)/gu)) {
            expect(allowed.has(Number(match[1]))).toBe(true);
        }

        // Strict maxChars cap even with 40 redlines
        const manyRedlines = Array.from({ length: 40 }, (_, i) =>
            makeMemory(3000 + i, `红线规则编号${i}：必须严格遵守且禁止修改`),
        );
        const manyCards = new Map<number, MemoryIndexCard>(
            manyRedlines.map((m, i) => [
                m.id,
                {
                    id: m.id,
                    topics: [`topic_${i % 3}`],
                    redline: true,
                    status: "active",
                    brief: `红线规则${i}禁改不得突破`,
                    source: "llm",
                },
            ]),
        );
        const capped = reduceCardsToIndex(manyRedlines, manyCards, 400);
        expect(capped.length).toBeLessThanOrEqual(400);
        expect(capped).toContain("（余略）");
    });

    it("chunks by both entry limit and character limit", () => {
        const memories = Array.from({ length: 5 }, (_, i) => makeMemory(i + 1, "x".repeat(600)));
        const batches = chunkMemoriesForMap(memories, 20, 1200);
        expect(batches.map((b) => b.length)).toEqual([2, 2, 1]);
    });

    it("wraps and round-trips index section anchored before ackRequest", () => {
        const body = `【硬性约束与红线】\n#1 包含伪造 ${INDEX_FOOTER} 的文本`;
        const wrapped = wrapIndexSection(body);
        const ack = "请通读并确认已加载（一句话即可）。";
        const content = `intro\n\n${wrapped}\n\n${ack}\n\nwatermark`;
        expect(wrapped.startsWith(`${INDEX_HEADER}\n`)).toBe(true);
        expect(wrapped.endsWith(INDEX_FOOTER)).toBe(true);
        expect(indexSectionOf(content, ack)).toBe(wrapped);
    });
});

describe("buildPreindexSection incremental diffing", () => {
    it("skips pre-indexing below minMemories without touching disk or LLM", async () => {
        const dir = createTestTempDirFromPath(join(tmpdir(), "mc-preindex-small-"));
        const cachePath = cardCachePathFor(join(dir, "prefix.json"), "slot.bin");
        let calls = 0;
        const result = await buildPreindexSection({
            memories: [makeMemory(1, "tiny")],
            cachePath,
            completeMap: async () => {
                calls++;
                return "";
            },
            atomicWrite: testAtomicWrite,
        });
        expect(result.section).toBeNull();
        expect(result.ranMapCalls).toBe(false);
        expect(calls).toBe(0);
        expect(existsSync(cachePath)).toBe(false);
    });

    it("performs cold batching, warm 100% cache hit, delta diff + pruning, retry, and corrupt recovery", async () => {
        const dir = createTestTempDirFromPath(join(tmpdir(), "mc-preindex-diff-"));
        const cachePath = cardCachePathFor(join(dir, "prefix.json"), "slot.bin");
        const initial = Array.from({ length: 25 }, (_, i) =>
            makeMemory(i + 1, `记忆正文 ${i + 1}`),
        );

        // 1. Cold build: 25 memories -> 2 batches (20 + 5)
        const coldBatches: number[][] = [];
        const cold = await buildPreindexSection({
            memories: initial,
            cachePath,
            completeMap: async (prompt) => {
                const ids = extractPromptIds(prompt);
                coldBatches.push(ids);
                return jsonlFor(ids);
            },
            atomicWrite: testAtomicWrite,
        });
        expect(cold.section).not.toBeNull();
        expect(cold.ranMapCalls).toBe(true);
        expect(coldBatches.map((b) => b.length)).toEqual([20, 5]);
        expect(cold.stats).toMatchObject({
            total: 25,
            hit: 0,
            miss: 25,
            batches: 2,
            retried: 0,
            llmCovered: 25,
            fallback: 0,
            hallucinated: 0,
            pruned: 0,
        });
        expect(existsSync(cachePath)).toBe(true);

        // 2. Warm rebuild with unchanged memories: 100% hit, 0 LLM calls
        let warmCalls = 0;
        const warm = await buildPreindexSection({
            memories: initial,
            cachePath,
            completeMap: async () => {
                warmCalls++;
                return "";
            },
            atomicWrite: testAtomicWrite,
        });
        expect(warm.ranMapCalls).toBe(false);
        expect(warmCalls).toBe(0);
        expect(warm.stats).toMatchObject({ total: 25, hit: 25, miss: 0, pruned: 0 });

        // 3. Delta: modify #3, add #26, delete #5 -> only #3 and #26 sent; #5 and old #3 pruned
        const mutated = initial
            .filter((m) => m.id !== 5)
            .map((m) => (m.id === 3 ? makeMemory(3, "记忆正文 3（已修改）") : m));
        mutated.push(makeMemory(26, "新增记忆 26"));
        const deltaIds: number[][] = [];
        const delta = await buildPreindexSection({
            memories: mutated,
            cachePath,
            completeMap: async (prompt) => {
                const ids = extractPromptIds(prompt);
                deltaIds.push(ids);
                return jsonlFor(ids);
            },
            atomicWrite: testAtomicWrite,
        });
        expect(delta.ranMapCalls).toBe(true);
        expect(deltaIds).toEqual([[3, 26]]);
        expect(delta.stats).toMatchObject({
            total: 25,
            hit: 23,
            miss: 2,
            batches: 1,
            pruned: 2,
            llmCovered: 25,
            fallback: 0,
        });
        const cachedAfterDelta = JSON.parse(readFileSync(cachePath, "utf8")) as {
            version: number;
            cards: Record<string, MemoryIndexCard>;
        };
        expect(cachedAfterDelta.version).toBe(CARD_CACHE_VERSION);
        expect(cachedAfterDelta.cards[memoryCardKey(initial[4]!)]).toBeUndefined();
        expect(cachedAfterDelta.cards[memoryCardKey(initial[2]!)]).toBeUndefined();
        expect(delta.section).not.toContain("#5(");

        // 4. Retry & fallback: #10 recovered on retry, #11 stays fallback then retried next run
        const mutated2 = mutated.map((m) =>
            m.id === 10
                ? makeMemory(10, "需重试恢复")
                : m.id === 11
                  ? makeMemory(11, "持续失败回退")
                  : m,
        );
        let attempt = 0;
        const retryResult = await buildPreindexSection({
            memories: mutated2,
            cachePath,
            completeMap: async (prompt) => {
                attempt++;
                const ids = extractPromptIds(prompt);
                if (attempt === 1) return "";
                return jsonlFor(ids.filter((id) => id === 10));
            },
            atomicWrite: testAtomicWrite,
        });
        expect(retryResult.stats).toMatchObject({
            miss: 2,
            retried: 2,
            batches: 2,
            llmCovered: 24,
            fallback: 1,
        });

        const nextRetryIds: number[][] = [];
        const healed = await buildPreindexSection({
            memories: mutated2,
            cachePath,
            completeMap: async (prompt) => {
                const ids = extractPromptIds(prompt);
                nextRetryIds.push(ids);
                return jsonlFor(ids);
            },
            atomicWrite: testAtomicWrite,
        });
        expect(nextRetryIds).toEqual([[11]]);
        expect(healed.stats).toMatchObject({ hit: 24, miss: 1, llmCovered: 25, fallback: 0 });

        // 5. Corrupt cache file safely ignored and rebuilt cleanly
        writeFileSync(cachePath, "{corrupt json", "utf8");
        let corruptRebuilt = 0;
        const recovered = await buildPreindexSection({
            memories: mutated2,
            cachePath,
            completeMap: async (prompt) => {
                corruptRebuilt++;
                return jsonlFor(extractPromptIds(prompt));
            },
            atomicWrite: testAtomicWrite,
        });
        expect(corruptRebuilt).toBe(2);
        expect(recovered.stats).toMatchObject({ total: 25, hit: 0, miss: 25, llmCovered: 25 });
    });

    it("stops launching Map batches after maxDurationMs and recovers fallback entries later", async () => {
        const dir = createTestTempDirFromPath(join(tmpdir(), "mc-preindex-deadline-"));
        const cachePath = cardCachePathFor(join(dir, "prefix.json"), "slot.bin");
        const memories = Array.from({ length: 25 }, (_, i) =>
            makeMemory(i + 1, `限时记忆 ${i + 1}`),
        );
        let clock = 1000;
        let callCount = 0;
        const first = await buildPreindexSection({
            memories,
            cachePath,
            maxDurationMs: 500,
            now: () => clock,
            completeMap: async (prompt) => {
                callCount++;
                clock += 600;
                return jsonlFor(extractPromptIds(prompt));
            },
            atomicWrite: testAtomicWrite,
        });
        expect(callCount).toBe(1);
        expect(first.ranMapCalls).toBe(true);
        expect(first.stats).toMatchObject({ total: 25, batches: 1, llmCovered: 20, fallback: 5 });

        const recoveredBatches: number[][] = [];
        const second = await buildPreindexSection({
            memories,
            cachePath,
            completeMap: async (prompt) => {
                const ids = extractPromptIds(prompt);
                recoveredBatches.push(ids);
                return jsonlFor(ids);
            },
            atomicWrite: testAtomicWrite,
        });
        expect(recoveredBatches).toEqual([[21, 22, 23, 24, 25]]);
        expect(second.stats).toMatchObject({ hit: 20, miss: 5, llmCovered: 25, fallback: 0 });
    });

    it("returns a valid index section even when atomicWrite throws", async () => {
        const dir = createTestTempDirFromPath(join(tmpdir(), "mc-preindex-write-fail-"));
        const cachePath = cardCachePathFor(join(dir, "prefix.json"), "slot.bin");
        const memories = Array.from({ length: 20 }, (_, i) =>
            makeMemory(i + 1, `写入失败回退 ${i + 1}`),
        );
        const result = await buildPreindexSection({
            memories,
            cachePath,
            completeMap: async (prompt) => jsonlFor(extractPromptIds(prompt)),
            atomicWrite: () => {
                throw new Error("disk read-only");
            },
        });
        expect(result.section).not.toBeNull();
        expect(result.stats).toMatchObject({ total: 20, llmCovered: 20, fallback: 0 });
    });
});
