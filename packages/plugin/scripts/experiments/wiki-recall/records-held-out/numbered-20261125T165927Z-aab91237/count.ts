import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { prepareFrozen, resolveFine, verifyResolvedRun, type Corpus, type QueryId } from '../../run.ts';
import { CHAT_URL, COUNT_TOKENS_URL, DEFAULT_MODEL, MAX_OUTPUT_TOKENS, TEMPERATURE, checkStrataHealth, countTokens } from '../../../pi-wiki-recall/slice-select.ts';

const root = import.meta.dir;
const batch = basename(root).replace(/^numbered-/, '');
const keywordRoot = join(root, '../keyword-20261125T125500Z-bf373957');
const sha = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');
const cases = [
  { corpus: 'crw', id: 'crw01', bytes: 8012, hash: 'cc1a46ef96c2953eec789c55fefae5b38ff3efaeff394bb347e936f45dbc72e8' },
  { corpus: 'llama.cpp', id: 'll01', bytes: 7880, hash: 'be9491815bae4cd74686dde9a40bd1e07266de89279fedb153e14db2ec59976c' },
  { corpus: 'magic-context', id: 'mc01', bytes: 7580, hash: '1c336379ce6965fd2d08f3b0b90a96dfeee527aabd4c37a6e77d412fd4b8cfb6' },
] as const;
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
function jsonFile(path: string, value: unknown) { writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
function fileInfo(path: string) { const bytes = readFileSync(path); return { bytes: bytes.length, sha256: sha(bytes) }; }
const credential = process.env.STRATA_API_KEY;
check(credential, 'credential unavailable');
check(!existsSync(join(root, 'validation.json')), 'validation already attempted; inspect artifacts rather than rerun');
const preflight = JSON.parse(readFileSync(join(root, 'preflight.json'), 'utf8'));
check(preflight.harnessSha256 === sha(readFileSync(join(root, '../../run.ts'))) && preflight.helperSha256 === sha(readFileSync(join(root, '../../../pi-wiki-recall/slice-select.ts'))), 'harness changed since preflight');
const validated: any[] = [];
const materials: { name: string; path: string; bytes: number; sha256: string }[] = [];
for (const c of cases) {
  const prepared = prepareFrozen(c.corpus as Corpus);
  const frozen = preflight.cases.find((item: any) => item.queryId === c.id);
  check(frozen && JSON.stringify(frozen.inputs) === JSON.stringify(prepared.inputDigests) && frozen.blockMapSha256 === prepared.blockMapSha256, `${c.id}: frozen inputs changed`);
  const runId = `${c.id}-${batch}`;
  const dir = join(root, 'records', runId);
  const r = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
  check(r.queryId === c.id && r.runId === runId && r.model === DEFAULT_MODEL && r.endpoint === CHAT_URL && r.temperature === TEMPERATURE && r.maxOutputTokens === MAX_OUTPUT_TOKENS &&
    JSON.stringify(r.inputDigests) === JSON.stringify(prepared.inputDigests) && r.blockMapSha256 === prepared.blockMapSha256, `${c.id}: record identity or settings mismatch`);
  const files: Record<string, unknown> = {};
  for (const stage of ['fine', 'block'] as const) {
    const value = r[stage];
    const path = (suffix: string) => join(dir, `${stage}-${suffix}`);
    if (value.status === 'pending') {
      check(!existsSync(path('wire.json')) && !existsSync(path('request.json')) && !existsSync(path('response.raw.json')), `${c.id}: pending stage has artifacts`);
      continue;
    }
    check(value.httpStatus === 200 && value.responseModel === DEFAULT_MODEL, `${c.id}: shared response failure or model mismatch`);
    const request = JSON.parse(readFileSync(path('request.json'), 'utf8'));
    const wireText = readFileSync(path('wire.json'), 'utf8');
    const wire = JSON.parse(wireText);
    check(wire.model === DEFAULT_MODEL && wire.temperature === TEMPERATURE && wire.max_tokens === MAX_OUTPUT_TOKENS && wire.stream === false &&
      JSON.stringify(wire.messages) === JSON.stringify([{ role: 'system', content: request.system }, { role: 'user', content: request.user }]), `${c.id}: exact wire/request mismatch`);
    const raw = JSON.parse(readFileSync(path('response.raw.json'), 'utf8'));
    const body = Buffer.from(raw.bodyBase64, 'base64');
    const decoded = JSON.parse(body.toString('utf8'));
    check(raw.httpStatus === value.httpStatus && raw.bodySha256 === sha(body) && value.responseSha256 === sha(body) && decoded.model === value.responseModel &&
      decoded.choices?.[0]?.finish_reason === value.finishReason && decoded.choices?.[0]?.message?.content === value.rawModelOutput, `${c.id}: raw response mismatch`);
    for (const name of [`${stage}-request.json`, `${stage}-wire.json`, `${stage}-response.raw.json`]) files[name] = fileInfo(join(dir, name));
  }
  if (r.status === 'resolved') {
    verifyResolvedRun(prepared, root, runId);
    for (const name of ['fine.md', 'grouped.md']) {
      const path = join(dir, name), info = fileInfo(path);
      files[name] = info;
      materials.push({ name: `${c.id}-${name.replace('.md', '')}`, path, ...info });
    }
  } else {
    check(r.fine.status === 'error' && r.block.status === 'pending' && !existsSync(join(dir, 'fine.md')) && !existsSync(join(dir, 'grouped.md')), `${c.id}: failed artifact state mismatch`);
    let rejection: string | null = null;
    try { resolveFine(prepared, c.id as QueryId, r.fine.rawModelOutput); } catch (error) { rejection = error instanceof Error ? error.message : 'unknown'; }
    check(rejection === r.fine.error, `${c.id}: rejection not reproducible`);
  }
  const keyword = join(keywordRoot, c.id, 'material.txt');
  const status = JSON.parse(readFileSync(join(keywordRoot, c.id, 'status.json'), 'utf8'));
  const actual = fileInfo(keyword);
  check(actual.bytes === c.bytes && actual.sha256 === c.hash && status.material.bytes === c.bytes && status.material.sha256 === c.hash,
    `${c.id}: saved keyword text does not match its recorded bytes/hash`);
  materials.push({ name: `${c.id}-keyword`, path: keyword, ...actual });
  validated.push({ id: c.id, runId, status: r.status, fine: r.fine.status, block: r.block.status, files, keyword: { path: keyword, ...actual } });
}
// Each file is counted as the helper's one user-message text, without added system/prompt.
jsonFile(join(root, 'validation.json'), { validatedAt: new Date().toISOString(), note: 'Resolved cases verified by the existing replay checker; failed selection rejection replayed offline; keyword stored bytes and SHA-256 checked against status and preflight values.', cases: validated });
await checkStrataHealth(credential, DEFAULT_MODEL);
const countsDir = join(root, 'counts');
mkdirSync(countsDir, { recursive: false, mode: 0o700 });
for (const material of materials) {
  const path = (suffix: string) => join(countsDir, `${material.name}-${suffix}.json`);
  const input = readFileSync(material.path);
  check(input.length === material.bytes && sha(input) === material.sha256, `${material.name}: material changed`);
  const text = input.toString('utf8');
  check(Buffer.from(text, 'utf8').equals(input), `${material.name}: invalid UTF-8`);
  jsonFile(path('attempt'), { startedAt: new Date().toISOString(), source: material.path, bytes: material.bytes, sha256: material.sha256,
    model: DEFAULT_MODEL, endpoint: COUNT_TOKENS_URL, packaging: 'one user message containing precisely the saved full text; no system' });
  let called = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    check(String(url) === COUNT_TOKENS_URL && called === 0 && typeof init?.body === 'string', 'unexpected count request');
    called++;
    const wire = init.body;
    const payload = JSON.parse(wire);
    check(Object.keys(payload).sort().join(',') === 'messages,model' && payload.model === DEFAULT_MODEL &&
      JSON.stringify(payload.messages) === JSON.stringify([{ role: 'user', content: text }]), 'counter packaging changed');
    jsonFile(path('wire'), { sha256: sha(wire), bytes: Buffer.byteLength(wire), packagingVerified: true });
    const response = await original(url, init);
    const body = Buffer.from(await response.clone().arrayBuffer());
    jsonFile(path('response.raw'), { httpStatus: response.status, bodyBase64: body.toString('base64'), bodySha256: sha(body) });
    return response;
  }) as typeof fetch;
  try {
    const tokens = await countTokens(credential, DEFAULT_MODEL, text);
    check(called === 1 && Number.isSafeInteger(tokens) && tokens >= 0, 'invalid count result');
    jsonFile(path('result'), { status: 'ok', tokens, source: material.path, bytes: material.bytes, sha256: material.sha256, finishedAt: new Date().toISOString() });
    console.log(JSON.stringify({ name: material.name, bytes: material.bytes, sha256: material.sha256, tokens }));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown count failure';
    jsonFile(path('result'), { status: 'error', error: message, tokens: null, finishedAt: new Date().toISOString() });
    console.log(JSON.stringify({ name: material.name, status: 'error', error: message, tokens: null }));
    process.exitCode = 2;
    break;
  } finally { globalThis.fetch = original; }
}
