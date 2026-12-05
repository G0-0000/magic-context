# Rebuilt Wiki Ontology Rolling Generation Plan

Status: Waves 1–5 are integrated after consolidated format reviews, for 50 project cards (36 verified, 14 candidate) and seven direct `omit` relations. Wave 5 added five model cards and seven no-card dispositions. Materials are complete and B23 final format reconciliation is READY. Waves 1–5 contain 50 project cards (36 verified, 14 candidate), including 13 models cards, and seven direct `omit` relations. Retrieval-program implementation remains deferred.

## Working rules

- Read `SCHEMA.md`, `CATEGORIES.md` and the accepted samples in `PROJECT-CARDS.md` before drafting.
- Scouts investigate primary Wiki sources and write complete draft cards in their own reports. They do not edit ontology files.
- Wait for every scout in the current wave, then give all wave reports to one reviewer for a consolidated FORMAT/CONSISTENCY review only: required fields, document shape, allowed category/relation values, compact prompt fields and obvious duplicate IDs/aliases.
- The reviewer does not re-open Wiki sources, verify evidence line by line, or investigate runtime/compatibility. Scout evidence remains scout-reported; unresolved factual questions stay explicitly marked.
- Resolve format findings before integration. The parent is the only ontology writer: it normalizes fields and integrates the accepted wave, then starts the next eight-scout wave.
- Existing sample cards `pi`, `pi-subagents` and `9router` are complete and must not be duplicated.
- Keep the five categories fixed. Report a classification conflict instead of creating a sixth category.
- Independent plugins receive independent cards. Aliases identify the same project; they are not relationships.
- Direct project relations remain sparse, source/owner-supported and retrieval-relevant. Default `prompt_policy` is `omit`. Do not infer pairs from names, paths or co-occurrence.
- Do not reopen the operator exclusions recorded in the old catalogue. Excluded material belongs in coverage accounting, not new active cards.
- `verified` concerns documentary identity only, never current installation, runtime compatibility or support.
- Coverage scans may use path/metadata inventory plus targeted source reading. A new independent named software/service artifact requires a source-grounded card draft; concepts, experiments and mentions of existing projects do not automatically become projects.
- Newly discovered projects are appended as B24+ batches. No scout may expand its assigned root/project boundary on its own.
- Every report states source HEAD, exact evidence anchors, unresolved candidates and coverage limits. No clean-working-tree claim without an actual status check.

Report pattern: `/home/g0/ttt/测试数据/报告/scout-20261201-<batch>-wiki-<subject>-wiki.md`.

## Wave queue

| Batch | Type | Assigned projects or coverage seam | State |
|---|---|---|---|
| B01 | Card | OpenCode | Wave 1 integrated; unreviewed-subject relation excluded |
| B02 | Cards | Kimi Code; pi-provider-kimi-code | Wave 1 integrated; Kimi Code client aliases removed |
| B03 | Card | Magic Context, including pi-magic-context identity | Wave 1 integrated; alias/package-path questions remain unresolved |
| B04 | Card | GBrain | Wave 1 integrated |
| B05 | Cards | CRW including fastcrw; ggmlc | Wave 1 integrated; CRW remains candidate services |
| B06 | Card | llama.cpp | Wave 1 integrated; GGUF removed from owned terms |
| B07 | Card | Strata | Wave 1 integrated after format corrections |
| B08 | Card | vLLM | Wave 1 integrated; B24 later integrated independent verified 1cat-vllm |
| B09 | Cards | FFF; AFT | Wave 2 integrated; no new direct rows |
| B10 | Card / distinction | pi-mcp-adapter; MCP protocol is not a project | Wave 2 integrated; source HEAD limit retained |
| B11 | Cards | Subagent Workbench; CCteam-creator | Wave 2 integrated; CCteam-creator candidate, invocation alias removed |
| B12 | Cards / identity check | CC-Switch CLI; CC Switch | Wave 2 integrated as two candidate cards; services categories unresolved |
| B13 | Cards | CCG Gateway; RTK | Wave 2 integrated; RTK candidate and RTK→OpenCode omit row added |
| B14 | Coverage + cards | `agent/`; `software/` | Wave 2 integrated; OmniRoute added, coverage ledger recorded |
| B15 | Coverage + cards | `plugin/` | Wave 2 integrated; two Pi cards/rows added; B25 later integrated noheadroom |
| B16 | Coverage + cards | `backend/` | Wave 2 coverage integrated; LocalAI excluded; B26/B32 later resolved WeKnora/Laya |
| B17 | Coverage + cards | `infra/` | Wave 3 coverage integrated; no new cards/rows/candidates |
| B18 | Coverage + cards | `models/` | Wave 3 integrated two Qwen cards; B30–B40 later recorded remaining model dispositions |
| B19 | Coverage + cards | `ideas/` | Wave 3 integrated Context Mode/KIOKU; B27/B28 later recorded named-candidate dispositions |
| B20a | Coverage + cards | `articles/` | Wave 3 coverage integrated; three non-project articles, model leads only |
| B20b | Coverage + cards | `atoms/` | Wave 3 coverage integrated; 1,571 atoms, no new cards/rows |
| B21 | Coverage + cards | `bench/`; `concepts/`; `decision/` | Wave 3 integrated; SoL-Pi and MemPalace candidates, source HEAD limit retained |
| B22 | Coverage + cards | `exp/`; `extracts/`; direct-root files | Wave 3 coverage integrated; LocalAI excluded only, no new candidates |
| — | Discovered cards | Up to two bounded B24+ batches discovered by earlier waves | Wave 3 reserve |
| B23 | Final review | Cross-batch aliases, duplicates, direct relations and ledger coverage | READY after final wording confirmation; not a source-coverage batch |
| B24 | Discovered card candidate | 1Cat-vLLM branch identity | Wave 3 integrated as independent verified card with narrowed roots |
| B25 | Discovered card candidate | noheadroom; Headroom excluded | Wave 4 integrated as independent verified card |
| B26 | Discovered card candidate | WeKnora | Wave 4 integrated as verified services card; HEAD f5e2990 retained |
| B27 | Discovered cards | Code Review Graph; LiteLLM | Wave 4 integrated; CRG candidate, LiteLLM verified inference; HEAD unconfirmed |
| B28 | Discovered cards | OpenSpec; oh-my-claudecode | Wave 4 integrated OpenSpec candidate; oh-my-claudecode remains no-card unresolved |
| B29 | Discovered cards | OpenSpace; llm-wiki-skill | Wave 4 integrated as two verified extensions cards; HEAD f5e2990 |
| B30 | Model cards | Qwen3-ASR-1.7B; Qwen3-TTS-0.6B | Wave 4 integrated as two verified model cards |
| B31 | Model cards | Ornith 1.0/1.5; Qwopus-35B-A3B | Wave 4 integrated; two verified Ornith cards and Qwopus candidate |
| B32 | Subject-boundary check | Ark/Responses API; xAI; Laya | Wave 4 integrated Laya verified model; Ark/xAI remain no-card unresolved |
| B33 | Model cards | Agents-A1-35B; Bonsai-8B | Wave 5 integrated Bonsai verified; Agents-A1 no-card candidate |
| B34 | Model cards | Gemma4-12B; Gemma4-26B-A4B | Wave 5 integrated two no-card candidate dispositions |
| B35 | Model cards | GPT-OSS-20B; LFM2.5-8B-A1B | Wave 5 integrated two verified cards; inline report, HEAD unconfirmed |
| B36 | Model cards | MiniCPM5-Fable5; North-Mini-Code | Wave 5 integrated North candidate card; MiniCPM no-card candidate |
| B37 | Model identity | Jina Reranker v3.5 | Wave 5 integrated no-card candidate disposition |
| B38 | Subject boundary | Qwen3.8-27B GPTQ Int4 Ark | Wave 5 integrated no-card checkpoint/deployment disposition |
| B39 | Model identity | Qwythos-9B naming/identity | Wave 5 integrated no-card candidate disposition |
| B40 | Model identity | Ternary-Bonsai-27B model/build boundary | Wave 5 integrated one candidate card |
| B41+ | Article-only model leads | MoE/Claude names from articles; no card without independent identity material | Unassigned |

## Completion rule

Generation is not complete merely because B01–B13 are integrated. Completion requires:

1. All old active catalogue rows are represented as accepted cards, candidates with explicit limits, or documented exclusions.
2. Every top-level source root and direct-root files have a coverage record.
3. Newly discovered independent projects have integrated cards or explicit unresolved status.
4. Canonical IDs and aliases have no unresolved collisions.
5. Direct relationships are reviewed across batches and contain no obsolete `pi-subagents component_of pi` claim.
6. Coverage distinguishes accepted projects, unresolved candidates, non-project subject material and excluded material without claiming every page was read.
7. `PROJECT-CARDS.md`, `PROJECT-RELATIONSHIPS.md`, `COVERAGE.md`, `ACCEPTANCE.md` and this ledger reflect the same final state.
