import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Memory } from "../../features/magic-context/memory/types";
import { log } from "../../shared/logger";

export const INDEX_HEADER = "【记忆索引与状态链】";
export const INDEX_NOTICE =
    "本节为记忆库条目之结构化索引，供检索定位与状态核对，非独立记忆条目，不计入记忆库条数。";
export const INDEX_FOOTER = "【记忆索引终】";

export const CARD_CACHE_VERSION = 1;
export const PREINDEX_MIN_MEMORIES = 20;
export const PREINDEX_BATCH_SIZE = 20;
export const PREINDEX_BATCH_MAX_CHARS = 18_000;
export const PREINDEX_ENTRY_MAX_CHARS = 1_600;
export const PREINDEX_RETRY_BATCH_SIZE = 10;
export const PREINDEX_MAX_INDEX_CHARS = 2_800;
export const PREINDEX_MAX_DURATION_MS = 300_000;

export type CardStatus = "active" | "closed" | "superseded";

const VALID_STATUSES: ReadonlySet<string> = new Set<CardStatus>(["active", "closed", "superseded"]);

const GENERIC_CATEGORY_NOISE: ReadonlySet<string> = new Set([
    "ops_rules",
    "research",
    "config_values",
    "env_state",
    "incidents",
    "model_knowledge",
    "architecture_decisions",
    "constraints",
    "config_defaults",
    "naming",
    "user_preferences",
    "user_directives",
    "environment",
    "workflow_rules",
    "known_issues",
    "decisions",
    "preferences",
    "patterns",
    "gotchas",
    "architecture",
    "conventions",
]);

export interface MemoryIndexCard {
    id: number;
    topics: string[];
    redline: boolean;
    status: CardStatus;
    brief: string;
    source: "llm" | "fallback";
}

interface CardCacheFile {
    version: number;
    cards: Record<string, MemoryIndexCard>;
}

export interface PreindexStats {
    total: number;
    hit: number;
    miss: number;
    batches: number;
    retried: number;
    llmCovered: number;
    fallback: number;
    hallucinated: number;
    pruned: number;
    indexChars: number;
}

export interface PreindexResult {
    section: string | null;
    ranMapCalls: boolean;
    stats: PreindexStats;
}

export type MapCompletionFn = (prompt: string) => Promise<string>;

export function cardCachePathFor(prefixPath: string, slotKey: string): string {
    return join(dirname(prefixPath), `card-cache.${slotKey}.json`);
}

export function memoryCardKey(memory: Pick<Memory, "id" | "category" | "content">): string {
    const hash = createHash("sha256")
        .update(`${memory.category}\0${memory.content}`)
        .digest("hex")
        .slice(0, 16);
    return `${memory.id}:${hash}`;
}

const CLAUSE_BREAK_RE = /[，。；！？、\n:：（）()【】「」]/u;
const NEGATION_RE = /(?:非|无|不|没有|并非|未设|不是)/u;

export function hasExplicitRedline(content: string): boolean {
    for (const match of content.matchAll(/红线/gu)) {
        const idx = match.index ?? 0;
        const rawPrefix = content.slice(Math.max(0, idx - 6), idx);
        const clauseParts = rawPrefix.split(CLAUSE_BREAK_RE);
        const localPrefix = clauseParts[clauseParts.length - 1] ?? "";
        if (!NEGATION_RE.test(localPrefix)) return true;
    }
    return false;
}

export function buildMapPrompt(batch: readonly Memory[]): string {
    const batchLines = batch
        .map(
            (m) =>
                `#${m.id} [${m.category}] ${m.content.replace(/\s+/gu, " ").trim().slice(0, PREINDEX_ENTRY_MAX_CHARS)}`,
        )
        .join("\n");
    return [
        `请逐条提取下方 ${batch.length} 条项目记忆的结构化索引卡片，严格输出 JSON Lines（每行一个合法 JSON 对象，共 ${batch.length} 行，不要 markdown 代码围栏，不要额外解释）：`,
        '{"id":整数编号,"topics":["主题词1","主题词2"],"redline":false,"status":"active","brief":"不超过20字极简摘要"}',
        "",
        "字段规则：",
        "- id：必须原样取自输入中的 #编号，严禁遗漏或编造。",
        "- topics：1~3 个精确模块/技术/机制关键词（如具体组件名、参数名、模块名）；不要输出泛分类名。",
        "- redline：仅当该条明确提及「红线」、硬性禁令、勿删/勿动/禁碰等不可违反规则时为 true，否则 false。",
        '- status：普通现行条填 "active"；若该条明确记录某历史风险/缺陷已修复闭合填 "closed"；若明确废弃/替代旧方案填 "superseded"。',
        "- brief：<=20 字精炼概括核心事实或状态。",
        '- 格式禁令：brief 与 topics 字符串内部严禁出现英文双引号 "，如需引号请改用「」。',
        "",
        "记忆条目：",
        batchLines,
    ].join("\n");
}

function isValidCardStatus(value: unknown): value is CardStatus {
    return typeof value === "string" && VALID_STATUSES.has(value);
}

export function parseJsonlCards(
    rawText: string,
    allowedIds: ReadonlySet<number>,
): { cards: Map<number, MemoryIndexCard>; hallucinatedIds: number[] } {
    let cleaned = rawText.trim();
    if (cleaned.startsWith("```")) {
        cleaned = cleaned.replace(/^```[a-zA-Z0-9_-]*\s*\n?/u, "").replace(/\n?```\s*$/u, "");
    }
    const cards = new Map<number, MemoryIndexCard>();
    const hallucinated = new Set<number>();
    for (const rawLine of cleaned.split("\n")) {
        const line = rawLine.trim();
        if (!line.startsWith("{")) continue;
        let parsed: unknown;
        try {
            parsed = JSON.parse(line);
        } catch {
            continue;
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
        const obj = parsed as Record<string, unknown>;
        const eid = obj.id;
        if (typeof eid !== "number" || !Number.isSafeInteger(eid)) continue;
        if (!allowedIds.has(eid)) {
            hallucinated.add(eid);
            continue;
        }
        const topics: string[] = [];
        if (Array.isArray(obj.topics)) {
            for (const item of obj.topics.slice(0, 3)) {
                if (typeof item === "string") {
                    const trimmed = item.replace(/\s+/gu, " ").trim().slice(0, 24);
                    if (trimmed) topics.push(trimmed);
                }
            }
        }
        const status: CardStatus = isValidCardStatus(obj.status) ? obj.status : "active";
        const briefRaw = typeof obj.brief === "string" ? obj.brief : "";
        const brief = briefRaw.replace(/\s+/gu, " ").trim().slice(0, 28);
        if (!brief && topics.length === 0) continue;
        cards.set(eid, {
            id: eid,
            topics,
            redline: obj.redline === true,
            status,
            brief,
            source: "llm",
        });
    }
    return {
        cards,
        hallucinatedIds: [...hallucinated].sort((a, b) => a - b),
    };
}

export function chunkMemoriesForMap(
    memories: readonly Memory[],
    maxEntries: number,
    maxChars: number,
): Memory[][] {
    const batches: Memory[][] = [];
    let current: Memory[] = [];
    let currentChars = 0;
    for (const memory of memories) {
        const entryChars = Math.min(memory.content.length, PREINDEX_ENTRY_MAX_CHARS);
        if (
            current.length > 0 &&
            (current.length >= maxEntries || currentChars + entryChars > maxChars)
        ) {
            batches.push(current);
            current = [];
            currentChars = 0;
        }
        current.push(memory);
        currentChars += entryChars;
    }
    if (current.length > 0) batches.push(current);
    return batches;
}

export function fallbackCardFor(
    memory: Pick<Memory, "id" | "category" | "content">,
): MemoryIndexCard {
    return {
        id: memory.id,
        topics: [memory.category],
        redline: hasExplicitRedline(memory.content),
        status: "active",
        brief: memory.content.replace(/\s+/gu, " ").trim().slice(0, 20),
        source: "fallback",
    };
}

const OMITTED_MARKER = "（余略）";

function fitSectionLines(lines: readonly string[], budget: number): string {
    if (lines.length === 0) return "（无）";
    const kept: string[] = [];
    let used = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";
        const hasMore = i < lines.length - 1;
        const addLen = kept.length === 0 ? line.length : line.length + 1;
        const reserve = hasMore ? OMITTED_MARKER.length + 1 : 0;
        if (used + addLen + reserve <= budget) {
            kept.push(line);
            used += addLen;
            continue;
        }
        if (kept.length === 0) {
            const roomForMarker = Math.max(0, budget - (OMITTED_MARKER.length + 1));
            if (roomForMarker > 0) return `${line.slice(0, roomForMarker)}\n${OMITTED_MARKER}`;
            return OMITTED_MARKER;
        }
        return `${kept.join("\n")}\n${OMITTED_MARKER}`;
    }
    return kept.join("\n");
}

export function reduceCardsToIndex(
    memories: readonly Memory[],
    cardsById: ReadonlyMap<number, MemoryIndexCard>,
    maxChars: number = PREINDEX_MAX_INDEX_CHARS,
): string {
    const sorted = [...memories].sort((a, b) => a.id - b.id);
    const items = sorted.map((memory) => ({
        memory,
        card: cardsById.get(memory.id) ?? fallbackCardFor(memory),
    }));

    const sec1Lines = items
        .filter(
            ({ memory, card }) =>
                card.status === "active" &&
                (card.redline === true || hasExplicitRedline(memory.content)),
        )
        .map(({ memory, card }) => `#${memory.id} ${card.brief}`);

    const sec2Lines = items
        .filter(({ card }) => card.status === "closed" || card.status === "superseded")
        .map(
            ({ memory, card }) =>
                `#${memory.id}[${card.status}](${card.topics.join("/")}) ${card.brief}`,
        );

    const topicDisplay = new Map<string, string>();
    const topicCards = new Map<string, MemoryIndexCard[]>();
    for (const { card } of items) {
        const seen = new Set<string>();
        for (const rawTopic of card.topics) {
            const label = rawTopic.trim();
            const norm = label.toLowerCase();
            if (!norm || GENERIC_CATEGORY_NOISE.has(norm) || seen.has(norm)) continue;
            seen.add(norm);
            if (!topicDisplay.has(norm)) topicDisplay.set(norm, label);
            const list = topicCards.get(norm);
            if (list) list.push(card);
            else topicCards.set(norm, [card]);
        }
    }

    const multiTopics = [...topicCards.entries()]
        .filter(([, list]) => list.length >= 2)
        .sort(([normA, listA], [normB, listB]) => {
            if (listB.length !== listA.length) return listB.length - listA.length;
            return normA < normB ? -1 : normA > normB ? 1 : 0;
        });

    const headerOverhead = [
        "【硬性约束与红线】",
        "",
        "",
        "【已闭合与状态演进】",
        "",
        "",
        "【主题倒排索引】",
    ].join("\n").length;
    const usable = Math.max(0, maxChars - headerOverhead);
    const sec1Budget = Math.min(usable, Math.max(60, Math.floor(usable * 0.45)));
    const sec1Text = fitSectionLines(sec1Lines, sec1Budget);
    const remainingAfterSec1 = Math.max(0, usable - sec1Text.length);
    const sec2Budget = Math.min(remainingAfterSec1, Math.max(40, Math.floor(usable * 0.25)));
    const sec2Text = fitSectionLines(sec2Lines, sec2Budget);

    const parts: string[] = [
        "【硬性约束与红线】",
        sec1Text,
        "",
        "【已闭合与状态演进】",
        sec2Text,
        "",
        "【主题倒排索引】",
    ];
    let currentLen = parts.join("\n").length;

    for (const [norm, list] of multiTopics) {
        const label = topicDisplay.get(norm) ?? norm;
        const body =
            list.length <= 6
                ? list.map((c) => `#${c.id}(${c.brief.slice(0, 14)})`).join(" ")
                : list.map((c) => `#${c.id}`).join(" ");
        const line = `${label}: ${body}`;
        if (currentLen + line.length + 1 > maxChars) continue;
        parts.push(line);
        currentLen += line.length + 1;
    }

    return parts.join("\n");
}

export function wrapIndexSection(body: string): string {
    return [`${INDEX_HEADER}\n${INDEX_NOTICE}`, body, INDEX_FOOTER].join("\n\n");
}

export function indexSectionOf(userContent: string, ackRequest: string): string | null {
    const recognizedStart = userContent.indexOf(`${INDEX_HEADER}\n${INDEX_NOTICE}`);
    const start = recognizedStart >= 0 ? recognizedStart : userContent.indexOf(INDEX_HEADER);
    if (start < 0) return null;
    const anchoredFooter = userContent.lastIndexOf(`\n\n${INDEX_FOOTER}\n\n${ackRequest}`);
    const end =
        anchoredFooter >= start ? anchoredFooter + 2 : userContent.lastIndexOf(INDEX_FOOTER);
    if (end < start + INDEX_HEADER.length) return null;
    return userContent.slice(start, end + INDEX_FOOTER.length);
}

function isValidCachedCard(value: unknown): value is MemoryIndexCard {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const card = value as Record<string, unknown>;
    return (
        typeof card.id === "number" &&
        Number.isSafeInteger(card.id) &&
        Array.isArray(card.topics) &&
        card.topics.every((t) => typeof t === "string") &&
        typeof card.redline === "boolean" &&
        isValidCardStatus(card.status) &&
        typeof card.brief === "string" &&
        (card.source === "llm" || card.source === "fallback")
    );
}

function readCardCache(path: string): CardCacheFile {
    let raw: string;
    try {
        raw = readFileSync(path, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            log(`strata-preindex: card cache unreadable at ${path}`, error);
        }
        return { version: CARD_CACHE_VERSION, cards: {} };
    }
    try {
        const parsed = JSON.parse(raw) as Partial<CardCacheFile>;
        if (
            !parsed ||
            typeof parsed !== "object" ||
            parsed.version !== CARD_CACHE_VERSION ||
            !parsed.cards ||
            typeof parsed.cards !== "object" ||
            Array.isArray(parsed.cards)
        ) {
            return { version: CARD_CACHE_VERSION, cards: {} };
        }
        const cards: Record<string, MemoryIndexCard> = {};
        for (const [key, value] of Object.entries(parsed.cards)) {
            if (isValidCachedCard(value)) cards[key] = value;
        }
        return { version: CARD_CACHE_VERSION, cards };
    } catch {
        log(`strata-preindex: card cache corrupt at ${path}; rebuilding`);
        return { version: CARD_CACHE_VERSION, cards: {} };
    }
}

async function runMapBatches(
    memories: readonly Memory[],
    maxEntries: number,
    completeMap: MapCompletionFn,
    extracted: Map<number, MemoryIndexCard>,
    phase: string,
    deadline: number,
    now: () => number,
): Promise<{ batchCount: number; hallucinatedCount: number; timedOut: boolean }> {
    const batches = chunkMemoriesForMap(memories, maxEntries, PREINDEX_BATCH_MAX_CHARS);
    let batchCount = 0;
    let hallucinatedCount = 0;
    let timedOut = false;
    for (let i = 0; i < batches.length; i++) {
        if (now() >= deadline) {
            log(
                `strata-preindex: ${phase} deadline reached after ${batchCount}/${batches.length} batches; remaining entries will fall back`,
            );
            timedOut = true;
            break;
        }
        const batch = batches[i];
        if (!batch) continue;
        batchCount++;
        const allowedIds = new Set(batch.map((m) => m.id));
        try {
            const raw = await completeMap(buildMapPrompt(batch));
            const { cards, hallucinatedIds } = parseJsonlCards(raw, allowedIds);
            hallucinatedCount += hallucinatedIds.length;
            for (const [id, card] of cards) extracted.set(id, card);
        } catch (error) {
            log(
                `strata-preindex: ${phase} batch ${i + 1}/${batches.length} failed (size=${batch.length})`,
                error,
            );
        }
    }
    return { batchCount, hallucinatedCount, timedOut };
}

export async function buildPreindexSection(args: {
    memories: readonly Memory[];
    cachePath: string;
    completeMap: MapCompletionFn;
    atomicWrite: (path: string, content: string) => void;
    minMemories?: number;
    batchSize?: number;
    maxIndexChars?: number;
    maxDurationMs?: number;
    now?: () => number;
}): Promise<PreindexResult> {
    const minMemories = args.minMemories ?? PREINDEX_MIN_MEMORIES;
    const batchSize = args.batchSize ?? PREINDEX_BATCH_SIZE;
    const maxIndexChars = args.maxIndexChars ?? PREINDEX_MAX_INDEX_CHARS;
    const maxDurationMs = args.maxDurationMs ?? PREINDEX_MAX_DURATION_MS;
    const now = args.now ?? Date.now;
    if (args.memories.length < minMemories) {
        return {
            section: null,
            ranMapCalls: false,
            stats: {
                total: args.memories.length,
                hit: 0,
                miss: 0,
                batches: 0,
                retried: 0,
                llmCovered: 0,
                fallback: 0,
                hallucinated: 0,
                pruned: 0,
                indexChars: 0,
            },
        };
    }

    const oldCache = readCardCache(args.cachePath);
    const keyById = new Map<number, string>();
    const activeKeys = new Set<string>();
    const hits = new Map<number, MemoryIndexCard>();
    const misses: Memory[] = [];
    for (const memory of args.memories) {
        const key = memoryCardKey(memory);
        keyById.set(memory.id, key);
        activeKeys.add(key);
        const cached = oldCache.cards[key];
        if (cached && cached.id === memory.id && cached.source === "llm") {
            hits.set(memory.id, cached);
        } else {
            misses.push(memory);
        }
    }
    let pruned = 0;
    for (const key of Object.keys(oldCache.cards)) {
        if (!activeKeys.has(key)) pruned++;
    }

    const extracted = new Map<number, MemoryIndexCard>();
    let ranMapCalls = false;
    let batches = 0;
    let retried = 0;
    let hallucinated = 0;

    if (misses.length > 0) {
        const deadline = now() + maxDurationMs;
        const firstPass = await runMapBatches(
            misses,
            batchSize,
            args.completeMap,
            extracted,
            "map",
            deadline,
            now,
        );
        batches += firstPass.batchCount;
        hallucinated += firstPass.hallucinatedCount;
        if (firstPass.batchCount > 0) ranMapCalls = true;

        const stillMissing = misses.filter((m) => !extracted.has(m.id));
        if (!firstPass.timedOut && stillMissing.length > 0 && now() < deadline) {
            retried = stillMissing.length;
            const retryPass = await runMapBatches(
                stillMissing,
                PREINDEX_RETRY_BATCH_SIZE,
                args.completeMap,
                extracted,
                "retry",
                deadline,
                now,
            );
            batches += retryPass.batchCount;
            hallucinated += retryPass.hallucinatedCount;
            if (retryPass.batchCount > 0) ranMapCalls = true;
        }
    }

    const finalCardsById = new Map<number, MemoryIndexCard>();
    const nextCacheCards: Record<string, MemoryIndexCard> = {};
    let llmCovered = 0;
    let fallback = 0;
    for (const memory of args.memories) {
        const key = keyById.get(memory.id) ?? memoryCardKey(memory);
        const card = hits.get(memory.id) ?? extracted.get(memory.id) ?? fallbackCardFor(memory);
        finalCardsById.set(memory.id, card);
        nextCacheCards[key] = card;
        if (card.source === "llm") llmCovered++;
        else fallback++;
    }

    try {
        mkdirSync(dirname(args.cachePath), { recursive: true, mode: 0o700 });
        args.atomicWrite(
            args.cachePath,
            `${JSON.stringify({ version: CARD_CACHE_VERSION, cards: nextCacheCards }, null, 2)}\n`,
        );
    } catch (error) {
        log(`strata-preindex: failed to persist card cache at ${args.cachePath}`, error);
    }

    const body = reduceCardsToIndex(args.memories, finalCardsById, maxIndexChars);
    const section = wrapIndexSection(body);
    const stats: PreindexStats = {
        total: args.memories.length,
        hit: hits.size,
        miss: misses.length,
        batches,
        retried,
        llmCovered,
        fallback,
        hallucinated,
        pruned,
        indexChars: body.length,
    };
    log(
        `strata-preindex: total=${stats.total} hit=${stats.hit} miss=${stats.miss} ` +
            `batches=${stats.batches} retried=${stats.retried} llm=${stats.llmCovered} ` +
            `fallback=${stats.fallback} hallucinated=${stats.hallucinated} ` +
            `pruned=${stats.pruned} idx_chars=${stats.indexChars}`,
    );
    return { section, ranMapCalls, stats };
}
