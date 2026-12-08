import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { executeRun, fineRequest, prepareFrozen, type Corpus, type QueryId } from '../../run.ts';
import { CHAT_URL, DEFAULT_MODEL, MAX_OUTPUT_TOKENS, REQUEST_TIMEOUT_MS, TEMPERATURE } from '../../../pi-wiki-recall/slice-select.ts';

// This wrapper selects only the tested run/root seam; it never constructs or modifies prompts.
const root = import.meta.dir;
const batch = basename(root).replace(/^numbered-/, '');
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const common = { fine: 'a7dc5169ede0bf8ad3929d13d97e9c00410726320500a6fb28e19785cefefb5f', block: '456ea13c2c020cbf6ad6c8f094cef6ed8a641285adfe9b82aaac831bfffbb40d', system: '76b5e84b625aaa09c6fc7a96cb6668571ca248ad2a50fc7d9a81de67bcb8b850' };
const cases = [
  { corpus: 'crw', id: 'crw01', expected: ['356a485fc73c0abaec010e75e1196310477b50ffc7a284478639c74c81bb38fb', '5578ca96345db7d16d9480ea0383b77d657466025259567f776295906110e99b', '6442a525059fdc4a5071697f742d225671bc1a42313d94fcae6d4cef3929c0c7', 'c614dec45b2dd36776b96ed1793baaeb1c449f6269c9a73c5cef70324d3307ed', '2135855727941469137dc91031dd4ee0dad326d2ba2b4a2618749621f062a375', '84137b18ce2b5dea1219e35543f6823238cd2f0e5d234ad58aea2c11adfb75c9', 53630] },
  { corpus: 'llama.cpp', id: 'll01', expected: ['be81d6e38c7d843794c5cbe2cc4285ed6a3a48f11ac1f84302586099a9138238', '92684118adb5b9affad8d2ca4a077e4e2117e8c5374885fbe8ff9dc50c8beb86', 'bb868866bc84480b7f1893ff6abb11e0bef935a741eb80c365640a9446ebdd10', '4f2cb1c5b2bd81a6f518ef16a902489a6027747998534176b4e9fd432b5b55e0', '918882e90183269c9c0cfc94561f954e54b444a5abb4a093f70f11d44adcd5b2', 'dee744774819442564943660b069ef43745f1b32d819e4c1c98707dbeb44cb87', 85054] },
  { corpus: 'magic-context', id: 'mc01', expected: ['42c1056f72c48c37210fa5f3cb6adf3ac74c4dbc5b3798bb3f4af8b56e5f350f', 'd926af8f99feabc80c5bcc775c58d3cf9803983a13a35efba5fcb711c53fa9bf', 'edc7f9ba796faa48e3590cdb8eaac5c5296458fd2b0de1c3de98fb5d530618c2', '9767c1ed4802894c0b1cd5f31d418f1bdacc28d37d24885ad640a58deff9dd76', 'ce8f124a3147a5cbd904d172813624e5a30649f56a40bcab0a3262c0a2c14c8f', '983ffa345ccf2e0175b11562f1bc6ad0853f5788144b1c3359a64fbe1018e54d', 99527] },
] as const;
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function prepare(item: typeof cases[number]) {
  const prepared = prepareFrozen(item.corpus as Corpus);
  const request = fineRequest(prepared, item.id as QueryId);
  const d = prepared.inputDigests;
  const actual = [d['topic.json'], d['queries.json'], d['source-manifest.json'], d['gold-blocks.json'], prepared.blockMapSha256, sha(request.user), Buffer.byteLength(request.user)];
  check(JSON.stringify(actual) === JSON.stringify(item.expected), `${item.id}: frozen input or first request digest mismatch`);
  check(d['fine-prompt'] === common.fine && d['block-prompt'] === common.block && sha(request.system) === common.system, `${item.id}: prompt digest mismatch`);
  return { prepared, digest: { corpus: item.corpus, queryId: item.id, inputs: d, blockMapSha256: prepared.blockMapSha256,
    firstSystemSha256: sha(request.system), firstUserSha256: sha(request.user), firstUserBytes: Buffer.byteLength(request.user),
    sources: prepared.sources.map(({ path, sha256, bytes }) => ({ path, sha256, bytes })) } };
}
function jsonFile(path: string, data: unknown) { writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
const preflightPath = join(root, 'preflight.json');
const action = process.argv[2];
if (action === 'preflight') {
  check(!existsSync(preflightPath), 'preflight artifact already exists');
  const checked = cases.map(prepare);
  jsonFile(preflightPath, { checkedAt: new Date().toISOString(), origin: '/home/g0/ttt/测试数据/报告/scout-20261125-5c74-held-out-wiki-comparison-wiki.md',
    sourceCount: checked.reduce((n, x) => n + x.digest.sources.length, 0),
    harnessSha256: sha(readFileSync(join(root, '../../run.ts'))), helperSha256: sha(readFileSync(join(root, '../../../pi-wiki-recall/slice-select.ts'))),
    runnerSha256: sha(readFileSync(import.meta.path)), cases: checked.map((x) => x.digest) });
  console.log('preflight: 3 frozen cases, 20 source files and both prompts matched; no inference or counting');
} else if (action === 'run') {
  const item = cases.find((entry) => entry.id === process.argv[3]);
  check(item, 'unknown or missing case id');
  check(existsSync(preflightPath), 'preflight artifact missing');
  const originalPreflight = JSON.parse(readFileSync(preflightPath, 'utf8'));
  check(originalPreflight.harnessSha256 === sha(readFileSync(join(root, '../../run.ts'))) &&
    originalPreflight.helperSha256 === sha(readFileSync(join(root, '../../../pi-wiki-recall/slice-select.ts'))) &&
    originalPreflight.runnerSha256 === sha(readFileSync(import.meta.path)), 'runner or harness changed after preflight');
  const { prepared, digest } = prepare(item);
  check(JSON.stringify(originalPreflight.cases.find((entry: any) => entry.queryId === item.id)) === JSON.stringify(digest), 'current inputs changed since preflight');
  const apiKey = process.env.STRATA_API_KEY;
  check(apiKey && apiKey.length > 0, 'credential unavailable');
  const runId = `${item.id}-${batch}`;
  const dir = join(root, 'records', runId);
  check(!existsSync(dir), 'attempt already exists; refusing retry');
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) === CHAT_URL) {
      check(calls < 2 && typeof init?.body === 'string', 'unexpected chat attempt');
      const stage = calls++ === 0 ? 'fine' : 'block';
      const wire = init.body;
      const body = JSON.parse(wire);
      check(body.model === DEFAULT_MODEL && body.temperature === TEMPERATURE && body.max_tokens === MAX_OUTPUT_TOKENS && body.stream === false,
        'wire settings mismatch');
      writeFileSync(join(dir, `${stage}-wire.json`), wire, { flag: 'wx', mode: 0o600 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    const result = await executeRun(prepared, item.id as QueryId, { runId, root, dryRun: false, apiKey });
    const record = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
    const stageSummary = (s: any, name: string) => ({ status: s.status, error: s.error, httpStatus: s.httpStatus,
      responseModel: s.responseModel, finishReason: s.finishReason, usage: s.usage,
      wireSha256: existsSync(join(dir, `${name}-wire.json`)) ? sha(readFileSync(join(dir, `${name}-wire.json`))) : null,
      responseSha256: s.responseSha256 });
    const summary = { corpus: item.corpus, queryId: item.id, runId, status: result.status, error: record.error,
      chatAttempts: calls, fine: stageSummary(record.fine, 'fine'), block: stageSummary(record.block, 'block') };
    jsonFile(join(dir, 'attempt-summary.json'), summary);
    console.log(JSON.stringify(summary));
    if (result.status === 'error') {
      const s = record.fine.status === 'error' ? record.fine : record.block;
      if (s.httpStatus === null || s.httpStatus < 200 || s.httpStatus >= 300 || s.responseModel !== DEFAULT_MODEL) {
        console.log('STOP_SHARED_INFRASTRUCTURE_OR_MODEL');
        process.exitCode = 2;
      }
    }
  } finally { globalThis.fetch = originalFetch; }
} else {
  throw new Error('usage: bun runner.ts preflight | run <case-id>');
}
