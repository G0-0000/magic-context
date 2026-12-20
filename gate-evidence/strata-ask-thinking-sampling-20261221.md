# Strata Direct-Recall (`strata_ask`) Thinking & Sampling Benchmark (2026-12-21)

## Goal & Scope

Evaluate `memory.strata_ask` direct-recall calls against local Strata (`POST /v1/responses` with `strata_session: { restore: "mc-mem-v1.bin", splice: true }`, read-only — no `save`):

1. Compare `reasoning.effort: "none"` (non-thinking) vs `"low"` (low thinking) on answer quality, schema validity, and latency.
2. Investigate why `e1 [none]` failed `outcomeOf` validation (`not_object`), and check Strata's live `terminal/serve` capabilities for structured JSON output and LoRA.
3. Sweep sampling parameters for `Qwen3.8-Flash-Next` in non-thinking mode and verify whether per-request sampling overrides the server's thinking-mode `sampling` block.
4. Record post-change unit tests, `build:dists`, and a live smoke check (including run-to-run variance).

## Environment

- Workspace / production repo (same inode `471945408`): `/home/g0/magic-context/magic-context` (branch `g0-patched`, base `e919211277`).
- Strata service: `http://127.0.0.1:8080`, model `qwen3.8-flash-next-nvfp4` (`max_context: 204800`), live code under `/home/g0/strata/terminal/serve/` (`serve/` is a legacy directory per SOP).
- Strata server config (`/home/g0/strata/strata-nvfp4-flashnext.json`):
  - `"effort_position": "end"`, `"reasoning_effort": "low"`, `"reasoning_budget_tokens": 4096`.
  - `"sampling"`: `{ "temperature": 1.0, "top_p": 0.95, "top_k": 20, "min_p": 0.0, "presence_penalty": 0.0, "repetition_penalty": 1.0 }` (thinking-mode defaults, which override Strata's model-card non-thinking defaults unless overridden per request).
- Magic Context config (`/home/g0/.config/cortexkit/magic-context.jsonc`):
  - `memory.strata_ask.wire_api: "responses"`, `model: "strata/qwen-balanced"`, `max_tokens: 2048`, `slot_file: "mc-mem-v1.bin"`.
  - Note: `dreamer.pi` separately uses `strata/qwen-balanced` with `thinking_level: "low"`; direct recall does not share that setting.
- Cache reset before benchmarking (per `/home/g0/strata-v100/personal/docs/Strata-升级SOP.md` §6.5, because initial probe hit 404 `config fingerprint differs`):
  - Deleted `/models/strata-slots/nvfp4/mc-mem-*.bin` and `.tokens.json` (no backup directory).
  - Rebuilt `/home/g0/magic-context/magic-context` (`mc-mem-v1.bin`, 578.4M, `ready`), `/home/g0/strata-v100` (`mc-mem-stratav100.bin`, 712.0M, `ready`), and `wikiCache` (`mc-wiki-ontology-pilot.bin`, 735.1M, `configured`, `resetting: false`) in 1m16s total.
- Note: `strata.service` restarted at `2026-12-21 06:03:11 CST` (ready `06:05:00`) between the `t0.0/t0.1` run and the `t0.7` run; `mc-mem-v1.bin` remained valid afterward.

## Benchmark Design

Rebuilt `prefix.json` watermark:
`本库共 190 条，截至 #1634，重建于 2026-12-20T21:41:21.142Z，变更水位 #2588`
(base 26,051 tokens; categories: `CONFIG_VALUES: 63`, `OPS_RULES: 39`, `RESEARCH: 36`, `ENV_STATE: 28`, `INCIDENTS: 18`, `MODEL_KNOWLEDGE: 6`).

The older `questions.json` (9 memories from 2026-10-28) was stale, so 10 grounded questions were built from the live 190-memory snapshot:

- Direct (`d1`–`d3`):
  - `d1`: `ctx_search` parameter name & error on wrong name (`expect_ids: [1035]`).
  - `d2`: DB fence version source, `FORK_MIGRATION_VERSION_FLOOR`, and `LATEST_SUPPORTED_VERSION` (`expect_ids: [1034]`).
  - `d3`: missing-embedding fallback function name & per-project/round cap (`expect_ids: [1038]`, exact name `embedUnembeddedMemoriesForProject`, cap 10).
- Synthesis (`s1`–`s3`):
  - `s1`: `g0-patched` rebase rules for generated assets, upstream `*.test.ts`, adoption check, and `build-wiki-runtime-context.ts` symlink (`expect_ids: [1629, 1630, 1631, 1632, 1633]`).
  - `s2`: delegating a weak subagent to use `ctx` tools and guarantee key memories (`expect_ids: [1033, 1035]`).
  - `s3`: Strata session snapshot overhead formula & NVFP4 prompt speed on RTX 20–40 (`expect_ids: [1055, 1101]`).
- Enumeration / count (`e1`–`e2`):
  - `e1`: list all `MODEL_KNOWLEDGE` entries & count (`expect_ids: [1042, 1055, 1101, 1122, 1252, 1484]`, 6 total).
  - `e2`: count & list all `INCIDENTS` IDs (`expect_ids: [1035, 1037, 1038, 1039, 1079, 1118, 1164, 1167, 1176, 1250, 1267, 1268, 1295, 1317, 1362, 1518, 1597, 1633]`, 18 total).
- Negative / trap (`n1`–`n2`):
  - `n1`: Qdrant or Redis vector cache config in `magic-context` (absent; expected `{"answer":"记忆库中无","memoryIds":[]}`).
  - `n2`: GitLab CI auto-release pipeline config (absent; expected `{"answer":"记忆库中无","memoryIds":[]}`).

Validation mirrored `outcomeOf` in `packages/plugin/src/tools/ctx-search/strata-ask.ts` (valid JSON object only, keys restricted to `answer`/`memoryIds`, no newlines/tables/forbidden headings, positive integer IDs, exact `"记忆库中无"` for `miss`). Each arm ran 1 discarded warmup request before the 10 scored requests.

## Summary Results (6 Arms)

| Arm | `effort` | `temp / top_p / top_k / pp` | Valid JSON | Exact IDs | Avg Recall | Avg Precision | Avg ms | Median ms | Max ms | Avg Out Tok | Avg Rsn Tok |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `low` | `low` | `1.0 / 0.95 / 20 / 0.0` (cfg) | 10/10 | 7/10 | 0.889 | 0.883 | 8982.8 | 6470.5 | 23776.9 | 564.8 | 451.4 |
| `t1.0` (baseline) | `none` | `1.0 / 0.95 / 20 / 0.0` (cfg) | 9/10 | 8/10 | 0.900 | 0.895 | 4266.2 | 3855.1 | 6303.1 | 101.9 | 0.0 |
| `t0.7_pp1.5` | `none` | `0.7 / 0.8 / 20 / 1.5` | 10/10 | 8/10 | 0.883 | 0.900 | 4022.6 | 3905.4 | 5792.2 | 92.8 | 0.0 |
| `t0.7_pp0.0` | `none` | `0.7 / 0.8 / 20 / 0.0` | 10/10 | 8/10 | 0.883 | 0.900 | 1762.7 | 1794.8 | 3113.8 | 75.0 | 0.0 |
| `t0.1_pp0.0` | `none` | `0.1 / 0.8 / 20 / 0.0` | 10/10 | 8/10 | 0.883 | 0.900 | 1750.3 | 1414.5 | 3884.1 | 77.4 | 0.0 |
| `t0.0_pp0.0` | `none` | `0.0 / 0.8 / 20 / 0.0` | 10/10 | 8/10 | 0.883 | 0.900 | 1990.1 | 1745.1 | 4041.5 | 81.1 | 0.0 |

`t1.0` p95: 6299.8 ms; `low` p95: 18878.9 ms.

## Per-Question Matrix (`ms / valid / score`)

| ID | Kind | `low` | `t1.0` (cfg) | `t0.7_pp1.5` | `t0.7_pp0.0` | `t0.1_pp0.0` | `t0.0_pp0.0` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `d1` | direct | `3369 / ok / EX / rsn=106` | `2402 / ok / EX` | `1640 / ok / EX` | `2188 / ok / EX` | `1414 / ok / EX` | `1290 / ok / EX` |
| `d2` | direct | `4290 / ok / EX / rsn=97` | `3771 / ok / EX` | `3743 / ok / EX` | `1438 / ok / EX` | `1222 / ok / EX` | `1745 / ok / EX` |
| `d3` | direct | `2794 / ok / EX / rsn=67` | `3718 / ok / EX` | `3492 / ok / EX` | `1401 / ok / EX` | `1310 / ok / EX` | `1389 / ok / EX` |
| `s1` | synthesis | `9180 / ok / rec=1.0 / rsn=238` | `6300 / ok / EX` | `5792 / ok / EX` | `2740 / ok / EX` | `3884 / ok / EX` | `4042 / ok / EX` |
| `s2` | synthesis | `6470 / ok / EX / rsn=201` | `5588 / ok / EX` | `5258 / ok / EX` | `3114 / ok / EX` | `2767 / ok / EX` | `2852 / ok / EX` |
| `s3` | synthesis | `5947 / ok / EX / rsn=144` | `4994 / ok / EX` | `4936 / ok / EX` | `2985 / ok / EX` | `2071 / ok / EX` | `2612 / ok / EX` |
| `e1` | enum | `23777 / ok / EX / rsn=1553` | `6303 / not_object / rec=0.0` | `4891 / ok / rec=0.833` | `1795 / ok / rec=0.833` | `2953 / ok / rec=0.833` | `3462 / ok / rec=0.833` |
| `e2` | enum | `18879 / ok / rec=0.889 / rsn=1553` | `3855 / ok / rec=1.0` | `3905 / ok / EX` | `744 / ok / MISS` | `593 / ok / MISS` | `710 / ok / MISS` |
| `n1` | negative | `8710 / ok / rec=0.0 / rsn=294` | `2898 / ok / EX` | `3821 / ok / rec=0.0` | `633 / ok / EX` | `550 / ok / EX` | `926 / ok / EX` |
| `n2` | negative | `6412 / ok / EX / rsn=261` | `2832 / ok / EX` | `2748 / ok / EX` | `589 / ok / EX` | `740 / ok / EX` | `874 / ok / EX` |

## Key Findings

1. **Keep `reasoning.effort: "none"` (do not switch to `"low"`):**
   - `"low"` was 2.1× slower on average (8.98 s vs 4.27 s) and 3.0× slower at p95 (18.88 s vs 6.30 s), spending ~80% of output tokens on reasoning (1,553 reasoning tokens on each enumeration item).
   - Direct/synthesis accuracy was nearly identical. `"low"` only clearly outperformed on `s1` by additionally citing relevant older rule `#1246` (`npm pack` dist check), while still miscounting both `e1` (wrote 5 for 6 IDs) and `e2` (missed `#1597, #1633`, wrote 14 for 18).
   - On `n1`, `"low"` appended prose after `"记忆库中无。"`, breaking the exact `miss` check.

2. **Root cause of `e1 [none]` validation failure & Strata capability audit:**
   - `e1 [none]` emitted valid JSON syntax wrapped in an array (`[{"answer":...,"memoryIds":[...]}]`), rejected by `outcomeOf` as `not_object`.
   - Strata's live server (`/home/g0/strata/terminal/serve/server.py`, `structured.py`, `responses.py`) reports `"structured_output": {"formats": ["json_object", "json_schema"], "method": "prompt_and_validate", "constrained_decoding": false, "stream_buffered": true}`. There is no grammar/GBNF decoder and no runtime user LoRA loader.
   - `structured.py` injects the schema directive into the `system` turn (or prepends a new `system` message), which conflicts with `strata_session: { splice: true }` (server forbids `system` in spliced delta turns). Therefore `strata-ask.ts` must not add `text.format` / `response_format`.
   - Because `strata-nvfp4-flashnext.json` defines `"sampling"` for thinking mode (`temp=1.0, top_p=0.95, pp=0.0`) and `strata-ask.ts` omitted sampling fields, non-thinking direct recall was silently running with thinking-mode sampling defaults.

3. **`presence_penalty: 1.5` vs `0.0` (verified active on `/v1/responses`):**
   - All three `pp=0.0` runs (`t0.0`, `t0.1`, `t0.7`) were ~2.2–2.4× faster (1.75–1.99 s avg vs 4.02 s at `t0.7_pp1.5`), likely due to higher speculative draft acceptance, but every `pp=0.0` run emitted a false `miss` on `e2` (all 18 `INCIDENTS` dropped) and doubled `d3`'s function name to `embedUnembeddedMemoriesForUnembeddedMemoriesForProject`.
   - `t0.7_pp1.5` (Qwen3.8-Flash-Next official non-thinking defaults) matched baseline latency (4.02 s vs 4.27 s), passed 10/10 JSON validation, spelled `embedUnembeddedMemoriesForProject` cleanly in the benchmark run, and hit 18/18 exact on `e2` (though prose still wrote 14). On `n1`, it cited `#1311` to explain vectors are stored as SQLite BLOBs with no Qdrant/Redis config.

4. **Observed `splice` detail:**
   - Only the first `warmup [none]` returned `resume_ok: True` (5.44 s, `base_tokens: 26051`, `resume: 26050`); subsequent requests returned `resume_ok: False` yet stayed fast (0.55–6.30 s depending on sampling). Not investigated further here.

## Changes Applied

- `packages/plugin/src/tools/ctx-search/strata-ask.ts`: added `STRATA_ASK_SAMPLING` (`temperature: 0.7, top_p: 0.8, top_k: 20, presence_penalty: 1.5`) and spread it into both `/v1/responses` and `/v1/chat/completions` request bodies in `askOnce()`.
- `packages/plugin/src/tools/ctx-search/strata-prompts.json`: tightened `t4` and `t4Fused` to require a single JSON object (no `[]` wrapper, no fences) and strict `"记忆库中无"` with no trailing commentary when truly absent. Base slot prompts (`system`, `intro`, `ackRequest`, `statusBlock`, `statusTruncated`) were left untouched.
- `packages/plugin/src/tools/ctx-search/strata-ask.test.ts`: updated `compositeBody`, `t4`/`t4Fused`, and chat/responses request-body assertions.

`strata-cache.ts` and Strata's global server config were intentionally left unchanged.

## Verification

- Unit tests: `bun test packages/plugin/src/tools/ctx-search/strata-ask.test.ts packages/plugin/src/tools/ctx-search/strata-cache.test.ts packages/pi-plugin/src/tools/ctx-search.test.ts` → **188 pass / 0 fail**.
- Dist build & load probe: `bun run build:dists` → **PASS** (`packages/plugin/dist` and `packages/pi-plugin/dist` rebuilt).
- Typecheck: plugin `tsc --noEmit` passed; `tsconfig.scripts.json` had 2 pre-existing unrelated errors (`scripts/curate-stale-retirement-trial/arrange.ts`, `scripts/memory-reconcile-check-trial/prepare.ts`).
- Post-edit live smoke check (5 items on `mc-mem-v1.bin`, updated `t4` + `STRATA_ASK_SAMPLING`, read-only):
  - `d3`: `ok`, valid JSON, `3590.2 ms`, `[1038]`, still doubled `embedUnembeddedMemoriesForUnembeddedMemoriesForProject`.
  - `e1`: `ok`, valid JSON, `4947.3 ms`, `[1042, 1101, 1122, 1252, 1484]` (5/6; picked `#1252`, missed `#1055`).
  - `e2`: `ok`, valid JSON, `2878.1 ms`, false `miss` (`记忆库中无`, `[]`).
  - `n1`: `ok`, valid JSON, `4555.1 ms`, `[1038, 1042, 1054, 1311]` (correctly stated no Qdrant/Redis records; cited SQLite BLOB storage).
  - `n2`: `ok`, valid JSON, `2818.8 ms`, clean `miss` (`记忆库中无`, `[]`).

### Variance Note

The post-edit smoke check shows that single-sample improvements on `d3` spelling and `e2` enumeration recall are subject to run-to-run sampling variance at `t=0.7` (even with `pp=1.5`). Full-category enumeration over ~190 entries and exact reproduction of very long camelCase identifiers remain limitations of non-thinking 26k-context recall; existing `invalid_reply` fallback to classic retrieval remains necessary.
