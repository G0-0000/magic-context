# Numbered a27e retrieval-material token counts

## Scope and method

Count-only measurement of the exact persisted `fine.md` and `grouped.md` text for the four resolved runs listed below. Each file was read as UTF-8 and round-tripped to identical bytes before counting. One sequential request per file (8 total; no retry) used the existing `countTokens(apiKey, DEFAULT_MODEL, text)` helper.

The helper in `packages/plugin/scripts/experiments/pi-wiki-recall/slice-select.ts:67-70,2185-2215` posts to `http://127.0.0.1:8080/v1/messages/count_tokens`, with `model: qwen3.8-flash-next-nvfp4` and `messages: [{role: "user", content: <exact file text>}]`; it sends the Anthropic version and bearer authorization headers and reads only numeric `input_tokens`. It performs no generation. The helper is imported by `packages/plugin/scripts/experiments/wiki-recall/run.ts`; its `measureTexts` counts complete text values separately (`run.ts:605-618`), and `reportRun` supplies the same default model and helper (`run.ts:621-647`).

Before the requests, `strata.service` was active (`systemctl --user is-active strata.service`); requests targeted its local `127.0.0.1:8080` count endpoint, and the active unit's server config `/home/g0/strata/strata-nvfp4-flashnext.json` names `qwen3.8-flash-next-nvfp4`. The already-active service's API key was injected into this one process only; no credential value is recorded. No health probe, chat/generation request, external URL, question, evidence, selection, replay, or wrapper text was sent. The endpoint and helper are count-only; the `model` field in the count request is the requested model identity.

`wiki-recall/REPORT.md:21` describes the earlier full-material values as adapter counts and says body, headers, and full were counted separately. These values are **comparable by method** to that legacy full-material field: the same imported local Anthropic count adapter, default model and endpoint are used. They are adapter counts, not runner-exact token usage; generation usage is not used.

## Results

| Run | Variant | Bytes | SHA-256 | Counted input tokens |
|---|---|---:|---|---:|
| `live-20261126-a27e-models-q01` | fine | 2,379 | `2007e3eb77ddd8c9a7f4364d9a06e222db2f3ae220f8e55c8c525e59b51a3338` | 1,010 |
| `live-20261126-a27e-models-q01` | grouped | 1,092 | `570b05280f774856a6067ccfd8cf277343be7116169be4804e8366e0d6b5d9b1` | 512 |
| `live-20261126-a27e-models-q02` | fine | 1,727 | `ae514e1a7c33ccec63207b7274a6f2dc189c95fe4be816e4da31496c0eaabe9a` | 699 |
| `live-20261126-a27e-models-q02` | grouped | 1,126 | `0fb7a1cd619cc3b07734fe7bc7872e15df990c0173c06e5d651acc0883ca1e6d` | 452 |
| `live-20261126-a27e-vllm-vl01` | fine | 22,975 | `801aba617b669eba762fbcb7c5ce41220c7159ec67759969e10a6fde650b2870` | 6,217 |
| `live-20261126-a27e-vllm-vl01` | grouped | 10,688 | `736934f58c95187e0865f5939137a6d7321930b1c16a10b4c56c8d9297d6459c` | 2,985 |
| `live-20261126-a27e-vllm-vl02` | fine | 22,766 | `cec0eae4f8ea1c740c0145b197771583849710cedf0caf49d70c8c5081222233` | 6,172 |
| `live-20261126-a27e-vllm-vl02` | grouped | 5,267 | `f2747420913b6c74060677f704100e464c7c951e614f7c3d0b07fabf5a6ea863` | 1,504 |

## Integrity and limits

Before/after byte lengths and SHA-256 digests matched for all eight source files. No source, run, fixture, Wiki, service, or configuration files were changed. Exactly eight count requests completed successfully. These figures measure only the persisted retrieval materials; they are not generation usage, answer-quality grades, or evidence of current production routing beyond the locally configured service/model inspected above.
