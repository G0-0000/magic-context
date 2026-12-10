import { performance } from "node:perf_hooks";
import { log } from "../../shared/logger";
import type { WikiHybridPlan } from "./wiki-hybrid-search";

export const PLANNER_MODEL = "qwen3.8-flash-next-nvfp4";
export const PLANNER_URL = "http://127.0.0.1:8080/v1/responses";
export const PLANNER_CHAT_URL = "http://127.0.0.1:8080/v1/chat/completions";
const TIMEOUT_MS = 180_000;
export const PLANNER_MAX_OUTPUT_TOKENS = 2048;
export const PLANNER_TEMPERATURE = 0.1;
export const PLANNER_TOP_P = 0.8;
const PLANNER_SCHEMA_NAME = "wiki_recall_plan" as const;
export const PLANNER_PREFIX_MESSAGES = 2;
export const MAX_GROUPS = 8;
export const MAX_LITERAL_PATTERNS = 24;
export const MAX_PLANNER_STRING = 160;
const KEY_REFLECTION_ERROR = "planner reply reflected the current API key";

/**
 * Ontology records the recall path sends verbatim, in this order. This is the one
 * canonical list: `searchWikiLane` and the wiki cache cold build both read these
 * files, so the prefix a save writes is the prefix a restore expects.
 */
export const WIKI_ONTOLOGY_FILES = [
    "SCHEMA.md", "CATEGORIES.md", "PROJECT-CARDS.md", "PROJECT-RELATIONSHIPS.md",
    "COVERAGE.md", "ACCEPTANCE.md", "GENERATION-PLAN.md",
] as const;

/** The complete ontology is sent separately; these IDs validate planner scopes. */
export type WikiPlannerContext = {
    projects: { id: string }[];
    categories: { id: string }[];
};

export type QueryMode = "multiGrep_literal" | "grep_fuzzy" | "fileSearch_path";
export interface LiteralGroup {
    mode: "multiGrep_literal";
    projects: string[];
    categories: string[];
    keywords: string[];
    core_keywords?: string[];
    must_keywords: string[];
}
export interface FuzzyGroup {
    mode: "grep_fuzzy";
    projects: string[];
    categories: string[];
    query: string;
}
export interface PathGroup {
    mode: "fileSearch_path";
    projects: string[];
    categories: string[];
    query: string;
}
export type QueryGroup = LiteralGroup | FuzzyGroup | PathGroup;
export type PlannerSchema = Record<string, unknown>;
export interface PlannerInputMessage {
    type: "message";
    role: "user";
    content: string;
}
export interface PlannerRequest {
    model: string;
    instructions: string;
    input: PlannerInputMessage[];
    max_output_tokens: number;
    temperature: number;
    top_p: number;
    reasoning: { effort: "none" };
    text: { format: { type: "json_schema"; name: "wiki_recall_plan"; schema: PlannerSchema; strict: true } };
    strata_prefix: { messages: number };
    stream: false;
}
export interface PlannerReply {
    content: string | null;
    usage: unknown;
    latencyMs: number | null;
    error: string | null;
    httpStatus?: number | null;
    errorType?: string | null;
    errorMessage?: string | null;
    responseStatus?: string | null;
}
export type PlannerCall = (request: PlannerRequest) => Promise<PlannerReply>;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export interface PlannerAttempt {
    attempt: number;
    plannerValid: boolean;
    error: string | null;
    output: string | null;
    usage: Record<string, number> | null;
    latencyMs: number | null;
    httpStatus: number | null;
    errorType: string | null;
    errorMessage: string | null;
    responseStatus: string | null;
}
export interface PlanValidation {
    valid: boolean;
    groups: QueryGroup[] | null;
    embedding_queries: string[] | null;
    error: string | null;
    content: string | null;
    usage: Record<string, number> | null;
    latencyMs: number | null;
    httpStatus: number | null;
    errorType: string | null;
    errorMessage: string | null;
    responseStatus: string | null;
    firstPassValid: boolean;
    retryCount: number;
    totalAttempts: number;
    attempts: PlannerAttempt[];
}

type Json = Record<string, unknown>;
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
function fail(message: string): never { throw new Error(message); }
export class PlanError extends Error {}
function failPlan(message: string): never { throw new PlanError(message); }
function isObject(value: unknown): value is Json {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function planArray(value: unknown, label: string): unknown[] {
    if (!Array.isArray(value)) failPlan(`${label} must be an array`);
    return value;
}
function checkKeys(value: Json, required: string[], optional: string[], label: string): void {
    const allowed = new Set([...required, ...optional]);
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) failPlan(`${label} has an unknown field`);
    }
    for (const key of required) {
        if (!Object.hasOwn(value, key)) failPlan(`${label} is missing field: ${key}`);
    }
}
function planString(value: unknown, label: string, max: number): string {
    if (typeof value !== "string") failPlan(`${label} must be a string`);
    if (!value.length || value.trim() !== value) failPlan(`${label} must be a non-empty trimmed string`);
    if (value.length > max) failPlan(`${label} exceeds ${max} characters`);
    if (/[\r\n\0]/.test(value)) failPlan(`${label} must stay on one line`);
    return value;
}

export function validateStrataEndpoint(endpoint: string): void {
    const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/v1\/chat\/completions$/.exec(endpoint);
    if (!match || match[0] !== endpoint) fail("Strata URL must be an explicit local Chat Completions URL");
    const port = Number(match[1]);
    if (port > 65535 || port === 80 || port === Number(new URL(PLANNER_URL).port) ||
        port === Number(new URL(PLANNER_CHAT_URL).port)) {
        fail("Strata URL must use a non-default local port");
    }
}

function idList(value: unknown, allowed: Set<string>, label: string): string[] {
    const items = planArray(value, label).map((item, index) => planString(item, `${label}[${index}]`, 64));
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const item of items) {
        if (!allowed.has(item)) failPlan(`${label} contains an unknown id`);
        if (seen.has(item)) continue;
        seen.add(item);
        unique.push(item);
    }
    return unique;
}
function literalList(value: unknown, label: string, min: number, caseInsensitive = false): string[] {
    const items = planArray(value, label).map((item, index) =>
        planString(item, `${label}[${index}]`, MAX_PLANNER_STRING),
    );
    if (items.length < min) failPlan(`${label} must contain at least ${min} items`);
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const item of items) {
        const key = caseInsensitive ? item.toLowerCase() : item;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(item);
    }
    return unique;
}
function parseGroup(raw: unknown, index: number, projectIds: Set<string>, categoryIds: Set<string>): QueryGroup {
    const label = `planner group ${index + 1}`;
    if (!isObject(raw)) failPlan(`${label} must be an object`);
    const mode = raw.mode;
    if (mode === "multiGrep_literal") {
        checkKeys(raw, ["mode", "projects", "categories", "keywords", "must_keywords"], ["core_keywords"], label);
        const projects = idList(raw.projects, projectIds, `${label}.projects`);
        const categories = idList(raw.categories, categoryIds, `${label}.categories`);
        const keywords = literalList(raw.keywords, `${label}.keywords`, 1, Object.hasOwn(raw, "core_keywords"));
        const must_keywords = literalList(raw.must_keywords, `${label}.must_keywords`, 0);
        const core_keywords = Object.hasOwn(raw, "core_keywords")
            ? literalList(raw.core_keywords, `${label}.core_keywords`, 0, true)
            : undefined;
        if (core_keywords && core_keywords.length > MAX_LITERAL_PATTERNS) {
            failPlan(`${label}.core_keywords exceeds ${MAX_LITERAL_PATTERNS} literal patterns`);
        }
        if (keywords.length > MAX_LITERAL_PATTERNS) failPlan(`${label} exceeds ${MAX_LITERAL_PATTERNS} literal patterns`);
        if (must_keywords.some((term) => !keywords.includes(term))) {
            failPlan(`${label}.must_keywords must be a subset of keywords`);
        }
        return { mode, projects, categories, keywords, ...(core_keywords === undefined ? {} : { core_keywords }), must_keywords };
    }
    if (mode === "grep_fuzzy" || mode === "fileSearch_path") {
        checkKeys(raw, ["mode", "projects", "categories", "query"], [], label);
        return {
            mode,
            projects: idList(raw.projects, projectIds, `${label}.projects`),
            categories: idList(raw.categories, categoryIds, `${label}.categories`),
            query: planString(raw.query, `${label}.query`, MAX_PLANNER_STRING),
        };
    }
    return failPlan(`${label} has an unknown mode`);
}
function groupSignature(group: QueryGroup): string {
    const sorted = (values: string[]): string[] => [...values].sort(compare);
    if (group.mode === "multiGrep_literal") {
        return JSON.stringify([group.mode, sorted(group.projects), sorted(group.categories), sorted(group.keywords), sorted(group.must_keywords), sorted(group.core_keywords ?? [])]);
    }
    return JSON.stringify([group.mode, sorted(group.projects), sorted(group.categories), group.query]);
}
export function parsePlannerPlan(raw: string, context: WikiPlannerContext): { groups: QueryGroup[]; embedding_queries?: string[] } {
    let value: unknown;
    try { value = JSON.parse(raw); } catch { return failPlan("planner output is not strict JSON"); }
    if (!isObject(value)) failPlan("planner output must be one JSON object");
    checkKeys(value, ["queries"], ["embedding_queries"], "planner output");
    let embedding_queries: string[] | undefined;
    if (Object.hasOwn(value, "embedding_queries")) {
        const entries = planArray(value.embedding_queries, "planner output.embedding_queries");
        if (entries.length < 1 || entries.length > 2) failPlan("planner output.embedding_queries must contain 1-2 strings");
        embedding_queries = entries.map((entry, index) => {
            if (typeof entry !== "string" || !entry.length || entry.trim() !== entry) {
                failPlan(`planner output.embedding_queries[${index}] must be a non-empty trimmed string`);
            }
            return entry;
        });
    }
    const queries = planArray(value.queries, "planner output.queries");
    if (queries.length < 1 || queries.length > MAX_GROUPS) failPlan(`planner output must contain 1-${MAX_GROUPS} query groups`);
    const projectIds = new Set(context.projects.map((project) => project.id));
    const categoryIds = new Set(context.categories.map((category) => category.id));
    const groups = queries.map((item, index) => parseGroup(item, index, projectIds, categoryIds));
    const signatures = new Set<string>();
    for (const group of groups) {
        const signature = groupSignature(group);
        if (signatures.has(signature)) failPlan("planner output repeats a query group; groups must differ");
        signatures.add(signature);
    }
    if (!groups.some((group) => group.mode !== "fileSearch_path")) {
        failPlan("planner output must include at least one content group (multiGrep_literal or grep_fuzzy)");
    }
    return embedding_queries === undefined ? { groups } : { groups, embedding_queries };
}
export function parsePlan(raw: string, context: WikiPlannerContext): QueryGroup[] {
    return parsePlannerPlan(raw, context).groups;
}

export function plannerRequest(question: string, ontology: WikiPlannerContext | string, prompt: string, schema: PlannerSchema): PlannerRequest {
    return {
        model: PLANNER_MODEL,
        instructions: prompt,
        input: [
            { type: "message", role: "user", content: typeof ontology === "string" ? ontology : JSON.stringify(ontology) },
            { type: "message", role: "user", content: question },
        ],
        max_output_tokens: PLANNER_MAX_OUTPUT_TOKENS,
        temperature: PLANNER_TEMPERATURE,
        top_p: PLANNER_TOP_P,
        reasoning: { effort: "none" },
        text: { format: { type: "json_schema", name: PLANNER_SCHEMA_NAME, schema, strict: true } },
        strata_prefix: { messages: PLANNER_PREFIX_MESSAGES },
        stream: false,
    };
}

// Shared with the single-layer experiment so its diagnostic behavior stays identical.
const CREDENTIAL_KEY = String.raw`[A-Za-z0-9_.-]*(?:api[_-]?key|access[_-]?key|secret|token|authorization|password|credential)[A-Za-z0-9_.-]*`;
const CREDENTIAL_KEY_NAME = new RegExp(`^(?:${CREDENTIAL_KEY})$`, "i");
const PRESERVED_USAGE_KEY = /^(?:prompt|completion|total)_tokens$/;
const CREDENTIAL_RUN = new RegExp(String.raw`\\?"?${CREDENTIAL_KEY}\\?"?\s*[:=]\s*(?:\\?"(?:[^"\\]|\\.)*\\?"|(?:Bearer\s+)?[^\s",}]+)`, "gi");
function redactSecret(text: string, secret: string | null): string {
    if (!secret) return text;
    const forms = [secret];
    let escaped = secret;
    for (let level = 0; level < 2; level++) {
        escaped = JSON.stringify(escaped).slice(1, -1);
        if (!forms.includes(escaped)) forms.push(escaped);
    }
    let out = text;
    for (const form of forms.sort((a, b) => b.length - a.length)) out = out.split(form).join("[REDACTED]");
    return out;
}
function redactPlainText(text: string, secret: string | null): string {
    return redactSecret(text, secret).replace(CREDENTIAL_RUN, "[REDACTED]");
}
export function redactDecodedValue(value: unknown, secret: string | null): unknown {
    if (typeof value === "string") return redactText(value, secret);
    if (Array.isArray(value)) return value.map((item) => redactDecodedValue(item, secret));
    if (value && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
            if (typeof item === "string" && CREDENTIAL_KEY_NAME.test(key) && !PRESERVED_USAGE_KEY.test(key)) { out["[REDACTED]"] = "[REDACTED]"; continue; }
            out[redactPlainText(key, secret)] = redactDecodedValue(item, secret);
        }
        return out;
    }
    return value;
}
export function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
    try { return { ok: true, value: JSON.parse(text) as unknown }; } catch { return { ok: false }; }
}
function redactJson(text: string, secret: string | null, fallback: (text: string) => string): string {
    const parsed = parseJson(text);
    return parsed.ok ? JSON.stringify(redactDecodedValue(parsed.value, secret)) : fallback(text);
}
function redactText(text: string, secret: string | null): string {
    return redactJson(text, secret, (value) => redactPlainText(value, secret));
}
export function redactForLog(text: string, secret: string | null): string {
    return redactText(text, secret);
}

function outputText(output: unknown): string | null {
    if (!Array.isArray(output)) return null;
    const parts: string[] = [];
    for (const item of output) {
        if (!isObject(item) || item.type !== "message" || item.role !== "assistant") continue;
        if (!Array.isArray(item.content)) continue;
        for (const part of item.content) {
            if (!isObject(part) || part.type !== "output_text") continue;
            if (typeof part.text !== "string") continue;
            parts.push(part.text);
        }
    }
    const text = parts.join("");
    return text.length ? text : null;
}
const KNOWN_RESPONSES_STATUSES = new Set(["completed", "incomplete", "failed", "cancelled"]);
function knownResponseStatus(value: unknown): string | null {
    return typeof value === "string" && KNOWN_RESPONSES_STATUSES.has(value) ? value : null;
}
function safeTransportField(value: unknown, secret: string | null, limit: number): string | null {
    if (typeof value !== "string") return null;
    const redacted = secret ? value.split(secret).join("[redacted]") : value;
    return redactForLog(redacted.replace(/\bBearer\s+[^\s,;"']+/gi, "Bearer [redacted]"), secret).slice(0, limit);
}
const incompleteTraceOutput = new WeakMap<PlannerReply, string>();

export type PlannerEnvelope = { payload: Record<string, unknown>; sessionConfirmed: boolean };

/** Shared HTTP envelope handling; the caller owns the wire body and its decoding. */
export async function callPlannerTransport(args: {
    fetch: FetchLike;
    apiKey: string;
    request: PlannerRequest;
    endpoint: string;
    body: unknown;
    rejectRedirect: boolean;
    decode: (parsed: unknown) => PlannerEnvelope;
}): Promise<PlannerReply> {
    const started = performance.now();
    let usage: unknown = null;
    let httpStatus: number | null = null;
    let responseStatus: string | null = null;
    try {
        let response: Response;
        try {
            response = await args.fetch(args.endpoint, {
                method: "POST",
                ...(args.rejectRedirect ? { redirect: "error" as const } : {}),
                headers: { "content-type": "application/json", authorization: `Bearer ${args.apiKey}` },
                body: JSON.stringify(args.body),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            httpStatus = response.status;
        } catch {
            return { content: null, usage, latencyMs: performance.now() - started, error: "planner transport failed", httpStatus, responseStatus };
        }
        if (!response.ok) {
            let errorType: string | null = null;
            let errorMessage: string | null = null;
            try {
                const body: unknown = JSON.parse(await response.text());
                const detail = isObject(body) && isObject(body.error) ? body.error : null;
                errorType = safeTransportField(detail?.type, args.apiKey, 160);
                errorMessage = safeTransportField(detail?.message, args.apiKey, 1000);
            } catch {
                // A non-JSON or unreadable body contributes no diagnostic text.
            }
            return { content: null, usage, latencyMs: performance.now() - started, error: "planner transport failed", httpStatus, errorType, errorMessage, responseStatus };
        }
        let body: string;
        try { body = await response.text(); } catch {
            return { content: null, usage, latencyMs: performance.now() - started, error: "planner transport failed", httpStatus, responseStatus };
        }
        let parsed: unknown = null;
        try { parsed = JSON.parse(body); } catch {
            return { content: null, usage, latencyMs: performance.now() - started, error: "planner reply envelope is not JSON", httpStatus, responseStatus };
        }
        const { payload, sessionConfirmed } = args.decode(parsed);
        usage = payload.usage ?? null;
        responseStatus = knownResponseStatus(payload.status);
        if (typeof payload.model !== "string" || payload.model !== args.request.model) {
            return { content: null, usage, latencyMs: performance.now() - started, error: "planner reply came from an unexpected model", httpStatus, responseStatus };
        }
        if (!sessionConfirmed) {
            const reply: PlannerReply = {
                content: null, usage, latencyMs: performance.now() - started,
                error: "planner session operation failed", httpStatus, responseStatus,
            };
            if (process.env.MAGIC_CONTEXT_SEARCH_TRACE === "1") {
                const partial = outputText(payload.output);
                if (partial !== null) {
                    try { assertNoSecret(partial, args.apiKey); incompleteTraceOutput.set(reply, partial); } catch {}
                }
            }
            return reply;
        }
        if (payload.status !== "completed") {
            const reply: PlannerReply = {
                content: null, usage, latencyMs: performance.now() - started,
                error: "planner reply did not finish normally", httpStatus, responseStatus,
            };
            if (payload.status === "incomplete" && process.env.MAGIC_CONTEXT_SEARCH_TRACE === "1") {
                const partial = outputText(payload.output);
                if (partial !== null) {
                    try { assertNoSecret(partial, args.apiKey); incompleteTraceOutput.set(reply, partial); } catch {}
                }
            }
            return reply;
        }
        const content = outputText(payload.output);
        if (content === null) {
            return { content: null, usage, latencyMs: performance.now() - started, error: "planner reply has no message content", httpStatus, responseStatus };
        }
        return { content, usage, latencyMs: performance.now() - started, error: null, httpStatus, responseStatus };
    } catch {
        return { content: null, usage, latencyMs: performance.now() - started, error: "planner transport failed", httpStatus, responseStatus };
    }
}

/** Build only the restore wire shape; endpoint validation is owned by the runtime entry. */
export async function callRestorePlanner(
    fetch: FetchLike, apiKey: string, request: PlannerRequest, slot: string, endpoint: string, rejectRedirect = true,
): Promise<PlannerReply> {
    const body = {
        model: request.model,
        messages: [{ role: "system", content: request.instructions }, ...request.input.map(({ role, content }) => ({ role, content }))],
        max_tokens: request.max_output_tokens,
        temperature: request.temperature,
        top_p: request.top_p,
        chat_template_kwargs: { enable_thinking: false },
        response_format: { type: "json_schema", json_schema: {
            name: request.text.format.name, schema: request.text.format.schema, strict: request.text.format.strict,
        } },
        strata_prefix: request.strata_prefix,
        strata_session: { restore: slot },
        stream: false,
    };
    return callPlannerTransport({ fetch, apiKey, request, endpoint, body, rejectRedirect, decode: (value) => {
        const parsed = isObject(value) ? value : {};
        const choice = Array.isArray(parsed.choices) && isObject(parsed.choices[0]) ? parsed.choices[0] : {};
        const message = isObject(choice.message) ? choice.message : {};
        const session = isObject(parsed.session) ? parsed.session : {};
        const restored = isObject(session.restored) ? session.restored : {};
        return {
            payload: {
                model: parsed.model,
                status: choice.finish_reason === "stop" ? "completed" : choice.finish_reason === "length" ? "incomplete" : null,
                output: [{ type: "message", role: message.role, content: [{ type: "output_text", text: message.content }] }],
                usage: parsed.usage,
            },
            sessionConfirmed: normalizeTokenCount(restored.tokens) !== null,
        };
    } });
}
function reflectsSecret(value: unknown, secret: string): boolean {
    if (typeof value === "string") return value.includes(secret);
    if (Array.isArray(value)) return value.some((item) => reflectsSecret(item, secret));
    if (isObject(value)) return Object.entries(value).some(([key, item]) => key.includes(secret) || reflectsSecret(item, secret));
    return false;
}
function redactPlannerOutput(content: string, secret: string | null): string {
    return redactForLog(content, secret).replace(/\bBearer\s+[^\s,;"']+/gi, "Bearer [redacted]");
}
function assertNoSecret(content: string, secret: string | null): void {
    if (secret === null || secret === "") return;
    if (content.includes(secret)) fail(KEY_REFLECTION_ERROR);
    let parsed: unknown;
    try { parsed = JSON.parse(content); } catch { return; }
    if (reflectsSecret(parsed, secret)) fail(KEY_REFLECTION_ERROR);
}
const PLANNER_ERROR_CODES = new Set([
    "planner transport failed", "planner reply envelope is not JSON", "planner reply came from an unexpected model",
    "planner reply did not finish normally", "planner reply has no message content", "planner session operation failed",
]);
function fixedPlannerError(error: string | null): string {
    if (error !== null && PLANNER_ERROR_CODES.has(error)) return error;
    return "planner reply is unusable";
}
function normalizeTokenCount(value: unknown): number | null {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function normalizePlannerUsage(usage: unknown): Record<string, number> | null {
    if (!isObject(usage)) return null;
    const picked: Record<string, number> = {};
    const take = (key: string, value: unknown): void => {
        const count = normalizeTokenCount(value);
        if (count !== null) picked[key] = count;
    };
    take("prompt_tokens", usage.input_tokens ?? usage.prompt_tokens);
    take("completion_tokens", usage.output_tokens ?? usage.completion_tokens);
    take("total_tokens", usage.total_tokens);
    const details = usage.input_tokens_details ?? usage.prompt_tokens_details;
    if (isObject(details)) take("cached_tokens", details.cached_tokens);
    return Object.keys(picked).length ? picked : null;
}
function plannerErrorCode(error: unknown): string {
    return error instanceof PlanError || messageOf(error) === KEY_REFLECTION_ERROR
        ? messageOf(error) : "planner output failed the plan contract";
}

/** Validate each request before deciding whether a bounded correction is safe. */
export async function callPlannerWithRepair(
    request: PlannerRequest,
    context: WikiPlannerContext,
    planner: PlannerCall,
    secret: string | null,
    repairPrompt: string,
    requireHybrid = false,
    retryAllowed = true,
): Promise<PlanValidation> {
    const attempts: PlannerAttempt[] = [];
    let repairError: string | null = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
        const current = repairError === null ? request : {
            ...request,
            input: [...request.input, {
                type: "message" as const,
                role: "user" as const,
                content: repairPrompt.replace("{error}", () => repairError!),
            }],
        };
        let reply: PlannerReply | null = null;
        let groups: QueryGroup[] | null = null;
        let embedding_queries: string[] | null = null;
        let error: string | null = null;
        let correctable: string | null = null;
        try {
            reply = await planner(current);
            if (reply.content !== null) assertNoSecret(reply.content, secret);
            if (process.env.MAGIC_CONTEXT_SEARCH_TRACE === "1") {
                const output = reply.error === null ? reply.content ?? undefined : incompleteTraceOutput.get(reply);
                if (output !== undefined) {
                    try {
                        assertNoSecret(output, secret);
                        log("wiki_recall.output", { output: redactPlannerOutput(output, secret), attempt });
                    } catch {
                        // Keep incomplete-response repair unchanged if its text reflects a key.
                    }
                }
            }
            if (reply.content === null || reply.error !== null) failPlan(fixedPlannerError(reply.error));
            const parsed = parsePlannerPlan(reply.content, context);
            groups = parsed.groups;
            if (parsed.embedding_queries === undefined) failPlan("planner output is missing field: embedding_queries");
            embedding_queries = parsed.embedding_queries;
            if (groups.some((group) => group.mode === "multiGrep_literal" && group.core_keywords === undefined)) {
                failPlan("planner literal group is missing field: core_keywords");
            }
            if (requireHybrid && !groups.some((group) => group.mode === "multiGrep_literal")) {
                failPlan("planner output must include a literal group");
            }
            if (requireHybrid && groups.some((group) => group.mode === "multiGrep_literal" && group.must_keywords.length > 0)) {
                failPlan("planner literal group must have empty must_keywords");
            }
        } catch (caught) {
            groups = null;
            embedding_queries = null;
            error = plannerErrorCode(caught);
            const status = reply?.httpStatus ?? null;
            const successfulHttp = status !== null && status >= 200 && status < 300;
            const message = safeTransportField(reply?.errorMessage, secret, 1000);
            if (error === KEY_REFLECTION_ERROR) {
                correctable = null;
            } else if (reply?.error === "planner transport failed" && status === 502 &&
                message?.startsWith("model output failed the JSON Schema")) {
                const objectError = "model output failed the JSON Schema at /: the answer is not a JSON object";
                const pointer = /^model output failed the JSON Schema at (\/[A-Za-z0-9_/-]{0,80})(?::|$)/.exec(message);
                correctable = message.startsWith(objectError)
                    ? objectError
                    : pointer
                      ? `model output failed the JSON Schema at ${pointer[1]}`
                      : "model output failed the JSON Schema";
            } else if (successfulHttp && reply?.error === "planner reply envelope is not JSON") {
                correctable = error;
            } else if (successfulHttp && reply?.content === null &&
                (reply.error === "planner reply has no message content" || reply.error === null) &&
                reply.responseStatus === "completed") {
                correctable = "planner reply has no message content";
            } else if (successfulHttp && reply?.error === "planner reply did not finish normally" &&
                reply.responseStatus === "incomplete") {
                correctable = error;
            } else if ((status === null || successfulHttp) && reply?.error === null && reply.content !== null &&
                (reply.responseStatus == null || reply.responseStatus === "completed") && caught instanceof PlanError) {
                correctable = error;
            }
        }
        const content = error === KEY_REFLECTION_ERROR || reply?.content == null
            ? null : redactPlannerOutput(reply.content, secret);
        const row: PlannerAttempt = {
            attempt,
            plannerValid: groups !== null,
            error,
            output: content,
            usage: reply === null ? null : normalizePlannerUsage(reply.usage),
            latencyMs: reply?.latencyMs ?? null,
            httpStatus: reply?.httpStatus ?? null,
            errorType: safeTransportField(reply?.errorType, secret, 160),
            errorMessage: safeTransportField(reply?.errorMessage, secret, 1000),
            responseStatus: knownResponseStatus(reply?.responseStatus),
        };
        attempts.push(row);
        if (groups !== null || correctable === null || attempt === 3 || !retryAllowed) {
            return {
                valid: row.plannerValid, groups, embedding_queries, error: row.error, content: row.output,
                usage: row.usage, latencyMs: row.latencyMs, httpStatus: row.httpStatus, errorType: row.errorType,
                errorMessage: row.errorMessage, responseStatus: row.responseStatus,
                firstPassValid: attempts[0]!.plannerValid, retryCount: attempts.length - 1,
                totalAttempts: attempts.length, attempts,
            };
        }
        repairError = correctable;
    }
    throw new Error("unreachable planner attempt limit");
}

export type WikiHybridPlannerOptions = {
    query: string;
    prompt: string;
    schema: PlannerSchema;
    repairPrompt: string;
    /** The complete, verbatim ontology sent to the model. */
    ontology: string;
    /** IDs from the corresponding complete ontology, used for scope validation. */
    context: WikiPlannerContext;
    baseUrl: string;
    slot: string;
    apiKey: string;
    fetch: FetchLike;
};
export type WikiHybridPlannerResult =
    | { valid: true; plan: WikiHybridPlan; validation: PlanValidation }
    | { valid: false; plan: null; validation: PlanValidation };

/** One read-only restore; caller supplies the exact reviewed resources. */
export async function planWikiHybrid(options: WikiHybridPlannerOptions): Promise<WikiHybridPlannerResult> {
    if (typeof options.query !== "string" || !options.query.trim()) fail("Wiki query must be nonblank");
    if (typeof options.ontology !== "string" || !options.ontology.trim() ||
        typeof options.prompt !== "string" || !options.prompt.trim() ||
        typeof options.repairPrompt !== "string" || !options.repairPrompt.trim() || !isObject(options.schema)) {
        fail("Wiki planner resources are required");
    }
    if (typeof options.slot !== "string" || !options.slot.trim() || options.slot.trim() !== options.slot ||
        options.slot === "." || options.slot === ".." || /[\\/]/.test(options.slot)) {
        fail("Wiki planner restore slot must be a trimmed filename");
    }
    if (typeof options.apiKey !== "string" || !options.apiKey || /[\r\n]/.test(options.apiKey) || typeof options.fetch !== "function") {
        fail("Strata planner requires fetch and API key");
    }
    const origin = typeof options.baseUrl === "string"
        ? /^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?\/?$/.exec(options.baseUrl)
        : null;
    if (!origin || (origin[1] && Number(origin[1]) > 65535)) fail("Strata planner requires a loopback origin");
    const endpoint = `${options.baseUrl.replace(/\/$/, "")}/v1/chat/completions`;
    const validation = await callPlannerWithRepair(
        plannerRequest(options.query, options.ontology, options.prompt, options.schema),
        options.context,
        (request) => callRestorePlanner(options.fetch, options.apiKey, request, options.slot, endpoint),
        options.apiKey,
        options.repairPrompt,
        true,
    );
    if (!validation.valid || validation.groups === null || validation.embedding_queries === null) {
        return { valid: false, plan: null, validation };
    }
    return { valid: true, plan: { queries: validation.groups, embedding_queries: validation.embedding_queries }, validation };
}
