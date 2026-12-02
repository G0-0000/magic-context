#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { checkStrataHealth, countTokens, COUNT_TOKENS_URL } from "./slice-select.ts";

const HERE = import.meta.dir;
const RUNS = "/home/g0/wiki-segmentation-tmp/runs";
const OUTPUT = "/home/g0/wiki-segmentation-tmp/single-layer-recall-pilot-01";
const MODEL = "qwen3.8-flash-next-nvfp4";
const CHAT_URL = "http://127.0.0.1:8080/v1/chat/completions";
const TIMEOUT_MS = 180_000;
const ARMS = ["keyword-only", "project-only", "category-only", "project+category"] as const;
export type Arm = (typeof ARMS)[number];
export type Split = "development" | "holdout";
export interface Paths { here: string; output: string; runs: string }
const DEFAULT_PATHS: Paths = { here: HERE, output: OUTPUT, runs: RUNS };

export interface Segment { byte_start: number; byte_end: number; text: string }
export interface Gold { source_path: string; byte_start: number; byte_end: number }
export interface Question { id: string; split: Split; case: string[]; query: string; noHit: boolean; gold: Gold[] }
export interface Project { id: string; name: string; status: string; category: string; evidence: string[] }
export interface Directory { projects: Project[]; categories: { id: string; description: string }[] }
export interface CorpusFile {
    project: string; source_path: string; commit: string; original: string; copy: string; sha256: string; bytes: number; sections: number;
}
export interface Selection { root: string; project: string; expected: number; fixes?: { root: string; expected: number }[] }
export interface Plan { projects: string[]; categories: string[]; keywords: string[]; identifiers: string[] }
export interface Hit extends Segment { source_path: string; coverage: number; identifierMatches: number }
interface Frozen {
    schemaVersion: 1; files: CorpusFile[]; questions: Question[]; directory: Directory;
    inputs: Record<string, string>; contexts: Record<string, string>;
}
export interface Incremental { tokens: number | null; error: string | null }
interface GrepMatch { relativePath: string; lineNumber: number }
interface Finder {
    multiGrep(options: { patterns: string[]; constraints: string; maxFileSize: number; maxMatchesPerFile: number; pageSize: number; smartCase: boolean; cursor: unknown }):
        { ok: true; value: { items: GrepMatch[]; nextCursor: unknown } } | { ok: false; error: string };
    waitForScan(ms: number): Promise<{ ok: true; value: boolean } | { ok: false; error: string }>;
    waitForIndexReady(ms: number): Promise<{ ok: true; value: boolean } | { ok: false; error: string }>;
    destroy(): void;
}

type Json = Record<string, unknown>;
const hash = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const unique = (values: string[]): string[] => [...new Set(values)];
function fail(message: string): never { throw new Error(message); }
function inside(root: string, child: string): string {
    const path = resolve(root, child);
    const rel = relative(root, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) fail(`unsafe path: ${child}`);
    return path;
}
function walk(root: string, folder = ""): string[] {
    return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
        const path = join(folder, entry.name);
        if (entry.isSymbolicLink()) fail(`unexpected symlink: ${join(root, path)}`);
        if (entry.isDirectory()) return walk(root, path);
        return entry.isFile() && path.endsWith(".md.jsonl") ? [path] : [];
    }).sort(compare);
}
function metadata(root: string): { folder: string; commit: string } {
    const value = readJson<{ folder: string; commit: string }>(join(root, "metadata.json"));
    if (!value.folder || value.folder.startsWith("/") || value.folder.split("/").some((p) => !p || p === "." || p === "..") || !/^[0-9a-f]{40}$/.test(value.commit)) fail(`invalid metadata: ${root}`);
    return value;
}
export function inferSource(folder: string, path: string): string {
    if (!path.endsWith(".md.jsonl") || path.startsWith("/") || path.split("/").some((p) => !p || p === "." || p === "..")) fail(`invalid JSONL relative path: ${path}`);
    return `${folder}/${path.slice(0, -6)}`;
}

export function selectCorpus(selections: Selection[]): CorpusFile[] {
    const files = new Map<string, CorpusFile>();
    for (const selection of selections) {
        const meta = metadata(selection.root);
        const paths = walk(selection.root);
        if (paths.length !== selection.expected) fail(`${selection.root}: expected ${selection.expected} document JSONL files, got ${paths.length}`);
        for (const path of paths) {
            const source = inferSource(meta.folder, path);
            if (files.has(source)) fail(`duplicate source before replacements: ${source}`);
            const original = inside(selection.root, path);
            const bytes = readFileSync(original);
            files.set(source, { project: selection.project, source_path: source, commit: meta.commit, original, copy: `${selection.project}/${path}`, sha256: hash(bytes), bytes: bytes.length, sections: parseRecords(bytes.toString("utf8"), original).length });
        }
        for (const fix of selection.fixes ?? []) {
            const fixMeta = metadata(fix.root);
            if (fixMeta.folder !== meta.folder || fixMeta.commit !== meta.commit) fail(`replacement metadata differs: ${fix.root}`);
            const paths = walk(fix.root);
            if (paths.length !== fix.expected) fail(`${fix.root}: expected ${fix.expected} replacement JSONL files, got ${paths.length}`);
            for (const path of paths) {
                const source = inferSource(meta.folder, path);
                const previous = files.get(source);
                if (!previous || previous.project !== selection.project || previous.copy !== `${selection.project}/${path}` || previous.original !== inside(selection.root, path)) fail(`replacement has no unique same-relative-path original: ${source}`);
                const original = inside(fix.root, path);
                const bytes = readFileSync(original);
                files.set(source, { ...previous, original, sha256: hash(bytes), bytes: bytes.length, sections: parseRecords(bytes.toString("utf8"), original).length });
            }
        }
    }
    return [...files.values()].sort((a, b) => compare(a.source_path, b.source_path));
}

export function parseRecords(contents: string, label: string): Segment[] {
    const lines = contents.split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (!lines.length) fail(`empty JSONL: ${label}`);
    let end = 0;
    return lines.map((line, index) => {
        let value: Segment;
        try { value = JSON.parse(line) as Segment; } catch { return fail(`invalid JSON record: ${label}:${index + 1}`); }
        if (!value || !Number.isSafeInteger(value.byte_start) || !Number.isSafeInteger(value.byte_end) || value.byte_start !== end || value.byte_end <= end || typeof value.text !== "string" || Buffer.byteLength(value.text) !== value.byte_end - value.byte_start) fail(`invalid record bounds or text: ${label}:${index + 1}`);
        end = value.byte_end;
        return value;
    });
}
export function loadRecord(path: string, lineNumber: number): Segment {
    if (!Number.isSafeInteger(lineNumber) || lineNumber < 1) fail(`invalid FFF line: ${path}:${lineNumber}`);
    const line = readFileSync(path, "utf8").split("\n")[lineNumber - 1];
    if (!line) fail(`FFF line does not exist: ${path}:${lineNumber}`);
    let value: Segment;
    try { value = JSON.parse(line) as Segment; } catch { return fail(`FFF line is not JSON: ${path}:${lineNumber}`); }
    if (!Number.isSafeInteger(value.byte_start) || !Number.isSafeInteger(value.byte_end) || value.byte_start < 0 || value.byte_end <= value.byte_start || typeof value.text !== "string" || Buffer.byteLength(value.text) !== value.byte_end - value.byte_start) fail(`FFF line has invalid segment: ${path}:${lineNumber}`);
    return value;
}
const STOP = new Set(["why", "what", "how", "when", "the", "and", "for", "with", "为什么", "为何", "如何", "什么", "哪些", "哪个", "怎样", "时候", "以及", "还是", "怎么", "是否", "可以", "之后", "之前"]);
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
export function extractQuestion(query: string): { terms: string[]; identifiers: string[] } {
    const candidates = query.match(/~?\/[A-Za-z0-9_.~\/@-]+|(?<![A-Za-z0-9_])\.[A-Za-z][\w.-]*|[A-Za-z0-9_]+(?:[./:-][A-Za-z0-9_-]+)*(?:=[A-Za-z0-9_.-]+)?/g) ?? [];
    const identifiers = unique(candidates.filter((v) => /[._/~:=]/.test(v) || /[a-z][A-Z]/.test(v) || /^[A-Z][A-Z0-9_]{2,}$/.test(v) || /[A-Za-z].*\d|\d.*[A-Za-z]/.test(v)));
    const words = [...segmenter.segment(query)].filter((s) => s.isWordLike && [...s.segment].length >= 2 && !STOP.has(s.segment.toLowerCase()) && !identifiers.some((id) => id !== s.segment && id.includes(s.segment))).map((s) => s.segment);
    return { identifiers, terms: unique([...identifiers, ...words]) };
}
export function validateQuestions(questions: Question[], files: CorpusFile[], records: Map<string, Segment[]>): void {
    const seen = new Set<string>();
    const sources = new Set(files.map((f) => f.source_path));
    for (const q of questions) {
        if (!q.id || seen.has(q.id) || !q.query || !["development", "holdout"].includes(q.split) || !Array.isArray(q.gold) || !Array.isArray(q.case) || typeof q.noHit !== "boolean") fail(`invalid question: ${q.id}`);
        seen.add(q.id);
        if (q.noHit !== (q.gold.length === 0)) fail(`${q.id}: noHit and gold disagree`);
        for (const gold of q.gold) {
            if (!sources.has(gold.source_path) || !records.get(gold.source_path)?.some((s) => s.byte_start === gold.byte_start && s.byte_end === gold.byte_end)) fail(`${q.id}: gold is not an exact selected section: ${JSON.stringify(gold)}`);
        }
        if (q.noHit) {
            const terms = extractQuestion(q.query).terms;
            if (!terms.length || [...records.values()].some((rows) => rows.some((r) => terms.some((t) => r.text.toLowerCase().includes(t.toLowerCase()))))) fail(`${q.id}: no-hit terms are empty or occur in the selected corpus`);
        }
    }
}
export function alignOriginal(questions: Question[], files: CorpusFile[], fixture: { queries: { id: string; query: string; gold: string[] }[] }, passages: { passages: { queryId: string; source: string; heading: string | null }[] }, records: Map<string, Segment[]>): { included: string[]; excluded: string[] } {
    const sources = new Set(files.map((f) => f.source_path));
    const included: string[] = [], excluded: string[] = [];
    for (const old of fixture.queries) {
        const gold = old.gold.map((s) => `${s}.md`);
        if (!gold.every((source) => sources.has(source))) { excluded.push(old.id); continue; }
        const question = questions.find((q) => q.id === old.id);
        if (!question || question.query !== old.query || gold.some((source) => !question.gold.some((g) => g.source_path === source))) fail(`${old.id}: original question or source mapping missing`);
        for (const passage of passages.passages.filter((p) => p.queryId === old.id)) {
            const segments = records.get(passage.source) ?? [];
            if (!question.gold.some((g) => g.source_path === passage.source && segments.some((s) => s.byte_start === g.byte_start && s.byte_end === g.byte_end && (passage.heading === null || s.text.includes(passage.heading))))) fail(`${old.id}: old gold heading is not in the manually anchored section`);
        }
        included.push(old.id);
    }
    return { included, excluded };
}

export function directoryContext(directory: Directory, arm: Arm): string {
    const value: { projects?: Project[]; categories?: Directory["categories"] } = {};
    if (arm === "project-only" || arm === "project+category") value.projects = directory.projects;
    if (arm === "category-only" || arm === "project+category") value.categories = directory.categories;
    return arm === "keyword-only" ? "" : JSON.stringify(value);
}
function contextsFor(directory: Directory): Record<string, string> {
    return Object.fromEntries(ARMS.filter((arm) => arm !== "keyword-only").map((arm) => [arm, directoryContext(directory, arm)]));
}
function membership(value: Directory): string {
    return JSON.stringify({ projects: value.projects.map(({ id, category }) => ({ id, category })), categories: value.categories.map(({ id }) => id) });
}
export function parsePlan(raw: string, directory: Directory, arm: Arm, question: string): Plan {
    let value: Json;
    try { value = JSON.parse(raw) as Json; } catch { return fail("planner output is not strict JSON"); }
    if (!value || Array.isArray(value) || typeof value !== "object" || Object.keys(value).sort().join(",") !== "categories,identifiers,keywords,projects") fail("planner output has invalid fields");
    const list = (field: string, max: number): string[] => {
        const items = value[field];
        if (!Array.isArray(items) || items.length > max || items.some((s) => typeof s !== "string" || !s || s.trim() !== s || s.length > 160 || /[\r\n\0]/.test(s)) || new Set(items).size !== items.length) fail(`invalid planner ${field}`);
        return items as string[];
    };
    const projects = list("projects", 2), categories = list("categories", 2), keywords = list("keywords", 8), identifiers = list("identifiers", 32);
    const allowProjects = arm === "project-only" || arm === "project+category" ? directory.projects.map((p) => p.id) : [];
    const allowCategories = arm === "category-only" || arm === "project+category" ? directory.categories.map((c) => c.id) : [];
    const protectedIdentifiers = extractQuestion(question).identifiers;
    if (projects.some((p) => !allowProjects.includes(p)) || categories.some((c) => !allowCategories.includes(c)) || identifiers.some((i) => !protectedIdentifiers.includes(i))) fail("planner returned unknown project, category or identifier");
    return { projects, categories, keywords, identifiers: unique([...protectedIdentifiers, ...identifiers]) };
}
export function baselinePlan(question: string): Plan {
    const extracted = extractQuestion(question);
    return { projects: [], categories: [], keywords: [], identifiers: extracted.identifiers };
}
export function searchTerms(question: string, plan: Plan): string[] {
    return unique([...extractQuestion(question).terms, ...plan.keywords, ...plan.identifiers]);
}
export function resolveScope(plan: Plan, directory: Directory, files: CorpusFile[]): Set<string> | null {
    const projects = plan.projects.length ? plan.projects : directory.projects.filter((p) => plan.categories.includes(p.category)).map((p) => p.id);
    if (!plan.projects.length && !plan.categories.length) return null;
    return new Set(files.filter((file) => projects.includes(file.project)).map((file) => file.source_path));
}
export function scoreSections(sections: (Segment & { source_path: string })[], terms: string[], identifiers: string[]): Hit[] {
    const distinct = unique(terms);
    return sections.map((section) => ({
        ...section,
        coverage: distinct.filter((term) => section.text.includes(term)).length,
        identifierMatches: unique(identifiers).filter((id) => section.text.includes(id)).length,
    })).filter((hit) => hit.coverage > 0).sort((a, b) => b.identifierMatches - a.identifierMatches || b.coverage - a.coverage || compare(a.source_path, b.source_path) || a.byte_start - b.byte_start || a.byte_end - b.byte_end).slice(0, 5);
}
export function scoreGold(question: Question, hits: Hit[], files: CorpusFile[], records: Map<string, Segment[]>): { recall: number | null; allGold: boolean; noHitCorrect: boolean | null; citationCorrect: boolean | null } {
    const matches = question.gold.filter((g) => hits.some((h) => h.source_path === g.source_path && h.byte_start === g.byte_start && h.byte_end === g.byte_end)).length;
    const sourceSet = new Set(files.map((f) => f.source_path));
    return {
        recall: question.noHit ? null : matches / question.gold.length,
        allGold: question.noHit ? hits.length === 0 : matches === question.gold.length,
        noHitCorrect: question.noHit ? hits.length === 0 : null,
        citationCorrect: hits.length === 0 ? null : hits.every((hit) => sourceSet.has(hit.source_path) && (records.get(hit.source_path) ?? []).some((record) => record.byte_start === hit.byte_start && record.byte_end === hit.byte_end && record.text === hit.text)),
    };
}
export async function scopedSearch<T>(scope: Set<string> | null, search: (scope: Set<string> | null) => Promise<T[]>): Promise<{ results: T[]; scopedCount: number | null; globalFallback: boolean }> {
    if (scope === null) return { results: await search(null), scopedCount: null, globalFallback: false };
    const scoped = await search(scope);
    if (scoped.length >= 5) return { results: scoped, scopedCount: scoped.length, globalFallback: false };
    return { results: await search(null), scopedCount: scoped.length, globalFallback: true };
}
export async function getPlan(question: string, directory: Directory, arm: Arm, planner: () => Promise<string>): Promise<{ plan: Plan; valid: boolean; error: string | null; raw: string | null }> {
    let raw: string | null = null;
    try {
        raw = await planner();
        return { plan: parsePlan(raw, directory, arm, question), valid: true, error: null, raw };
    } catch (error) {
        return { plan: baselinePlan(question), valid: false, error: error instanceof Error ? error.message : String(error), raw };
    }
}
function escapedLiteral(term: string): string { return JSON.stringify(term).slice(1, -1); }
export function findSections(finder: Finder, root: string, files: CorpusFile[], terms: string[], scope: Set<string> | null): (Segment & { source_path: string })[] {
    if (!terms.length) return [];
    const filesByCopy = new Map(files.map((file) => [file.copy, file]));
    const results = new Map<string, Segment & { source_path: string }>();
    const projects: (string | null)[] = scope === null ? [null] : unique(files.filter((file) => scope.has(file.source_path)).map((file) => file.project));
    for (const project of projects) {
        const seenCursors = new Set<string>();
        let cursor: unknown = null;
        do {
            const constraints = project === null ? "*.jsonl" : `/${project}/`;
            const page = finder.multiGrep({ patterns: unique(terms.map(escapedLiteral)), constraints, maxFileSize: Math.max(...files.map((f) => f.bytes), 1) + 1, maxMatchesPerFile: 0, pageSize: files.reduce((n, file) => n + file.sections, 0) + 1, smartCase: false, cursor });
            if (!page.ok) fail(`FFF multiGrep failed (${constraints}): ${page.error}`);
            for (const match of page.value.items) {
                const file = filesByCopy.get(match.relativePath);
                if (!file) continue;
                if (project !== null && file.project !== project) fail(`FFF scope constraint ${constraints} returned ${match.relativePath}`);
                if (scope !== null && !scope.has(file.source_path)) continue;
                const segment = loadRecord(inside(root, file.copy), match.lineNumber);
                if (!terms.some((term) => segment.text.includes(term))) continue;
                results.set(`${file.source_path}\0${segment.byte_start}\0${segment.byte_end}`, { ...segment, source_path: file.source_path });
            }
            cursor = page.value.nextCursor;
            if (cursor != null) {
                const key = JSON.stringify(cursor);
                if (seenCursors.has(key)) fail(`FFF repeated its cursor: ${key}`);
                seenCursors.add(key);
            }
        } while (cursor != null);
    }
    return [...results.values()];
}
export async function waitForFinder(finder: Finder): Promise<void> {
    try {
        const scan = await finder.waitForScan(30_000);
        if (!scan.ok || !scan.value) fail(`FFF scan not ready: ${scan.ok ? "timeout" : scan.error}`);
        const ready = await finder.waitForIndexReady(30_000);
        if (!ready.ok || !ready.value) fail(`FFF index not ready: ${ready.ok ? "timeout" : ready.error}`);
    } catch (error) { finder.destroy(); throw error; }
}
async function openFinder(root: string): Promise<Finder> {
    const { FileFinder } = await import("@ff-labs/fff-bun");
    const created = FileFinder.create({ basePath: root, aiMode: true, disableWatch: true });
    if (!created.ok) fail(`FFF create failed: ${created.error}`);
    const finder = created.value as unknown as Finder;
    await waitForFinder(finder);
    return finder;
}
export function preflight(finder: Finder, root: string, files: CorpusFile[]): void {
    const source = "agent/pi/responses-usage-zero-on-completed.md";
    const file = files.find((f) => f.source_path === source);
    if (!file) fail(`FFF preflight source missing: ${source}`);
    const records = parseRecords(readFileSync(inside(root, file.copy), "utf8"), file.copy);
    const probes = [
        { label: "Chinese", term: "结论先行", start: 0 },
        { label: "identifier", term: "finalizeResponse", start: 1969 },
        { label: "long escaped JSON", term: '"assistant"', start: 1969 },
    ];
    for (const probe of probes) {
        const expected = records.find((record) => record.byte_start === probe.start);
        if (!expected || !expected.text.includes(probe.term) || (probe.label === "long escaped JSON" && Buffer.byteLength(expected.text) < 4000)) fail(`FFF preflight fixture changed: ${probe.label} ${source}:${probe.start}`);
        const actual = findSections(finder, root, files, [probe.term], null);
        const found = actual.find((record) => record.source_path === source && record.byte_start === expected.byte_start);
        if (!found || found.byte_end !== expected.byte_end || found.text !== expected.text) fail(`FFF JSONL preflight failed (${probe.label}); expected complete ${file.copy} section ${expected.byte_start}-${expected.byte_end}, check *.jsonl search, escaping and line locations`);
        const expectedLocations = files.flatMap((item) => parseRecords(readFileSync(inside(root, item.copy), "utf8"), item.copy).filter((record) => record.text.includes(probe.term)).map((record) => `${item.source_path}:${record.byte_start}:${record.byte_end}`)).sort(compare);
        const actualLocations = actual.map((record) => `${record.source_path}:${record.byte_start}:${record.byte_end}`).sort(compare);
        if (JSON.stringify(actualLocations) !== JSON.stringify(expectedLocations)) fail(`FFF JSONL preflight incomplete (${probe.label}): expected ${expectedLocations.length} locations, received ${actualLocations.length}`);
    }
    for (const project of unique(files.map((item) => item.project))) {
        const selected = files.filter((item) => item.project === project);
        const expected = selected.flatMap((item) => parseRecords(readFileSync(inside(root, item.copy), "utf8"), item.copy).filter((record) => record.text.includes("usage")).map((record) => `${item.source_path}:${record.byte_start}:${record.byte_end}`)).sort(compare);
        const actual = findSections(finder, root, files, ["usage"], new Set(selected.map((item) => item.source_path))).map((record) => `${record.source_path}:${record.byte_start}:${record.byte_end}`).sort(compare);
        if (!expected.length || JSON.stringify(actual) !== JSON.stringify(expected)) fail(`FFF scoped JSONL preflight failed for /${project}/: expected ${expected.length} locations, received ${actual.length}`);
    }
}

function selections(runs: string): Selection[] {
    return [
        { root: join(runs, "pi-fabf2a19-01"), project: "pi", expected: 34 },
        { root: join(runs, "9router-fabf2a19-01"), project: "9router", expected: 98, fixes: [
            { root: join(runs, "9router-fabf2a19-heading-fix-01"), expected: 4 },
            { root: join(runs, "9router-fabf2a19-inline-fence-fix-02"), expected: 2 },
        ] },
    ];
}
function inputPaths(here: string): string[] {
    return ["single-layer-questions.json", "single-layer-directory.json", "single-layer-recall-planner.txt", "fixtures/queries.json", "fixtures/gold-passages.json", "records/ontology/PROJECT-CATALOG.md"].map((path) => join(here, path));
}
export function prepare(paths: Paths = DEFAULT_PATHS): void {
    if (existsSync(paths.output)) fail(`refusing to overwrite the frozen pilot: ${paths.output}`);
    const files = selectCorpus(selections(paths.runs));
    const questions = readJson<{ schemaVersion: number; questions: Question[] }>(join(paths.here, "single-layer-questions.json"));
    const directory = readJson<Directory>(join(paths.here, "single-layer-directory.json"));
    if (questions.schemaVersion !== 1 || questions.questions.length !== 12 || questions.questions.filter((q) => q.split === "development").length !== 8 || questions.questions.filter((q) => q.split === "holdout").length !== 4) fail("question contract requires 12 questions, split 8 development / 4 holdout");
    for (const label of ["exact-identifier", "synonym-terminology", "project-selection", "category-selection", "cross-scope", "no-hit"]) {
        if (!questions.questions.some((q) => q.split === "development" && q.case.includes(label))) fail(`development set lacks case: ${label}`);
    }
    if (directory.projects.map((p) => p.id).join(",") !== "pi,9router" || directory.categories.map((c) => c.id).join(",") !== "agents,models,inference,services,extensions") fail("directory IDs differ from the approved catalog");
    const records = new Map(files.map((file) => [file.source_path, parseRecords(readFileSync(file.original, "utf8"), file.original)]));
    validateQuestions(questions.questions, files, records);
    const alignment = alignOriginal(questions.questions, files, readJson(join(paths.here, "fixtures/queries.json")), readJson(join(paths.here, "fixtures/gold-passages.json")), records);
    const inputs = Object.fromEntries(inputPaths(paths.here).map((path) => [path, hash(readFileSync(path))]));
    const contexts = contextsFor(directory);
    const frozen: Frozen = { schemaVersion: 1, files, questions: questions.questions, directory, inputs, contexts };
    mkdirSync(paths.output);
    for (const file of files) {
        const target = inside(join(paths.output, "corpus"), file.copy);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(file.original, target);
        if (hash(readFileSync(target)) !== file.sha256) fail(`copy hash differs: ${file.original}`);
    }
    mkdirSync(join(paths.output, "directories"));
    for (const [arm, context] of Object.entries(contexts)) writeFileSync(join(paths.output, "directories", `${arm}.json`), context);
    writeFileSync(join(paths.output, "count-inputs.json"), json(Object.fromEntries(Object.entries(contexts).map(([arm, context]) => [arm, { endpoint: COUNT_TOKENS_URL, model: MODEL, messages: [{ role: "user", content: context }] }]))));
    writeFileSync(join(paths.output, "alignment.json"), json({ ...alignment, sourceMappings: questions.questions.map(({ id, split, noHit, gold }) => ({ id, split, noHit, gold })) }));
    for (const split of ["development", "holdout"] as const) writeFileSync(join(paths.output, `questions-${split}.json`), json(questions.questions.filter((q) => q.split === split)));
    writeFileSync(join(paths.output, "manifest.json"), json(frozen), { flag: "wx" });
    console.log(`frozen ${files.length} source files and 12 questions in ${paths.output}; no model or tokenizer called`);
}
function loadFrozen(paths: Paths): Frozen {
    const frozen = readJson<Frozen>(join(paths.output, "manifest.json"));
    if (frozen.schemaVersion !== 1) fail("unsupported frozen manifest");
    for (const [path, digest] of Object.entries(frozen.inputs)) {
        if (path === join(paths.here, "single-layer-directory.json") || path === join(paths.here, "single-layer-recall-planner.txt")) continue;
        if (hash(readFileSync(path)) !== digest) fail(`frozen input changed: ${path}`);
    }
    for (const file of frozen.files) {
        if (hash(readFileSync(file.original)) !== file.sha256 || hash(readFileSync(inside(join(paths.output, "corpus"), file.copy))) !== file.sha256) fail(`frozen corpus changed: ${file.source_path}`);
    }
    for (const [arm, context] of Object.entries(frozen.contexts)) if (readFileSync(join(paths.output, "directories", `${arm}.json`), "utf8") !== context) fail(`frozen directory changed: ${arm}`);
    return frozen;
}
export function verifiedQuestions(here: string, frozen: Frozen): Question[] {
    const path = join(here, "single-layer-questions.json");
    const expected = frozen.inputs[path];
    if (!expected) fail(`frozen manifest has no question digest for ${path}`);
    const bytes = readFileSync(path);
    if (hash(bytes) !== expected) fail(`frozen question file changed: ${path}`);
    const parsed = JSON.parse(bytes.toString("utf8")) as { schemaVersion?: unknown; questions?: unknown };
    if (parsed.schemaVersion !== frozen.schemaVersion || !Array.isArray(parsed.questions)) fail(`invalid frozen question file: ${path}`);
    if (JSON.stringify(parsed.questions) !== JSON.stringify(frozen.questions)) fail("manifest question snapshot differs from the frozen question file: split, question text or gold was edited");
    return parsed.questions as Question[];
}
export function corpusDigest(files: CorpusFile[]): string {
    return hash(JSON.stringify(files.map((file) => [file.source_path, file.sha256, file.bytes, file.sections])));
}
export function questionsDigest(questions: Question[]): string {
    return hash(JSON.stringify(questions));
}
function digestFile(path: string): string { return hash(readFileSync(path)); }
async function verifyFff(paths: Paths): Promise<void> {
    const frozen = loadFrozen(paths);
    const root = join(paths.output, "corpus");
    const finder = await openFinder(root);
    try { preflight(finder, root, frozen.files); console.log("FFF JSONL preflight passed: Chinese, identifier, long escaped record and complete line loading"); }
    finally { finder.destroy(); }
}
const USAGE_FIELDS = ["prompt_tokens", "completion_tokens", "total_tokens"] as const;
export function sanitizeUsage(usage: unknown): Record<string, number> | null {
    if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
    const picked: Record<string, number> = {};
    for (const field of USAGE_FIELDS) {
        const value = (usage as Record<string, unknown>)[field];
        if (typeof value === "number" && Number.isFinite(value)) picked[field] = value;
    }
    return Object.keys(picked).length ? picked : null;
}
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
function redactDecodedValue(value: unknown, secret: string | null): unknown {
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
const NON_JSON_DIAGNOSTIC = "[REDACTED_NON_JSON]";
function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
    try { return { ok: true, value: JSON.parse(text) as unknown }; } catch { return { ok: false }; }
}
function redactJson(text: string, secret: string | null, fallback: (text: string) => string): string {
    const parsed = parseJson(text);
    return parsed.ok ? JSON.stringify(redactDecodedValue(parsed.value, secret)) : fallback(text);
}
function redactText(text: string, secret: string | null): string {
    return redactJson(text, secret, (value) => redactPlainText(value, secret));
}
function redactMessageContents(original: unknown, redacted: unknown, secret: string | null): unknown {
    if (!original || typeof original !== "object" || Array.isArray(original)) return redacted;
    if (!redacted || typeof redacted !== "object" || Array.isArray(redacted)) return redacted;
    const choices = (original as Record<string, unknown>).choices;
    const target = (redacted as Record<string, unknown>).choices;
    if (!Array.isArray(choices) || !Array.isArray(target)) return redacted;
    choices.forEach((choice, index) => {
        const message = choice && typeof choice === "object" ? (choice as Record<string, unknown>).message : null;
        const content = message && typeof message === "object" ? (message as Record<string, unknown>).content : null;
        const copy = target[index];
        const copyMessage = copy && typeof copy === "object" ? (copy as Record<string, unknown>).message : null;
        if (typeof content === "string" && copyMessage && typeof copyMessage === "object") (copyMessage as Record<string, unknown>).content = redactDiagnostic(content, secret);
    });
    return redacted;
}
function redactDiagnostic(text: string, secret: string | null): string {
    const parsed = parseJson(text);
    return parsed.ok ? JSON.stringify(redactMessageContents(parsed.value, redactDecodedValue(parsed.value, secret), secret)) : NON_JSON_DIAGNOSTIC;
}
export function redactForLog(text: string, secret: string | null): string {
    return redactText(text, secret);
}
export interface PlannerRequest { model: string; messages: { role: string; content: string }[]; temperature: number; max_tokens: number; stream: boolean }
export interface PlannerReply { content: string | null; rawResponse: string | null; usage: unknown; latencyMs: number | null; error: string | null }
export type PlannerCall = (arm: Arm, question: Question, request: PlannerRequest) => Promise<PlannerReply>;
export function plannerRequest(prompt: string, question: string, context: string): PlannerRequest {
    return {
        model: MODEL,
        messages: [
            { role: "system", content: prompt },
            { role: "user", content: JSON.stringify({ question, directory: JSON.parse(context) }) },
        ],
        temperature: 0, max_tokens: 256, stream: false,
    };
}
interface RunRow {
    question: Question; arm: Arm; prompt: string | null; request: unknown; rawResponse: string | null; rawPlan: string | null;
    parsedPlan: Plan | null; plannerValid: boolean | null; plannerError: string | null; baselineFallback: boolean;
    scope: string[] | null; goldInScope: boolean | null; scopedCount: number | null; globalFallback: boolean;
    results: Hit[]; usage: Record<string, number> | null; modelLatencyMs: number | null; totalLatencyMs: number;
    identifiers: string[]; identifiersOmittedByModel: string[] | null; identifiersPreserved: boolean; score: ReturnType<typeof scoreGold>;
}
export interface ExecutionInput {
    questions: Question[]; arms: Arm[]; directory: Directory; contexts: Record<string, string>; prompt: string;
    files: CorpusFile[]; root: string; finder: Finder; planner: PlannerCall;
}
export async function executeArms(input: ExecutionInput): Promise<RunRow[]> {
    const rows: RunRow[] = [];
    for (const arm of input.arms) for (const question of input.questions) {
        const start = performance.now();
        const extracted = extractQuestion(question.query);
        let request: unknown = null, rawResponse: string | null = null, usage: Record<string, number> | null = null, modelLatencyMs: number | null = null;
        let parsed: Awaited<ReturnType<typeof getPlan>> | null = null;
        let modelIdentifiers: string[] | null = null;
        if (arm !== "keyword-only") {
            const context = input.contexts[arm];
            if (typeof context !== "string") fail(`no directory context for arm: ${arm}`);
            const body = plannerRequest(input.prompt, question.query, context);
            request = body;
            const reply = await input.planner(arm, question, body);
            rawResponse = reply.rawResponse;
            usage = sanitizeUsage(reply.usage);
            modelLatencyMs = reply.latencyMs;
            parsed = await getPlan(question.query, input.directory, arm, async () => {
                if (reply.content === null) throw new Error(reply.error ?? "planner failed");
                return reply.content;
            });
            modelIdentifiers = parsed.valid ? (JSON.parse(parsed.raw!) as Plan).identifiers : null;
        }
        const plan = parsed?.plan ?? baselinePlan(question.query);
        const scope = resolveScope(plan, input.directory, input.files);
        const terms = searchTerms(question.query, plan);
        const result = await scopedSearch(scope, async (selected) => scoreSections(findSections(input.finder, input.root, input.files, terms, selected), terms, plan.identifiers));
        const citationRecords = new Map(result.results.map((hit) => {
            const file = input.files.find((item) => item.source_path === hit.source_path)!;
            return [hit.source_path, parseRecords(readFileSync(inside(input.root, file.copy), "utf8"), file.copy)] as const;
        }));
        const row: RunRow = {
            question, arm, prompt: arm === "keyword-only" ? null : input.prompt, request, rawResponse, rawPlan: parsed?.raw ?? null,
            parsedPlan: parsed?.plan ?? null, plannerValid: parsed?.valid ?? null, plannerError: parsed?.error ?? null, baselineFallback: parsed !== null && !parsed.valid,
            scope: scope === null ? null : [...scope].sort(compare), goldInScope: scope === null || question.noHit ? null : question.gold.every((g) => scope.has(g.source_path)),
            scopedCount: result.scopedCount, globalFallback: result.globalFallback, results: result.results, usage, modelLatencyMs, totalLatencyMs: performance.now() - start,
            identifiers: extracted.identifiers, identifiersOmittedByModel: modelIdentifiers === null ? null : extracted.identifiers.filter((id) => !modelIdentifiers.includes(id)), identifiersPreserved: extracted.identifiers.every((id) => plan.identifiers.includes(id)), score: scoreGold(question, result.results, input.files, citationRecords),
        };
        rows.push(row);
    }
    return rows;
}

interface RunMetadata {
    split: Split; model: string; endpoint: string; countEndpoint: string; countMethod: string;
    tuning: boolean; developmentRun: string | null; selectedArm: Arm | null;
    directoryEstimates: Record<string, number>; directoryIncrementals: Record<string, Incremental>;
    resources: Record<string, string>; corpusSha256: string; questionsSha256: string;
    startedAt: string; manifestSha256: string;
}
export interface RunOptions { tuning: boolean; development: string | null; arm: Arm | null }
export interface RunDeps {
    fetch: typeof fetch;
    openFinder: (root: string) => Promise<Finder>;
    countTokens: (apiKey: string, model: string, text: string, system?: string) => Promise<number>;
    checkHealth: (apiKey: string, model: string) => Promise<void>;
    preflight: (finder: Finder, root: string, files: CorpusFile[]) => void;
}
const DEFAULT_DEPS: RunDeps = {
    fetch: (input, init) => fetch(input, init),
    openFinder: (root) => openFinder(root),
    countTokens: (apiKey, model, text, system) => countTokens(apiKey, model, text, system),
    checkHealth: (apiKey, model) => checkStrataHealth(apiKey, model),
    preflight: (finder, root, files) => preflight(finder, root, files),
};
export function parseRunOptions(split: Split, args: string[]): RunOptions {
    let tuning = false, development: string | null = null, arm: Arm | null = null;
    const seen = new Set<string>();
    for (const arg of args) {
        if (arg === "--tuning") {
            if (seen.has("tuning")) fail("duplicate --tuning");
            seen.add("tuning"); tuning = true; continue;
        }
        if (arg.startsWith("--development=")) {
            if (seen.has("development")) fail("duplicate --development");
            seen.add("development"); development = arg.slice("--development=".length);
            if (!development) fail("--development requires a run name");
            continue;
        }
        if (arg.startsWith("--arm=")) {
            if (seen.has("arm")) fail("duplicate --arm");
            seen.add("arm");
            const value = arg.slice("--arm=".length);
            if (value === "keyword-only" || !(ARMS as readonly string[]).includes(value)) fail(`--arm must be one of ${ARMS.filter((item) => item !== "keyword-only").join(", ")}`);
            arm = value as Arm;
            continue;
        }
        fail(`unexpected argument: ${arg}`);
    }
    if (split === "development") {
        if (development !== null || arm !== null) fail("development runs take only --tuning");
    } else {
        if (tuning) fail("holdout runs take no --tuning");
        if (!development || !arm) fail("holdout requires --development=<run-name> and --arm=<non-baseline arm>");
    }
    return { tuning, development, arm };
}
function developmentResources(paths: Paths, frozen: Frozen, tuning: boolean): { directory: Directory; contexts: Record<string, string>; prompt: string; tuning: boolean; developmentRun: null; arm: null } {
    const promptPath = join(paths.here, "single-layer-recall-planner.txt");
    const prompt = readFileSync(promptPath, "utf8");
    if (tuning) {
        const directory = readJson<Directory>(join(paths.here, "single-layer-directory.json"));
        return { directory, contexts: contextsFor(directory), prompt, tuning: true, developmentRun: null, arm: null };
    }
    const expected = frozen.inputs[promptPath];
    if (!expected || hash(prompt) !== expected) fail(`frozen planner prompt changed since prepare; use an explicit --tuning development round: ${promptPath}`);
    return { directory: frozen.directory, contexts: frozen.contexts, prompt, tuning: false, developmentRun: null, arm: null };
}
export function selectHoldout(frozen: Frozen, output: string, development: string, arm: Arm): { directory: Directory; contexts: Record<string, string>; prompt: string; tuning: false; developmentRun: string; arm: Arm } {
    if (arm === "keyword-only" || !(ARMS as readonly string[]).includes(arm)) fail(`holdout arm must be one of ${ARMS.filter((item) => item !== "keyword-only").join(", ")}`);
    if (!/^[A-Za-z0-9._-]+$/.test(development) || development === "." || development === "..") fail(`invalid development run name: ${development}`);
    const runDir = inside(join(output, "runs"), development);
    const metadataPath = join(runDir, "metadata.json");
    if (!existsSync(metadataPath)) fail(`no completed development run: ${development}`);
    const metadata = readJson<RunMetadata>(metadataPath);
    if (metadata.split !== "development") fail(`not a development run: ${development}`);
    if (metadata.model !== MODEL) fail(`development run used model ${metadata.model}, expected ${MODEL}`);
    const resultsPath = join(runDir, "results.json");
    if (!existsSync(resultsPath)) fail(`development run is incomplete: ${development}`);
    const results = readJson<{ split?: unknown; rows?: unknown }>(resultsPath);
    if (results.split !== "development" || !Array.isArray(results.rows) || results.rows.length === 0) fail(`development run is incomplete: ${development}`);
    const developmentQuestions = frozen.questions.filter((question) => question.split === "development");
    const expectedPairs = new Set(ARMS.flatMap((arm) => developmentQuestions.map((question) => `${arm}\0${question.id}`)));
    const seenPairs = new Set<string>();
    for (const row of results.rows as { arm?: unknown; question?: { id?: unknown } }[]) {
        const arm = row?.arm, id = row?.question?.id;
        if (typeof arm !== "string" || typeof id !== "string") fail(`development run has an unidentifiable result row: ${development}`);
        const pair = `${arm}\0${id}`;
        if (seenPairs.has(pair)) fail(`development run repeats a result pair: ${development} ${arm}/${id}`);
        if (!expectedPairs.has(pair)) fail(`development run has an unexpected result pair: ${development} ${arm}/${id}`);
        seenPairs.add(pair);
    }
    for (const pair of expectedPairs) {
        if (!seenPairs.has(pair)) fail(`development run is missing a result pair: ${development} ${pair.replace("\0", "/")}`);
    }
    if (!metadata.resources || typeof metadata.resources !== "object") fail(`development run has no saved resource digests: ${development}`);
    for (const name of ["directory.json", "contexts.json", "prompt.txt"] as const) {
        const expected = metadata.resources[name];
        if (typeof expected !== "string" || digestFile(join(runDir, name)) !== expected) fail(`saved development resource missing or changed: ${development}/${name}`);
    }
    if (metadata.corpusSha256 !== corpusDigest(frozen.files)) fail(`development run corpus differs from the frozen corpus: ${development}`);
    if (metadata.questionsSha256 !== questionsDigest(frozen.questions)) fail(`development run questions differ from the frozen questions: ${development}`);
    if (metadata.manifestSha256 !== digestFile(join(output, "manifest.json"))) fail(`development run manifest differs from the frozen manifest: ${development}`);
    const directory = readJson<Directory>(join(runDir, "directory.json"));
    if (membership(directory) !== membership(frozen.directory)) fail(`saved development directory changed catalog IDs or membership: ${development}`);
    const contexts = readJson<Record<string, string>>(join(runDir, "contexts.json"));
    for (const candidate of ARMS.filter((item) => item !== "keyword-only")) {
        if (contexts[candidate] !== directoryContext(directory, candidate)) fail(`saved development context differs from its directory: ${development}/${candidate}`);
    }
    const prompt = readFileSync(join(runDir, "prompt.txt"), "utf8");
    return { directory, contexts, prompt, tuning: false, developmentRun: development, arm };
}
async function measureEstimates(apiKey: string, arms: Arm[], contexts: Record<string, string>, deps: RunDeps): Promise<Record<string, number>> {
    const estimates: Record<string, number> = {};
    for (const arm of arms) {
        if (arm === "keyword-only") continue;
        const context = contexts[arm];
        if (typeof context !== "string") fail(`no directory context for arm: ${arm}`);
        estimates[arm] = await deps.countTokens(apiKey, MODEL, context);
    }
    return estimates;
}
const UNVERIFIED_INCREMENTAL = "unverified template: /v1/messages/count_tokens is not proven to match the /v1/chat/completions request template, so the actual directory incremental is not recorded";
function unverifiedIncrementals(arms: Arm[]): Record<string, Incremental> {
    return Object.fromEntries(arms.filter((arm) => arm !== "keyword-only").map((arm) => [arm, { tokens: null, error: UNVERIFIED_INCREMENTAL }]));
}
export async function run(paths: Paths, split: Split, options: RunOptions, deps: RunDeps = DEFAULT_DEPS): Promise<void> {
    const overallStart = performance.now();
    if (split === "holdout" && options.tuning) fail("holdout runs take no --tuning");
    if (split === "development" && (options.development !== null || options.arm !== null)) fail("development runs take no --development/--arm");
    const frozen = loadFrozen(paths);
    const questions = verifiedQuestions(paths.here, frozen);
    if (split === "holdout" && existsSync(join(paths.output, "holdout.claim"))) fail("holdout has already been attempted");
    const splitQuestions = questions.filter((q) => q.split === split);
    if (!splitQuestions.length) fail(`frozen question set has no ${split} questions`);
    const resources = split === "holdout"
        ? selectHoldout(frozen, paths.output, options.development!, options.arm!)
        : developmentResources(paths, frozen, options.tuning);
    if (membership(resources.directory) !== membership(frozen.directory)) fail("directory IDs or project/category membership differ from the approved catalog");
    for (const arm of ARMS.filter((item) => item !== "keyword-only")) {
        if (resources.contexts[arm] !== directoryContext(resources.directory, arm)) fail(`directory context differs from its directory: ${arm}`);
    }
    const arms: Arm[] = split === "holdout" ? ["keyword-only", resources.arm!] : [...ARMS];
    const apiKey = process.env.STRATA_API_KEY;
    if (!apiKey) fail("STRATA_API_KEY is required");
    const root = join(paths.output, "corpus");
    const finder = await deps.openFinder(root);
    try {
        deps.preflight(finder, root, frozen.files);
        await deps.checkHealth(apiKey, MODEL);
        const runName = `${split}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
        const runsDir = join(paths.output, "runs");
        mkdirSync(runsDir, { recursive: true });
        const runDir = join(runsDir, runName);
        mkdirSync(runDir);
        const diagnosticField = /^(?:rawResponse|rawPlan)$/;
        const sanitize = (value: unknown): string => JSON.stringify(value, (key, item) => typeof item === "string" ? (diagnosticField.test(key) ? redactDiagnostic(item, apiKey) : redactForLog(item, apiKey)) : item, 2);
        const save = (path: string, value: unknown): void => writeFileSync(path, `${sanitize(value)}\n`);
        const append = (path: string, value: unknown): void => appendFileSync(path, `${JSON.stringify(JSON.parse(sanitize(value)))}\n`);
        writeFileSync(join(runDir, "directory.json"), json(resources.directory));
        writeFileSync(join(runDir, "contexts.json"), json(resources.contexts));
        writeFileSync(join(runDir, "prompt.txt"), resources.prompt);
        const savedResources = Object.fromEntries((["directory.json", "contexts.json", "prompt.txt"] as const).map((name) => [name, digestFile(join(runDir, name))]));
        const directoryEstimates = await measureEstimates(apiKey, arms, resources.contexts, deps);
        const directoryIncrementals = unverifiedIncrementals(arms);
        const metadata: RunMetadata = {
            split, model: MODEL, endpoint: CHAT_URL, countEndpoint: COUNT_TOKENS_URL,
            countMethod: "estimate: count_tokens(directory as sole user message, including message overhead); directory incremental: always null because /v1/messages/count_tokens is not verified to use the /v1/chat/completions request template; provider usage from planner responses",
            tuning: resources.tuning, developmentRun: resources.developmentRun, selectedArm: resources.arm,
            directoryEstimates, directoryIncrementals, resources: savedResources,
            corpusSha256: corpusDigest(frozen.files), questionsSha256: questionsDigest(frozen.questions),
            startedAt: new Date().toISOString(), manifestSha256: digestFile(join(paths.output, "manifest.json")),
        };
        save(join(runDir, "metadata.json"), metadata);
        if (split === "holdout") writeFileSync(join(paths.output, "holdout.claim"), json({ developmentRun: resources.developmentRun, arm: resources.arm, startedAt: metadata.startedAt }), { flag: "wx" });
        const planner: PlannerCall = async (arm, question, request) => {
            const modelStart = performance.now();
            let rawResponse: string | null = null, replyUsage: unknown = null;
            append(join(runDir, "planning.jsonl"), { event: "request", questionId: question.id, arm, prompt: resources.prompt, request });
            let reply: PlannerReply;
            try {
                const response = await deps.fetch(CHAT_URL, { method: "POST", redirect: "error", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` }, body: JSON.stringify(request), signal: AbortSignal.timeout(TIMEOUT_MS) });
                rawResponse = await response.text();
                if (!response.ok) fail(`planner HTTP ${response.status}`);
                let payload: { model?: string; usage?: unknown; choices?: { finish_reason?: unknown; message?: { content?: unknown } }[] };
                try { payload = JSON.parse(rawResponse) as typeof payload; } catch { fail("planner response envelope is not JSON"); }
                replyUsage = payload.usage ?? null;
                if (payload.model !== MODEL) fail(`planner response model differs from ${MODEL}`);
                if (payload.choices?.[0]?.finish_reason !== "stop") fail("planner response did not finish normally");
                const content = payload.choices?.[0]?.message?.content;
                if (typeof content !== "string") fail("planner response has no message content");
                reply = { content, rawResponse, usage: replyUsage, latencyMs: performance.now() - modelStart, error: null };
            } catch (error) {
                reply = { content: null, rawResponse, usage: replyUsage, latencyMs: performance.now() - modelStart, error: error instanceof Error ? error.message : String(error) };
            }
            append(join(runDir, "planning.jsonl"), { event: "response", questionId: question.id, arm, rawResponse: reply.rawResponse, rawPlan: reply.content, transportOk: reply.error === null, error: reply.error, usage: sanitizeUsage(reply.usage), modelLatencyMs: reply.latencyMs });
            return reply;
        };
        const rows = await executeArms({ questions: splitQuestions, arms, directory: resources.directory, contexts: resources.contexts, prompt: resources.prompt, files: frozen.files, root, finder, planner });
        save(join(runDir, "results.json"), { split, selectedArm: resources.arm, developmentRun: resources.developmentRun, directoryEstimates, directoryIncrementals, totalLatencyMs: performance.now() - overallStart, rows });
        writeFileSync(join(paths.output, `latest-${split}.txt`), `${runName}\n`);
        console.log(`saved ${rows.length} arm/question records to ${runDir}`);
    } finally { finder.destroy(); }
}

function usageTotal(rows: RunRow[], key: "prompt_tokens" | "completion_tokens"): number | null {
    const values = rows.map((row) => row.usage?.[key]);
    return values.every((value) => typeof value === "number") ? (values as number[]).reduce((sum, value) => sum + value, 0) : null;
}
function rate(values: boolean[]): number | null { return values.length ? values.filter(Boolean).length / values.length : null; }
export function report(split: Split, paths: Paths = DEFAULT_PATHS): void {
    const name = readFileSync(join(paths.output, `latest-${split}.txt`), "utf8").trim();
    const runDir = inside(join(paths.output, "runs"), name);
    const result = readJson<{
        split: Split; selectedArm: Arm | null; developmentRun: string | null; totalLatencyMs: number; rows: RunRow[];
        directoryEstimates: Record<string, number>; directoryIncrementals: Record<string, Incremental>;
    }>(join(runDir, "results.json"));
    const arms = ARMS.filter((arm) => result.rows.some((row) => row.arm === arm));
    const table = arms.map((arm) => {
        const rows = result.rows.filter((row) => row.arm === arm);
        const positive = rows.filter((row) => !row.question.noHit);
        const scoped = rows.filter((row) => row.goldInScope !== null);
        const valid = rows.filter((row) => row.plannerValid !== null);
        const incremental = arm === "keyword-only" ? { tokens: 0, error: null } : result.directoryIncrementals[arm] ?? { tokens: null, error: "not recorded" };
        return {
            arm, questions: rows.length,
            directoryEstimateTokens: arm === "keyword-only" ? 0 : result.directoryEstimates[arm] ?? null,
            directoryIncrementalTokens: incremental.tokens,
            directoryIncrementalError: incremental.error,
            requestTokens: arm === "keyword-only" ? 0 : usageTotal(rows, "prompt_tokens"),
            outputTokens: arm === "keyword-only" ? 0 : usageTotal(rows, "completion_tokens"),
            modelLatencyMs: rows.reduce((sum, row) => sum + (row.modelLatencyMs ?? 0), 0),
            totalLatencyMs: rows.reduce((sum, row) => sum + row.totalLatencyMs, 0),
            jsonValidity: rate(valid.map((row) => row.plannerValid === true)),
            baselineFallbacks: rows.filter((row) => row.baselineFallback).length,
            goldSourceScopeCoverage: rate(scoped.map((row) => row.goldInScope === true)),
            sectionRecallAt5: positive.length ? positive.reduce((sum, row) => sum + (row.score.recall ?? 0), 0) / positive.length : null,
            allGoldAt5: rate(positive.map((row) => row.score.allGold)),
            noHitRate: rate(rows.map((row) => row.results.length === 0)),
            noHitCorrect: rate(rows.filter((row) => row.question.noHit).map((row) => row.score.noHitCorrect === true)),
            citationCorrect: rate(rows.filter((row) => row.score.citationCorrect !== null).map((row) => row.score.citationCorrect === true)),
            identifiersPreserved: rate(rows.map((row) => row.identifiersPreserved)),
            modelOmittedIdentifiers: rows.filter((row) => (row.identifiersOmittedByModel?.length ?? 0) > 0).length,
            scoped: rows.filter((row) => row.scopedCount !== null).length,
            globalFallbacks: rows.filter((row) => row.globalFallback).length,
        };
    });
    const manualReview = result.rows.filter((row) => !row.score.allGold).map((row) => ({
        question: row.question.id, arm: row.arm, goldInScope: row.goldInScope, baselineFallback: row.baselineFallback,
        globalFallback: row.globalFallback, errorClass: "manual review required: missing synonym, wrong project/category, over-specific keywords, hallucinated terms, or keyword-ranking failure",
    }));
    const artifact = {
        split, selectedArm: result.selectedArm, developmentRun: result.developmentRun, totalExperimentLatencyMs: result.totalLatencyMs, table, manualReview,
        directoryAccounting: {
            estimate: "count_tokens with the directory as the sole user message; includes standalone message overhead",
            incremental: "always null: /v1/messages/count_tokens is not verified to match the /v1/chat/completions request template, so the actual directory incremental is never claimed",
            providerUsage: "server prompt_tokens/completion_tokens from planner responses; kept separate and null when missing",
        },
        note: "Directory estimate, directory increment and provider usage are separate numbers; the increment is null unless its request template is verified, and null never means zero. No-hit queries are excluded from section recall.",
    };
    writeFileSync(join(runDir, "report.json"), json(artifact));
    const fmt = (value: number | null): string => value === null ? "—" : Number.isInteger(value) ? String(value) : value.toFixed(3);
    const missingIncremental = table.filter((row) => row.arm !== "keyword-only" && row.directoryIncrementalTokens === null);
    const lines = [
        `# Single-layer recall — ${split}`, "",
        "| arm | dir estimate | dir increment | request / output tokens | model / total ms | JSON valid | planner fallback | gold in scope | section recall@5 | all gold@5 | no-hit rate / correct | citations | IDs kept / omitted by model | scoped / global fallback |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
        ...table.map((r) => `| ${r.arm} | ${fmt(r.directoryEstimateTokens)} | ${fmt(r.directoryIncrementalTokens)} | ${fmt(r.requestTokens)} / ${fmt(r.outputTokens)} | ${fmt(r.modelLatencyMs)} / ${fmt(r.totalLatencyMs)} | ${fmt(r.jsonValidity)} | ${r.baselineFallbacks} | ${fmt(r.goldSourceScopeCoverage)} | ${fmt(r.sectionRecallAt5)} | ${fmt(r.allGoldAt5)} | ${fmt(r.noHitRate)} / ${fmt(r.noHitCorrect)} | ${fmt(r.citationCorrect)} | ${fmt(r.identifiersPreserved)} / ${r.modelOmittedIdentifiers} | ${r.scoped} / ${r.globalFallbacks} |`),
        "", `Total experiment latency: ${fmt(result.totalLatencyMs)} ms.`, artifact.note,
        ...missingIncremental.map((r) => `Directory increment unavailable for ${r.arm}: ${r.directoryIncrementalError ?? "unknown reason"}.`),
        "", "## Cases requiring manual error classification", "",
        ...(manualReview.length ? manualReview.map((r) => `- ${r.question} / ${r.arm}: goldInScope=${r.goldInScope}, plannerFallback=${r.baselineFallback}, globalFallback=${r.globalFallback}`) : ["None."]),
        "", "Full source paths, byte ranges and section texts are in results.json and questions.jsonl.", "",
    ];
    writeFileSync(join(runDir, "report.md"), lines.join("\n"));
    console.log(`saved ${join(runDir, "report.json")} and report.md`);
}
export async function main(argv: string[] = process.argv.slice(2), paths: Paths = DEFAULT_PATHS): Promise<void> {
    const [command, ...args] = argv;
    if (command === "prepare" && args.length === 0) return prepare(paths);
    if (command === "verify-fff" && args.length === 0) return verifyFff(paths);
    if (command === "run" && args[0] === "--split=development") return run(paths, "development", parseRunOptions("development", args.slice(1)));
    if (command === "run" && args[0] === "--split=holdout") return run(paths, "holdout", parseRunOptions("holdout", args.slice(1)));
    if (command === "report" && args.length === 1 && (args[0] === "--split=development" || args[0] === "--split=holdout")) {
        return report(args[0] === "--split=development" ? "development" : "holdout", paths);
    }
    fail("usage: single-layer-recall.ts prepare | verify-fff | run --split=development [--tuning] | run --split=holdout --development=<run-name> --arm=project-only|category-only|project+category | report --split=development|holdout");
}
if (import.meta.main) main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(redactForLog(message, process.env.STRATA_API_KEY ?? null));
    process.exitCode = 1;
});