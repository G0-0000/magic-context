# Numbered Stage-One Selection: Three-Case Follow-Up

## Result

This is a bounded comparison of one old run and one numbered-selection run for each of three cases: Kimi q01, Kimi q02, and 9router q01. Full protocol completion changed from 1/3 old runs to 2/3 new runs. This is a small, single-attempt result: it is not a general success-rate estimate, does not show that numbering caused the change, and is not a final-answer quality test.

The actual model field in all nine saved inference responses reports qwen3.8-flash-next-nvfp4. This is response metadata, not independent proof of physical routing or underlying weights. New and old first-stage prompts differ; therefore the token and outcome differences below are descriptive, not causal.

## Sources and checked artifacts

- New live-run record: [model-tuner report](/home/g0/ttt/测试数据/报告/model-tuner-20261125-4eb2-wiki-heading-ids-live-wiki.md).
- Independent offline evidence audit: [three-case audit](/home/g0/ttt/测试数据/报告/scout-20261125-c8d1-wiki-heading-ids-audit-wiki.md).
- Existing baseline summary, left unchanged: [original REPORT.md](REPORT.md).

The six run directories and the files linked below were checked before writing. The original REPORT.md and all six old/new run directories remain unmodified.

| Case | Old saved artifacts | New saved artifacts |
|---|---|---|
| Kimi q01 | [run](records/20261125T022038Z/run.json) · [report](records/20261125T022038Z/report.json) · [fine](records/20261125T022038Z/fine.md) · [grouped](records/20261125T022038Z/grouped.md) | [run](records/20261125T105508Z/run.json) · [report](records/20261125T105508Z/report.json) · [fine](records/20261125T105508Z/fine.md) · [grouped](records/20261125T105508Z/grouped.md) |
| Kimi q02 | [run](records/20261125T022209Z/run.json) · [fine request](records/20261125T022209Z/fine-request.json) · [raw fine response](records/20261125T022209Z/fine-response.raw.json) | [run](records/20261125T105553Z/run.json) · [report](records/20261125T105553Z/report.json) · [fine](records/20261125T105553Z/fine.md) · [grouped](records/20261125T105553Z/grouped.md) · [block request](records/20261125T105553Z/block-request.json) |
| 9router q01 | [run](records/20261125T023432Z/run.json) · [fine request](records/20261125T023432Z/fine-request.json) · [raw fine response](records/20261125T023432Z/fine-response.raw.json) | [run](records/20261125T105636Z/run.json) · [fine request](records/20261125T105636Z/fine-request.json) · [raw fine response](records/20261125T105636Z/fine-response.raw.json) |

## Stage status, model field, and gold counts

“First stage” reports whether fine selection passed its saved validation. “Full status” means whether a usable second-stage grouped result was produced. Old rejected runs have no retrievable material or gold score; N/A is not zero.

| Case | Old first stage / full status | New first stage / full status | Saved response model (old / new) | Gold accessible / selected (old → new) |
|---|---|---|---|---|
| Kimi q01 | Valid / resolved | Valid / resolved | qwen3.8-flash-next-nvfp4 / qwen3.8-flash-next-nvfp4 | 9/9 accessible, 9/9 selected → 9/9 accessible, 8/9 selected |
| Kimi q02 | Rejected: heading not found verbatim, “permission”; no full result | Valid / resolved | qwen3.8-flash-next-nvfp4 / qwen3.8-flash-next-nvfp4 | N/A (old run rejected; fixed total 6) → 5/6 accessible, 5/6 selected |
| 9router q01 | Rejected: same source was selected and listed as omitted; no full result | Rejected: duplicate fine ID; no full result | qwen3.8-flash-next-nvfp4 / qwen3.8-flash-next-nvfp4 | N/A (old and new runs rejected; fixed total 12) |

The two Kimi q02 / 9router failure causes are distinct. The old Kimi q02 response used the bare title “permission” where the source index supplied the literal heading with inline backticks, “`permission`”. Old 9router q01 selected sections from infra/9router/prompt-cache-affinity.md while also listing that same source in omitted. The new 9router response instead repeated IDs 77, 272, and 273. The audit found each ID was uniquely assigned in the supplied catalog; this was model-output duplication, not a catalog collision. IDs 272 and 273 refer to distinct parent/child ranges.

## Generation usage: prompt input and model reply

The following are saved inference usage values in prompt / completion / total order. These are generation usage, not saved retrieval-material counts. A short completion does not mean a cheaper request: the prompt may be larger. “N/A” means that the stage was not requested.

| Case | Old fine prompt / reply / total | New fine prompt / reply / total | Old block prompt / reply / total | New block prompt / reply / total |
|---|---:|---:|---:|---:|
| Kimi q01 | 30,187 / 1,704 / 31,891 | 31,884 / 25 / 31,909 | 4,809 / 141 / 4,950 | 5,258 / 130 / 5,388 |
| Kimi q02 | 30,190 / 2,193 / 32,383 | 31,887 / 44 / 31,931 | N/A | 6,508 / 240 / 6,748 |
| 9router q01 | 48,224 / 1,295 / 49,519 | 52,315 / 147 / 52,462 | N/A | N/A |

For Kimi q01, the new fine reply is 1,679 tokens shorter but the prompt is 1,697 tokens larger, leaving the saved fine-stage total 18 tokens higher. For 9router q01, the prompt is 4,091 tokens larger and the reply 1,148 shorter, so the saved fine-stage total is 2,943 tokens higher. Kimi q02’s fine-stage total is 452 lower, but its prompt is still 1,697 larger. These cases do not support treating response length as request cost.

The run report records that the numbered first-stage prompt differs from the old prompt; the second-stage template hash is the same, but actual candidate content differs. No causal attribution to numbering is justified.

## Saved full retrieval material and evidence judgment

These are saved adapter count-mode values for the full fine and grouped material, not exact runner tokens. Body, headers, and full are counted independently. Failed runs have no usable material and are marked N/A, not zero or token savings.

| Case | Old fine / grouped full tokens | New fine / grouped full tokens | Gold and evidence qualification |
|---|---:|---:|---|
| Kimi q01 | 1,008 / 719 | 1,429 / 650 | Old grouped selected 9/9 gold. New fine still contains an equivalent technical old-Python/uv to new-Node.js version boundary from the overview, but new grouped does not; the maintenance wording differs slightly, so this is not a verbatim match. New grouped’s 8/9 miss is second-stage selection: gold S03B002 and an equivalent preamble block were available to that stage but neither was selected. The boundary is therefore absent from new grouped, not inaccessible to the new run. Audit judges both grouped materials broadly useful for a qualified answer, with the new grouped version-boundary caveat. |
| Kimi q02 | N/A / N/A | 2,606 / 1,952 | Old stage one was rejected, so no material or gold accessibility score exists; an offline parse of the other raw selections spans the six gold ranges, but that is intent only, not a usable result or a 6/6 score. New run reaches 5/6 gold, but both new fine and grouped lack the source’s concrete kimi --yolo -p example (S10B019); it was in the first-stage request but not selected, so it never reached stage two. Both materials contain the mutual-exclusion rule, but cannot independently establish the cited example/rule contradiction. New fine includes ordered permission-rule matching; available non-gold blocks S08B022/S08B023 were not selected into grouped, so grouped also lacks that matching-order condition. |
| 9router q01 | N/A / N/A | N/A / N/A | Neither run reached grouped material; gold accessibility/hits are uncomputed for both. New raw output contains 38 IDs but only 35 distinct IDs, repeating 77, 272, and 273. It also selects overlapping parent/child ranges. Separately, raw output selects ID 130 Troubleshooting but not ID 94 What Are Combos?, whose source contains the fixed fallback-sequence gold evidence. These are offline observations of a rejected reply, not a usable retrieval result or gold score. |

The older and numbered Kimi q02 / 9router failures are not token comparisons: no fine/grouped retrieval material exists for those rejected runs. In particular, the q02 old usage above is generation usage only; do not read N/A retrieval material as zero.

## Bounded conclusion and follow-up boundary

- Across these three one-shot cases, full protocol completion was 1/3 before and 2/3 after. This small result is not generalizable and does not establish that numbering caused the improvement.
- The prior recorded offline verification reports 44 passing tests, 0 failing tests, 3,044 assertions, and three dry-runs. Those results are recorded here, not rerun as part of this report-only task.
- No final answers were generated or tested, and there was no production adoption or production change.
- If a further experiment is authorized, keep two questions separate: (1) whether already-known duplicate IDs can be handled by stable first-occurrence deduplication under strict bounds; and (2) the independent first-/second-stage evidence-recall losses described above. Deduplication would not itself recover Kimi q02’s unselected example or grouped deny-rule ordering, nor 9router’s unselected ID 94. Nothing was implemented or claimed successful here.
