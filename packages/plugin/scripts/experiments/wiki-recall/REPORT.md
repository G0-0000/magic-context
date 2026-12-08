# Wiki Recall Live Results: Fine vs. Grouped Retrieval

## Executive summary

This report reconciles the three live execution batches and their three independent evidence audits. The experiment covered 10 corpus labels and 20 planned queries. These are not 10 independent projects: Pi subagent material belongs to Pi, and CRW/fastcrw is one project.

| Measure | Reconciled result |
|---|---:|
| Planned queries | 20 |
| Reached stage one (a saved fine-selection model response) | 16 |
| Resolved through both stages | 9 |
| Rejected by the stage-one protocol/validator | 7 |
| Gate-skipped before a model call | 4 |
| Successful-run saved full retrieval material, fine → grouped | 17,306 → 10,280 tokens |
| Difference across successful runs only | −7,026 tokens (−40.6%) |
| Resolved runs selecting every fixed gold block | 5/9 |
| Fixed gold blocks selected across resolved runs | 34/43 |

The 5/9 figure is a mechanical, per-query gold-set hit count, not a judgment that the retrieved material was sufficient to answer. The independent audits found material gaps even in some 100%-gold runs, and adequate evidence in some runs with lower mechanical recall. No final-answer quality test was performed; no result establishes production behavior or a case for replacing the current search.

Token values are the saved adapter “count” measurements for the full rendered material, not exact runner tokens. Body, headers, and full were counted separately; do not derive full by adding body and headers. Failed and gate-skipped queries are excluded from the 17,306 → 10,280 comparison.

## Scope, evidence, and limitations

### Source reports

- Live execution: [three-corpus report](/home/g0/ttt/测试数据/报告/worker-20261125-e86b-wiki-recall-three-live.md), [six-corpus report](/home/g0/ttt/测试数据/报告/worker-20261125-a29b-six-corpus-live.md), [CRW report](/home/g0/ttt/测试数据/报告/worker-20261125-b9c4-crw-live.md).
- Independent saved-evidence audits: [three-corpus audit](/home/g0/ttt/测试数据/报告/scout-20261125-c96d-three-live-audit-wiki.md), [six-corpus audit](/home/g0/ttt/测试数据/报告/scout-20261125-6afb-six-corpus-live-audit-wiki.md), [CRW audit](/home/g0/ttt/测试数据/报告/scout-20261125-9c1e-crw-live-audit-wiki.md).
- Bounded topic coverage and exclusions: [remaining-coverage audit](/home/g0/ttt/测试数据/报告/scout-20261125-8d2e-remaining-wiki-coverage-wiki.md).
- The six-corpus pre-live release review separately records 33 passing tests, 0 failures, 2,622 assertions, and 12 successful dry-runs: [review report](/home/g0/ttt/测试数据/报告/reviewer-20261125-f18a-six-corpus-release.md). The consolidated offline tally supplied for this report is 35 passing, 0 failing, 2,643 assertions; both CRW dry-runs passed. These are offline checks, not live retrieval or answer-quality results; they were not rerun while writing this report.
- Two earlier pilots remain linked separately and are not pooled into the 20-query totals: [Pi fine/block pilot audit](../pi-wiki-recall/records/pi-slice-compare/FINE-BLOCK-REFINE-AUDIT.md) and [GBrain pilot audit](../gbrain-recall/records/GBRAIN-AUDIT.md).

### Interpretation rules

- “Reached stage one” means the saved live run contains a fine-stage response. “Resolved” means both retrieval-selection protocol stages completed; it does not mean a final answer was generated or validated.
- “Gold accessible” means the full gold block was available to the selection stage; “selected” means it appeared in grouped material. These mechanical measures do not establish semantic sufficiency.
- Model identity is reported only as attested by saved response fields: the saved responses report qwen3.8-flash-next-nvfp4. This is not independent verification of physical routing or underlying weights.
- There were no model-output retries. The initial OpenCode q01 preflight failed because STRATA_API_KEY was absent; it exited before any model request and produced no run ID. The later recorded OpenCode q01 run is the one counted below.
- All seven stage-one failures retained their original response and were not retried. They produced no usable grouped material or gold accessibility/selection result.
- For successful runs, token comparisons use only saved full-material fine/grouped values. The seven failures and four skips contribute no savings.

## Per-query results (20 planned)

“Fine → grouped full” lists saved full retrieval-material tokens. Gold is reported as accessible / fixed total and selected / fixed total. “Not computed” means stage one did not resolve, so there was no candidate/grouped result to score.

| # | Corpus / query | Run ID or exact gate | Status | Fine → grouped full tokens | Gold accessible; selected | Independent evidence verdict or exact rejection |
|---:|---|---|---|---:|---|---|
| 1 | OpenCode / q01 | [20261125T021655Z report](records/20261125T021655Z/report.json) | Resolved | 3,301 → 1,967 | 10/10; 10/10 | Grouped evidence is basically adequate for a bounded answer, with conditions; the fine material lacks one global compatibility/version fact later supplied through the pre-H2 candidate. Not final-answer validation. |
| 2 | OpenCode / q02 | [20261125T021910Z run](records/20261125T021910Z/run.json) | Rejected | Not produced | Not computed (fixed total 9) | Exact rejection: fine omission coverage says omitted item 4 lists agent/opencode/config.md and omitted item 20 lists agent/opencode/permissions.md, although each source is also selected. Offline audit confirms source-level classification contradictions; it also identifies two important policies preamble facts absent from the selected headings. No block stage ran. |
| 3 | Kimi / q01 | [20261125T022038Z report](records/20261125T022038Z/report.json) | Resolved | 1,008 → 719 | 9/9; 9/9 | Grouped evidence is basically adequate with conditions. Fine omits the session-storage location and old/new version boundary; pre-H2 material supplies them to grouped. This is not proof of a correct final answer. |
| 4 | Kimi / q02 | [20261125T022209Z run](records/20261125T022209Z/run.json) | Rejected | Not produced | Not computed (fixed total 6) | Exact rejection: heading not found verbatim: “permission”. The source heading is literally “`permission`” including its inline backticks. The audit found the other raw selections corresponded to all six gold blocks, but the one invalid heading rejected the whole stage; no usable fine/grouped output resulted. |
| 5 | Models / models-q01 | [20261125T022316Z run](records/20261125T022316Z/run.json) | Rejected | Not produced | Not computed (fixed total 3) | Exact rejection: omission coverage lists each of the three selected model files as omitted as well. The audit also finds the direct Ark GPTQ max-model-len 102400 evidence in the unselected preamble, outside the selected Timeline heading. No block stage ran. |
| 6 | Models / models-q02 | Gate: models-q01 failed stage one; see [first-query run](records/20261125T022316Z/run.json) | Skipped | Not produced | Not run (fixed total 2) | Corpus gate required models-q01 to resolve before q02; no model call or run ID. |
| 7 | Magic Context / mc01 | [20261125T023213Z report](records/20261125T023213Z/report.json) | Resolved | 3,216 → 1,642 | 0/2; 0/2 | Both materials omit the question’s specified September 11 five-category counts. They instead contain September 16 figures; the grouped date marker cannot be combined with the later table to prove September 11 values. |
| 8 | Magic Context / mc02 | [20261125T023330Z report](records/20261125T023330Z/report.json) | Resolved | 1,513 → 785 | 2/2; 2/2 | Both materials support the TypeScript update mechanism and issue outcomes. Neither provides the exact tools.ts path; grouped also omits the Rust MODULE boundary that fine preserves. Full gold recall does not cure those evidence limits. |
| 9 | 9router / q01 | [20261125T023432Z run](records/20261125T023432Z/run.json) | Rejected | Not produced | Not computed (fixed total 12) | Exact rejection: fine omission coverage lists infra/9router/prompt-cache-affinity.md as omitted although slices from that same source were selected. This is an output-contract conflict; no block stage ran. |
| 10 | 9router / q02 | Gate: 9router q01 did not resolve; see [first-query run](records/20261125T023432Z/run.json) | Skipped | Not produced | Not run (fixed total 8) | Per-corpus second-query gate; no model call or run ID. |
| 11 | Pi (subagents) / ps01 | [20261125T023541Z report](records/20261125T023541Z/report.json) | Resolved | 2,819 → 2,002 | 2/5; 2/5 | Evidence supports the ordinary path and ceiling mechanism, but not the 0.67.0 marker or foreground-to-background detach exception. Grouped’s “all paths in one process” wording is too absolute. |
| 12 | Pi (subagents) / ps02 | [20261125T023642Z report](records/20261125T023642Z/report.json) | Resolved | 740 → 439 | 1/4; 1/4 | Both materials support the conditional startup environment and observed recovery, but omit that each tool was tested only once. They do not establish the cause of the earlier abort/timeout. |
| 13 | llama.cpp / ll01 | [20261125T023735Z report](records/20261125T023735Z/report.json) | Resolved | 2,329 → 703 | 3/3; 3/3 | Both materials support the layer/tensor and KV allocation, the approximately 3.5 GB single-Hexagon-session constraint, and layer-splitting across devices; “experimental” remains necessary. This is document evidence, not a live performance test. |
| 14 | llama.cpp / ll02 | [20261125T023837Z run](records/20261125T023837Z/run.json) | Rejected | Not produced | Not computed (fixed total 4) | Exact rejection: start_heading must be an H2, H3 or H4; “Speculative Decoding” is H1. The response violated the saved request’s heading contract. |
| 15 | Strata / st01 | [20261125T023921Z run](records/20261125T023921Z/run.json) | Rejected | Not produced | Not computed (fixed total 12) | First recorded rejection: omission coverage lists backend/strata/docs/DETAILS.md as omitted although slices from that source were selected. Offline audit additionally found several proposed start headings were bold text/list items, not H2/H3/H4; the recorded run stopped first at omission validation. |
| 16 | Strata / st02 | Gate: Strata st01 did not resolve; see [first-query run](records/20261125T023921Z/run.json) | Skipped | Not produced | Not run (fixed total 11) | Per-corpus second-query gate; no model call or run ID. |
| 17 | vLLM / vl01 | [20261125T024047Z run](records/20261125T024047Z/run.json) | Rejected | Not produced | Not computed (fixed total 16) | Exact rejection: whole_document=true requires start_heading and end_heading to be null. The saved source has usable headings, so whole-document selection was not eligible under the request/validator contract. |
| 18 | vLLM / vl02 | Gate: vLLM vl01 did not resolve; see [first-query run](records/20261125T024047Z/run.json) | Skipped | Not produced | Not run (fixed total 19) | Per-corpus second-query gate; no model call or run ID. |
| 19 | CRW / crw01 | [20261125T031151Z report](records/20261125T031151Z/report.json) | Resolved | 943 → 1,128 | 6/6; 5/6 | Grouped supports the observed failure chain, bounded timeout conclusion, proxy setup, and command flags, but it omitted gold S02B037: the full 18-request test scope (including SPA single request and static baseline) is not restored by the grouped result summaries. Do not claim grouped preserves that full scope. |
| 20 | CRW / crw02 | [20261125T031249Z report](records/20261125T031249Z/report.json) | Resolved | 1,437 → 895 | 2/2; 2/2 | Grouped supports the question’s clauses, including both dates. The two records are 15 days apart, not proof of the same response being truncated later; do not infer a current route or behavior. |

## Generation usage (separate from retrieval-material size)

These are saved model response prompt/completion/total usage values from live runs. They are not the fine/grouped retrieval-material token counts above. A dash means no block-stage request was made because stage one failed. Gate-skipped queries and the initial missing-key preflight made no model call.

| Query / run | Fine-stage prompt / completion / total | Block-stage prompt / completion / total |
|---|---:|---:|
| OpenCode q01 / 20261125T021655Z | 52,748 / 2,064 / 54,812 | 14,661 / 391 / 15,052 |
| OpenCode q02 / 20261125T021910Z | 52,737 / 1,842 / 54,579 | — |
| Kimi q01 / 20261125T022038Z | 30,187 / 1,704 / 31,891 | 4,809 / 141 / 4,950 |
| Kimi q02 / 20261125T022209Z | 30,190 / 2,193 / 32,383 | — |
| Models models-q01 / 20261125T022316Z | 6,508 / 573 / 7,081 | — |
| Magic Context mc01 / 20261125T023213Z | 31,016 / 967 / 31,983 | 6,752 / 136 / 6,888 |
| Magic Context mc02 / 20261125T023330Z | 31,000 / 633 / 31,633 | 4,045 / 48 / 4,093 |
| 9router q01 / 20261125T023432Z | 48,224 / 1,295 / 49,519 | — |
| Pi subagents ps01 / 20261125T023541Z | 15,423 / 746 / 16,169 | 5,434 / 203 / 5,637 |
| Pi subagents ps02 / 20261125T023642Z | 15,424 / 385 / 15,809 | 1,913 / 71 / 1,984 |
| llama.cpp ll01 / 20261125T023735Z | 26,188 / 570 / 26,758 | 5,163 / 72 / 5,235 |
| llama.cpp ll02 / 20261125T023837Z | 26,179 / 615 / 26,794 | — |
| Strata st01 / 20261125T023921Z | 78,910 / 1,408 / 80,318 | — |
| vLLM vl01 / 20261125T024047Z | 26,930 / 804 / 27,734 | — |
| CRW crw01 / 20261125T031151Z | 18,125 / 368 / 18,493 | 3,368 / 138 / 3,506 |
| CRW crw02 / 20261125T031249Z | 18,146 / 387 / 18,533 | 3,659 / 83 / 3,742 |

Saved responses report model qwen3.8-flash-next-nvfp4. The field is response metadata, not independent route/weight verification.

## Reconciliation notes

### Why CRW crw01 grouped material is longer

CRW crw01 is the only successful run whose grouped full-material count is longer: 943 fine versus 1,128 grouped (+185). The grouped body count is lower (847 → 729), while the separately counted headers are higher (149 → 452). The audit attributes the added header material to more source/title-path and block/line-range annotations. Because body, headers, and full are separate counts, the full result must be compared directly; do not add body and header counts to derive it.

### Gold recall is not an evidence-sufficiency verdict

Across the nine resolved rows, 34 of 43 fixed gold blocks were selected, and five runs selected all gold blocks. This mechanical count is useful for reproducibility, but it is not a substitute for the independent, query-specific evidence judgments above. Examples include mc02 and CRW crw02, where all gold blocks were selected but the audit still records limits on source-path/Rust-boundary detail and historical-date interpretation; conversely, some less-than-full gold sets retain adequate evidence for the core question.

### Bounded coverage and non-pooled pilots

The remaining-topic scan was deliberately bounded and is not evidence that a project or source material does not exist globally. Its exclusions and deduplication rules are:

- CRW and fastcrw are one project, not two corpora; the CRW project can have distinct cross-document topics, but mutually referencing pages are not independent replications.
- Pi subagents are part of Pi, not an independent project corpus.
- Subc materials found were AFT-related; no independent Subc corpus was confirmed in this bounded scan.
- GGML material is within the llama.cpp documentation scope; ggmlc is a different project.
- Astra was a bounded no-hit for project material, not proof of absence.
- Pulsar material was in Milvus integration documentation, not a distinct Pulsar corpus.
- Broca had one substantive AFT-integration topic and limited related details, not enough confirmed independent Broca project coverage.
- These static coverage findings are not additional live queries and are not included in the 10-corpus/20-query arithmetic.

The Pi q11/q16 and GBrain q01/q02 pilots are linked above as separate audits and are excluded from every pooled live-query, token, and gold total.

### Scope of conclusions and optional follow-up

The live test did not evaluate generated final answers, current production services, or replacing the current search. Historical Wiki material and saved responses do not establish current runtime behavior. The independent reviewers inspected saved requests, responses, material and source snapshots offline; they did not retry any model output.

If a future follow-up is documented, keep it to selecting only program-provided heading IDs and program-computed omissions under the existing strict guard. This report proposes no implementation and no rerun.
