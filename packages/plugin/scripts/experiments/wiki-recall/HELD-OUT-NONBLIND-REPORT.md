# Held-Out Wiki Comparison: Non-Blind Exploratory Record

## Status and interpretation

This is a **non-blind exploratory comparison**, not a strict held-out result: before inference, the executor read the questions and gold-evidence summaries in the preflight report. Separately, an offline reconstruction found the five saved numbered-arm request bodies byte-identical to the frozen-input renderings, with no extra gold summaries in those payloads. That supports the integrity of the saved request inputs; it does not restore process blindness.

The numbered arm used preselected topic scopes containing **3 / 8 / 9 source documents** for crw01 / ll01 / mc01. The keyword control searched the **global Wiki**. These are not scope-matched arms. The keyword control reflects the current-code/default global Wiki fallback, with an empty internal store and no reranker or embeddings; all three outputs were partial and truncated. It is **not an attested replay of a deployed host configuration**.

## Per-case results

Saved full-material counts use the same single-user-message counter adapter; they are not full end-to-end costs. Generation pairs are input/output tokens, respectively, and are not material counts. The evidence verdicts below come from the independent saved-material audit, not from token counts.

| Case | Numbered first / full status | Numbered full-material tokens (fine / grouped) | Keyword material tokens | Fine-stage generation input / output | Grouped-stage generation input / output | Independent evidence verdict |
|---|---|---:|---:|---:|---:|---|
| crw01 | resolved / resolved | 1,319 / 1,128 | 2,096 | 18,393 / 13 | 3,992 / 138 | Numbered grouped material supports the core failure-chain and bounded 4/8-concurrency conclusion, but misses the stated 18-request overall scope; it does not pass the strict scope-completeness gate. The keyword material does not support the question. |
| ll01 | resolved / resolved | 3,527 / 805 | 2,056 | 26,867 / 19 | 6,631 / 83 | Numbered grouped material passes the asked mechanism-evidence gate, including tensor-mode experimental status and the Hexagon single-session mapping condition. It is not a complete deployment guide. The keyword material does not support the question. |
| mc01 | format rejected / full stage not called | N/A / N/A | 1,967 | 31,669 / 347 | N/A | Numbered material is N/A because the first-stage response was a JSON array rejected by the required format—not zero. The keyword material does not support the asked evidence. |

**Evidence gate:** no question has both a complete numbered material and a complete keyword control. Therefore this comparison supports **no paired efficiency conclusion and no final-answer test**. In particular, missing evidence in the saved partial keyword material does not establish that the wider Wiki contains no evidence.

## Control and audit qualifications

- The keyword control’s crw01 command first failed in the runner before search (`runMigrations is not defined`). After the runner correction, the record shows **one actual Wiki lookup**. The saved crw01 `status.json` was subsequently manually corrected to classify the fallback/materialization status; this was not another lookup.
- The keyword material-token values are crw01 **2,096**, ll01 **2,056**, and mc01 **1,967**. All three keyword records say `partial=true` and `truncated=true`; do not treat them as complete control evidence.
- Numbered full-material values are fine/grouped: crw01 **1,319 / 1,128**, ll01 **3,527 / 805**, and mc01 **N/A / N/A**. The generation usages above are separate model-call usage, not a combined cost comparison. No total-cost or answer-quality claim follows from these numbers.

## Out-of-scope model-test record correction

The out-of-scope target `/home/g0/ttt/测试数据/qwen3.8-flash-next-nvfp4.md` was restored to its pre-change blob, **`e2948e772211179170575be77cfd4374e9e878fb`**. Auto-sync commit **`071761e6166870fa8f4c7858c14a878200cf229d`** contains exactly the target restoration and this backup:

`/home/g0/ttt/测试数据/报告/backups/qwen3.8-flash-next-nvfp4.md.before-held-out-revert-20261125T172312Z.bak`

Read-only verification confirmed the target’s current blob is still the pre-change blob; the backup preserves the pre-restoration blob. No further Git surgery was performed for this report.

## Conclusion and next priority

A blind rerun of the same method is **not the next priority**: the saved evidence already fails the paired-completeness gate. Any next work should first improve evidence retention and obtain complete control material, before making efficiency or answer-quality claims.

## Sources and saved records

Primary reports consulted:

- `/home/g0/ttt/测试数据/报告/model-tuner-20261125-b84e-held-out-wiki-numbered-control-wiki.md`
- `/home/g0/ttt/测试数据/报告/scout-20261126-9e31-held-out-blindness-scope-audit-wiki.md`
- `/home/g0/ttt/测试数据/报告/scout-20261126-b7c2-held-out-material-evidence-wiki.md`
- `/home/g0/ttt/测试数据/报告/worker-20261125-ac4f-held-out-wiki-keyword-control.md`

Saved records checked:

- `records-held-out/numbered-20261125T165927Z-aab91237/` — each case’s `run.json`, saved fine/grouped files where present, and the seven material-count `*-result.json` records.
- `records-held-out/keyword-20261125T125500Z-bf373957/{crw01,ll01,mc01}/` — each `status.json` and `material.txt`.

No new tests, model, count, health, network, or credential calls were made. No code, fixture, Wiki, or prior experiment artifact was changed by this report task.
