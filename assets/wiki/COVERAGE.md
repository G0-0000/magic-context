# Wiki Project-Card Coverage Ledger

Status: Waves 1–5 coverage records integrated, with 50 project cards and seven direct relations. This is a path/metadata and targeted-identity-reading ledger, not a claim that every page was read or semantically audited. B23 final format reconciliation is READY.

Source reports carry their own HEAD and working-tree limits. B10 and B16 did not independently confirm the current source HEAD; no card header value is substituted for those missing observations.

## Coverage buckets

Every inspected root is mapped to one or more of these buckets:

- **Accepted card:** represented by an integrated project card.
- **Candidate:** an independent identity or category still needs a bounded batch.
- **Non-project material:** protocol, concept, comparison, operational, historical, configuration or feature material belonging under an existing card or outside the project ontology.
- **Excluded:** an operator exclusion remains in force and is not reopened by a scout proposal.

## B01–B13 — initial card-batch index

| Batch | Integrated disposition |
|---|---|
| B01 | OpenCode verified; relation to an unreviewed subject excluded. |
| B02 | Kimi Code and pi-provider-kimi-code verified; Kimi client aliases removed. |
| B03 | Magic Context verified; Pi package-path and bare-alias questions remain unresolved. |
| B04 | GBrain verified. |
| B05 | ggmlc verified; CRW remains candidate with unresolved services category. |
| B06 | llama.cpp verified; GGUF is not an owned term. |
| B07 | Strata verified after format corrections. |
| B08 | vLLM verified; B24 later integrated independent verified 1cat-vllm. |
| B09 | FFF and AFT verified; no new direct rows. |
| B10 | pi-mcp-adapter verified; MCP protocol is not a project; source HEAD limit retained. |
| B11 | Subagent Workbench verified; CCteam-creator candidate. |
| B12 | CC-Switch CLI and CC Switch remain separate candidate cards with unresolved categories. |
| B13 | CCG Gateway verified; RTK candidate with an RTK→OpenCode `omit` row. |

## B14 — agent/ and software/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b14-wiki-agent-software-coverage-wiki.md`.

- Path inventory: 122 tracked Markdown paths under `agent/` and 18 under `software/`; 140 total. The agent documentation tree was not read page by page.
- Accepted mappings: Pi, OpenCode, Kimi Code, Magic Context, pi-subagents, 9router, FFF, GBrain, llama.cpp, Strata and vLLM.
- New integrated card: `omniroute`; `software/omniroute-embedded-services.md` is its feature/architecture material, not another project.
- Resolved by B24: `software/1cat-vllm.md` now maps to the independent `1cat-vllm` card; it is not a vLLM alias.
- Exclusions retained: Headroom, Milvus, LocalAI, oh-my-opencode-slim and Orca.
- Non-project material: agent operational records, identity/configuration/problem pages and software feature pointers do not create projects by themselves.
- No additional B25+ candidate was accepted from B14.

## B15 — plugin/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b15-wiki-plugin-coverage-wiki.md`.

- Path inventory: 343 file/directory entries and 301 Markdown files. Coverage used path/metadata inventory plus targeted identity reading, not 301 full-page reviews.
- Accepted mappings: FFF, Magic Context, pi-subagents, pi-provider-kimi-code and pi-mcp-adapter; MCP protocol/configuration material is not a project.
- New integrated cards: `pi-open-tui` and `pi-curated-themes`, each with a direct `plugin_of pi` storage row.
- Exclusions retained: oh-my-opencode-slim and pi-cache-optimizer.
- Resolved by B25: `noheadroom` is now an independent verified card. The separate Headroom exclusion remains closed.
- Non-project material: the local `rtk.ts` delegation page is not a separate plugin-package card; the RTK project card remains independent.
- Remaining limit: deep `plugin/pi/` material was not read page by page; future candidates require product identity and source/install evidence, not one card per physical leaf.

## B16 — backend/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b16-wiki-backend-coverage-wiki.md`.

- Top-level inventory: 13 directories plus `ark-responses-api.md`; no recursive full-file count or full-page audit was claimed.
- Accepted mappings: Magic Context, GBrain, CRW, ggmlc, llama.cpp, Strata and vLLM. No new card or direct relation was integrated.
- Resolved by B24: 1Cat-vLLM has an independent verified `1cat-vllm` card with three source roots: one `software/` pointer plus two dedicated backend documents. No pending 1Cat-vLLM state remains.
- Resolved by B26: WeKnora is an independent verified services card.
- Resolved by B32: Laya is an accepted verified model-family card; Responses API material is non-project content; Ark platform identity and xAI independent service scope remain no-card candidates. Backend Laya pages remain deployment/service material, not another Laya model card.
- `backend/pi/` is mixed provider/protocol material, not a new project by directory name.
- **LocalAI remains excluded.** The scout's B25+ suggestion is overridden by the existing operator exclusion; it is not queued, drafted or related.
- Other exclusions remain unchanged.

## B17 — infra/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b17-wiki-infra-coverage-wiki.md`.

- Scout-reported inventory: 1,365 Markdown paths, including three direct-root files. Coverage used path/metadata inventory and targeted identity reading, not full-page review.
- Accepted mappings: 9router, GBrain, Magic Context, CRW, Subagent Workbench, llama.cpp and vLLM. No new card, relation or B27+ candidate.
- GitHub direct-fetch material is operational/research content; build and experiment records belong to their projects.
- Orca, Headroom and Milvus remain excluded.

## B18 — models/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b18-wiki-models-coverage-wiki.md`.

- Scout-reported inventory: 21 Markdown files, all with reading records; long model cards received targeted identity reading. No model was executed.
- Integrated verified cards: `qwen3-embedding-4b` and `qwen3-reranker-4b`.
- Duplicate source handling: the two Ornith 1.5 documents describe one identity, not two cards; Ornith 1.0 and 1.5 are not aliases.
- Backend, user, hardware, quantization, benchmark and provider material does not create additional model cards.
- Remaining model-family and identity leads are registered under B27+ rather than treated as accepted cards.

## B19 — ideas/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b19-wiki-ideas-coverage-wiki.md`.

- Scout-reported inventory: 235 paths and 34 Markdown files. The report's itemized sublists are not treated as a complete path-by-path reconciliation.
- Existing cards retain their states: CCteam-creator, CC-Switch CLI, CC Switch, CCG Gateway and RTK.
- Integrated candidate cards: `context-mode` and `kioku`; no direct relation was added because no Claude Code endpoint card exists.
- B27+ leads: Code Review Graph, LiteLLM, OpenSpec and oh-my-claudecode. Other article/practice/repository mirrors remain unresolved subject material, not accepted cards.
- Existing exclusions remain closed; oh-my-claudecode is not the excluded oh-my-opencode-slim.

## B20a — articles/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b20a-wiki-articles-coverage-wiki.md`.

- Three agent-written articles were read: MoE comparison, MLP Memory research method and Claude model selection.
- All are non-project comparison/research/guide material; no new card or relation.
- MLP Memory is a research topic, not a queued project. MoE and Claude names are model-family leads only and require independent identity sources before any card.

## B20b — atoms/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b20b-wiki-atoms-coverage-wiki.md`.

- Scout-reported inventory: 1,571 Markdown files in 32 date directories. Nineteen model-source atoms were read; the remaining 1,552 were not reviewed page by page.
- Atoms map to existing project/topic owners or non-project knowledge fragments. Names, co-occurrence and measurements do not create cards or relations.
- Existing candidates and exclusions remain unchanged. Accepted Qwen cards are not requeued; Qwopus3.6-35B-A3B is not automatically an alias of qwopus-35b-a3b.

## B21 — bench/, concepts/, decision/

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b21-wiki-bench-concepts-decision-coverage-wiki.md`.

- Scout-reported inventory: 23 bench Markdown files; 452 concepts Markdown files/540 path entries; 20 decision Markdown files. Coverage used path/metadata inventory and targeted identity reading.
- Integrated candidate cards: `sol-pi` and `mempalace`. No direct relation was added.
- B27+ leads: OpenSpace and llm-wiki-skill; they remain distinct from OpenSpec.
- Existing project mirrors, benchmarks, protocols, comparisons and selection records do not create additional cards. WeKnora remains B26.
- **B21 did not confirm source HEAD or working-tree state.** No other batch's HEAD is backfilled into this record.

## B22 — exp/, extracts/, direct-root files

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b22-wiki-exp-extracts-root-coverage-wiki.md`.

- Scout-reported inventory: 81 exp Markdown files; seven extract receipts containing 493 proposed records; zero direct-root Markdown files.
- Experience records, temporary shims and extraction receipts are operational/non-project material. No new card, relation or B27+ candidate.
- **LocalAI and Headroom appear only in the excluded bucket.** LocalAI is not an accepted or candidate card.
- Receipt counts are not deduplicated knowledge/project counts.

## B24 — 1Cat-vLLM

Report: `/home/g0/ttt/测试数据/报告/scout-20261201-b24-wiki-1cat-vllm-card-wiki.md`.

- Integrated independent verified card `1cat-vllm`; no alias or direct relation to vLLM.
- Source roots are limited to `software/1cat-vllm.md` and the two dedicated 1Cat documents, not the whole `backend/vllm/` directory.
- Earlier B14/B16 pending pointers are resolved; their historical pending wording remains in the original reports.

## B25–B32 — discovered candidate dispositions

Reports: `scout-20261201-b25…b32…` under `/home/g0/ttt/测试数据/报告/`; consolidated review: `/home/g0/ttt/测试数据/报告/reviewer-20261201-wave4-wiki-ontology-review-wiki.md`.

- B25: integrated independent verified `noheadroom` card with its npm package term. Headroom remains excluded; no relation was added.
- B26: integrated independent verified `weknora` services card; its memory feature is not the whole product. Report HEAD `f5e29907d0ad730cab49966bd959cd5da3942713`.
- B27: integrated candidate `code-review-graph` with unresolved primary category and verified `litellm` inference card. Source HEAD remains unconfirmed; no MCP/host or SDK/gateway relation was invented.
- B28: integrated candidate `openspec` with unresolved primary category. oh-my-claudecode remains a no-card candidate because its product identity/install boundary is unsupported; it is not merged with excluded oh-my-opencode-slim.
- B29: integrated verified `openspace` and `llm-wiki-skill` extensions cards. OpenSpace remains distinct from OpenSpec. Report HEAD `f5e29907d0ad730cab49966bd959cd5da3942713`.
- B30: integrated verified `qwen3-asr-1.7b` and `qwen3-tts-0.6b` model cards; no backend relations.
- B31: integrated verified `ornith-1.0-35b` and `ornith-1.5-35b-a3b`, plus candidate `qwopus-35b-a3b`. Ornith generations are distinct; Qwopus's name/version mapping and aliases remain unresolved.
- B32: integrated verified `laya` model-family card. Responses API/endpoints/Coding Plan material is non-project content; Ark platform identity and xAI independent service scope remain no-card candidates. Laya SDK, ggmlc runner, hosted services and Jev are not merged into the model card.
- Wave 4 added 13 cards and no direct relations. B25/B28/B30/B31/B32 report HEAD `6f502a9933c2e2497bcb9382a69a672014494f9c`; B26/B29 report `f5e29907d0ad730cab49966bd959cd5da3942713`; B27 is unconfirmed. These snapshots are not normalized into one HEAD.

## B33–B40 — remaining model-page dispositions

Consolidated review: `/home/g0/ttt/测试数据/报告/reviewer-20261201-wave5-wiki-ontology-review-wiki.md`.

| Batch | Integrated disposition |
|---|---|
| B33 | Bonsai-8B verified card; Agents-A1 35B APEX no-card retired-label candidate. |
| B34 | Gemma 4 12B and Gemma 4 26B-A4B are separate no-card local-quantization candidates. |
| B35 | GPT-OSS-20B and LFM2.5-8B-A1B verified cards; inline report, HEAD unconfirmed. |
| B36 | North-Mini-Code-1.0 candidate card; MiniCPM5-Fable5 no-card candidate. |
| B37 | Jina Reranker v3.5 no-card candidate. |
| B38 | Qwen3.8-27B GPTQ Int4 Ark no-card checkpoint/deployment disposition. |
| B39 | Qwythos-9B no-card candidate. |
| B40 | Ternary-Bonsai-27B candidate card with unresolved model/build boundary. |

- Five integrated model cards: verified `bonsai-8b`, `gpt-oss-20b`, `lfm2.5-8b-a1b`; candidate `north-mini-code-1-0`, `ternary-bonsai-27b`. The two candidate summaries explicitly preserve unresolved portable identity/lineage.
- Seven no-card dispositions: Agents-A1 35B APEX (retired local deployment label), Gemma 4 12B and 26B-A4B (local quantization experiments), MiniCPM5-Fable5 (local experiment/name relation unresolved), Jina Reranker v3.5 (service record without confirmed portable identity), Qwen3.8-27B GPTQ Int4 Ark (specific checkpoint/deployment), and Qwythos-9B (identity/lineage unconfirmed).
- These no-card dispositions are unresolved candidates, not operator exclusions or assertions that the models do not exist. They receive no IDs, aliases or direct relations.
- No direct relations were added. Integrated totals are 50 cards (36 verified, 14 candidate), 13 models cards and seven direct `omit` rows.
- B33/B34/B37/B38/B39/B40 report HEAD `6f502a9933c2e2497bcb9382a69a672014494f9c`; B36 reports `f5e29907d0ad730cab49966bd959cd5da3942713`; B35 HEAD is unconfirmed and its complete report was delivered inline because the designated report file is absent.

## Cross-root unresolved queue

- The seven Wave 5 no-card candidates remain pending independent identity material; article-only MoE/Claude names remain model-family leads, not accepted cards.
- oh-my-claudecode product identity, Ark platform identity and xAI independent service scope remain unresolved no-card candidates; no repeat batch is justified without better identity material.
- pi-fff is not an accepted independent card or relation.
- Candidate categories/scopes remain unresolved for CRW, CC-Switch CLI, CC Switch, RTK, CCteam-creator, Context Mode, KIOKU, SoL-Pi, MemPalace, Code Review Graph, OpenSpec, Qwopus, North-Mini-Code-1.0 and Ternary-Bonsai-27B; Magic Context package-path/alias questions also remain.
- Existing exclusions remain closed: Headroom, LocalAI, Milvus, Orca, oh-my-opencode-slim and pi-cache-optimizer.

## Final reconciliation

All assigned top-level roots have coverage records, Wave 5 model dispositions are integrated, and B23 final cross-batch format reconciliation is READY. This does not turn format acceptance into source or runtime verification. Article-only B41+ names remain unassigned leads, not missing accepted cards.
