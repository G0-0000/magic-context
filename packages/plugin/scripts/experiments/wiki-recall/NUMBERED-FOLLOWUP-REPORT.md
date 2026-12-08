# Numbered Cross-Project Follow-Up: Slot Reconciliation and Material Counts

## Result

This report reconciles the original 20 planned slots in [REPORT.md](REPORT.md) with the later saved numbered runs. The latest combined disposition is **16 resolved, 2 rejected, and 2 absent by gate**. “Resolved” means both retrieval stages passed the saved protocol; it does **not** mean the material is sufficient for an answer.

The four paired groups below have eight resolved numbered run records and eight fine/grouped material pairs. Two of those records—OpenCode q01 and llama.cpp ll01—are numbered prerequisite reconfirmations of slots already resolved in the original results. Each remains one slot in the 20-slot tally; neither is counted twice. Kimi q02 is a separate later resolved slot, but its evidence is incomplete and it is not part of the eight material-counted pairs.

The ten offline dry-runs recorded in the preflight were preparation checks, not live retrieval: they stopped before live-gate checks and model calls. They do not mean that all ten groups were rerun, or that all twenty slots used numbered mode. The table reconciles planned slot IDs, not byte-identical historical fixtures: where saved inputs differ or identity is unproven (including ll02 and q02 records), no exact-fixture equivalence or causal before/after comparison is claimed.

## Reconciliation of the original 20 slots

“Original” is the status in [REPORT.md](REPORT.md). The latest column records the terminal status after eligible later evidence; for Strata, the saved run's literal status is `error`, grouped here with rejected slots for the combined inventory. “Absent by gate” means no live run was made for that slot because its required first query did not resolve.

| Group | Slot 1: original → latest | Slot 2: original → latest | Authoritative later record or exact no-run cause |
|---|---|---|---|
| OpenCode | q01: resolved → resolved (numbered prerequisite reconfirmation) | q02: rejected → resolved | [numbered q01](records/live-20261126-a27e-opencode-q01/run.json); [numbered q02](records/live-20261126-a27e-opencode-q02/run.json). q01 is the same planned slot, not an extra result. |
| Kimi | q01: resolved → resolved | q02: rejected → resolved, evidence incomplete | [numbered-stage report](NUMBERED-STAGE-ONE-REPORT.md) and [q02 run](records/20261125T105553Z/run.json). q02 passed both stages, but the audit records missing evidence; protocol resolution is not evidence completion. |
| Models | q01: rejected → resolved | q02: gate-skipped → resolved | [q01](records/live-20261126-a27e-models-q01/run.json); [q02](records/live-20261126-a27e-models-q02/run.json). |
| Magic Context | mc01: resolved → resolved | mc02: resolved → resolved | Original saved runs [mc01](records/20261125T023213Z/run.json) and [mc02](records/20261125T023330Z/run.json); no later numbered result is included in this reconciliation. |
| 9router | q01: rejected → rejected | q02: gate-skipped → absent by gate | Numbered q01 [run](records/20261125T105636Z/run.json) records **duplicate fine ID**. q02 has no live run: q01 did not resolve, so the current q01 prerequisite gate remained closed. |
| Pi (subagents) | ps01: resolved → resolved | ps02: resolved → resolved | Original saved runs [ps01](records/20261125T023541Z/run.json) and [ps02](records/20261125T023642Z/run.json); no later numbered result is included here. |
| llama.cpp | ll01: resolved → resolved (numbered prerequisite reconfirmation) | ll02: rejected → resolved | [numbered ll01](records/live-20261126-a27e-llama-ll01/run.json); [numbered ll02](records/live-20261126-a27e-llama-ll02/run.json). ll01 is not an additional planned slot. |
| Strata | st01: rejected → rejected | st02: gate-skipped → absent by gate | Latest st01 [run](records/live-20261126-a27e-strata-st01/run.json) records `too_many_blocks`: **45 entries returned; limit 40**. st02 has no live run because st01 did not resolve. |
| vLLM | vl01: rejected → resolved | vl02: gate-skipped → resolved | [vl01](records/live-20261126-a27e-vllm-vl01/run.json); [vl02](records/live-20261126-a27e-vllm-vl02/run.json). |
| CRW | crw01: resolved → resolved | crw02: resolved → resolved | Original saved runs [crw01](records/20261125T031151Z/run.json) and [crw02](records/20261125T031249Z/run.json); no later numbered result is included here. |

**Tally:** 16 resolved; 2 rejected (9router q01 and Strata st01); 2 absent by gate (9router q02 and Strata st02). The original statuses of the two gate-absent slots were “gate-skipped”; neither received a later live attempt. The offline checks do not change those dispositions.

## Eight numbered fine/grouped material pairs

Each pair is the full saved material from the first-stage `fine.md` and second-stage `grouped.md` artifacts, not a full model request. In the driver, the fine selection is resolved and rendered before candidates are built; the block selection is then resolved and rendered as grouped material. The two count notes measure the exact saved full text for each artifact. Sufficiency labels below are independent saved-material audit judgments, not new grades or final-answer tests.

| Group / slot | Fine → grouped full-material tokens | Grouped-material evidence judgment | First supported loss boundary, where applicable |
|---|---:|---|---|
| Models / models-q01 | 1,010 → 512 | Partial | First-stage selected-range/source boundary. |
| Models / models-q02 | 699 → 452 | Basically complete for the scoped distinction | One fixed criterion was inaccessible; the saved audit judged the requested distinction supported by grouped material. |
| vLLM / vl01 | 6,217 → 2,985 | Partial | First-stage range boundary. |
| vLLM / vl02 | 6,172 → 1,504 | Partial | First-stage range omissions; additional detail is lost at the second-stage selection. |
| OpenCode / q01 | 3,235 → 2,255 | Sufficient for the bounded evidence scope | No decisive loss identified. |
| OpenCode / q02 | 2,678 → 1,576 | Sufficient for the bounded evidence scope | No decisive loss identified. |
| llama.cpp / ll01 | 3,527 → 805 | Sufficient for the bounded evidence scope | No decisive loss identified. |
| llama.cpp / ll02 | 3,303 → 437 | Partial | Second-stage grouped selection loses a scope qualification present in fine material. |
| **Eight-pair total** | **26,841 → 10,526** | **16,315 fewer (60.8%)** | Within these eight saved pairs only. |

The arithmetic is the sum of the eight fine counts and eight grouped counts in the table. The exact byte lengths and SHA-256 digests for all sixteen material files are documented in [numbered-a27e-material-counts.md](records/numbered-a27e-material-counts.md) and [numbered-a27e-final-material-counts.md](records/numbered-a27e-final-material-counts.md); a read-only recheck of the saved files matched those documented byte lengths and digests. A previously saved audit summary said the final count note was absent at its audit time; it is present now, and its values match the saved artifacts. This is a chronology difference, not a token-value discrepancy.

The notes document counts made with the same local Strata `count_tokens` helper, model field `qwen3.8-flash-next-nvfp4`, and method: count each exact saved material as one user message and use the returned input-token count. No fresh count or model call was made for this report. These are retrieval-material counts—not provider generation usage, request cost, or price. They are not a comparison with the keyword finder or the earlier nine-pair benchmark. Fewer material tokens do not establish complete evidence.

## Limits and terminal disposition

The saved numbered records and the count notes support the protocol and material-count statements above. The model field is saved metadata, not independent verification of physical routing. This archival reconciliation does not verify final answers, production behavior, a live index, or routing, and does not establish a case for replacing keyword retrieval.

Terminal disposition: the original 20-slot inventory is reconciled at 16 resolved, 2 rejected, and 2 absent by gate. Kimi q02 remains resolved but evidence-incomplete; 9router q01 remains rejected for duplicate ID; Strata st01 remains failed with the recorded 45-versus-40 block-cap error; their dependent second slots remain absent under the current gate. No repair or reinterpretation is claimed.
