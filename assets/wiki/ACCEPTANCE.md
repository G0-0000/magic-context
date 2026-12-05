# Rebuilt Ontology Acceptance

Scope: the current rebuilt ontology after Waves 1–5, with 50 project cards (36 verified, 14 candidate), including 13 models cards, and seven direct `omit` relationships. Reviews are format/evidence consistency checks, not whole-Wiki source verification, runtime proof or retrieval-quality results. B23 final ledger reconciliation is READY.

## Initial three-card snapshot (historical)

The following checks apply only to the original Pi, pi-subagents and 9router sample, not to the current 50-card inventory.

### Initial-sample checks

| Check | Result | Evidence / qualification |
|---|---|---|
| pi-subagents is an independent project | Pass | Own card in `extensions`; independent status is explicitly owner-confirmed. Wiki sources confirm a separately named Pi plugin, but do not themselves state the ontology rule. |
| Obsolete Pi component claim removed | Pass | No `component_of` row or note; the only direct relation is `pi-subagents plugin_of pi`. |
| Primary categories match owner decisions | Pass | Pi → `agents`; pi-subagents → `extensions`; 9router → `inference`. |
| Category relations stay compact | Pass | Only `extensions plugin_of agents` and `models runs_on inference`; no inverse duplicates or pairwise expansion. |
| Direct project relations stay sparse | Pass | In this initial snapshot, one owner/source-supported row; no Pi/9router pair inferred from co-occurrence. |
| Established aliases only | Pass | Pi includes `pi` and the previously owner-confirmed `pi-coding-agent`; 9router includes observed `9Router`; `pi-subagent` is not stored as an alias. |
| Summaries have direct source support | Pass | Parent rechecked `agent/pi/README.md`, `plugin/pi-subagents.md`, `infra/9router/README.md` and related source pages. |
| Source-root and representative-doc fields are populated | Pass | Each initial sample card has a small bounded set; path existence was not rechecked in B23, and these are not complete project inventories. |
| Canonical terms are specific | Pass | The overly generic `/v1` draft term was rejected; 9router instead records source-backed `/api/quota`. No full term dictionary was generated. |
| No universal compatibility inference | Pass | Category and direct rows explicitly disclaim universal compatibility, installation and runtime proof. |
| Routine prompt stays compact | Pass by construction | Initial project cards expose only id/name/category/summary/non-empty aliases; the initial sole direct row is `prompt_policy: omit`. Token size was not measured. |

### Initial-sample corrections made during parent review

- Restored `pi-coding-agent` as a Pi alias, retaining `@earendil-works/pi-coding-agent` as the package term.
- Replaced the draft's generic 9router `/v1` term with `/api/quota`, directly supported by `infra/9router/gitbook/en/features/quota-tracking.md:558-565`.
- Removed the upgrade record from pi-subagents' representative-document list while retaining it as supplementary identity evidence.
- Kept the useful direct `pi-subagents plugin_of pi` fact in storage but excluded it from the routine prompt.

### Initial-sample limits (historical)

- At this snapshot, three initial samples plus ten Wave 1 cards did not establish whole-Wiki project coverage; later wave results are recorded below.
- The then-reported Wiki HEAD was `6f502a9933c2e2497bcb9382a69a672014494f9c`; working-tree cleanliness was not checked.
- No token count, model run, FFF query, retrieval ranking or downstream answer evaluation was performed.
- No current installation, runtime compatibility or supported-version assertion was made.
- Generation was still in progress at this snapshot. Waves 1–5 are now integrated, while explicit unresolved candidates remain listed in COVERAGE.md.
- The multi-query FFF retrieval program remains deferred until ontology approval.

## Wave 1 integration

- Ten cards were integrated after the consolidated FORMAT/CONSISTENCY review: OpenCode, Kimi Code, pi-provider-kimi-code, Magic Context, GBrain, CRW, ggmlc, llama.cpp, Strata and vLLM.
- Three direct `omit` rows were added: pi-provider-kimi-code→Pi, Magic Context→Pi and Magic Context→OpenCode. The proposed oh-my-opencode-slim row was excluded because its subject card was not reviewed.
- Format corrections included empty Kimi Code aliases, neutral Strata/vLLM summaries, bounded representative docs, consistent Strata evidence paths and removal of GGUF from llama.cpp-owned terms.
- CRW remains `status: candidate` with an unresolved services category, and Magic Context package-path/bare-alias questions remain unresolved. At Wave 1, 1Cat-vLLM was still pending B24; Wave 3 below records its later acceptance as an independent verified card.
- Reviewer report: `/home/g0/ttt/测试数据/报告/reviewer-20261201-wave1-wiki-ontology-review-wiki.md`.
- Review was deliberately limited to fields, document shape, allowed values and obvious cross-report collisions. It did not re-check Wiki sources, evidence line by line, runtime compatibility or whole-Wiki coverage.

## Wave 2 integration

- Twelve cards were integrated: FFF, AFT, Pi MCP Adapter, Subagent Workbench, CCteam-creator, CC-Switch CLI, CC Switch, CCG Gateway, RTK, OmniRoute, pi-open-tui and pi-curated-themes.
- Eight cards retain scout-reported `verified`; CCteam-creator, CC-Switch CLI, CC Switch and RTK remain `candidate`. The two CC-Switch categories and RTK category are unresolved.
- Three direct `omit` rows were added: RTK→OpenCode, pi-open-tui→Pi and pi-curated-themes→Pi. RTK's row does not promote its candidate category.
- Format corrections included empty CCteam-creator aliases, a string-valued Workbench term evidence anchor, project-side category anchors and removal of misleading coverage-summary wording from integrated records.
- `COVERAGE.md` now records B14–B16 root mappings, methods, exclusions and unresolved candidates. LocalAI remains excluded and is not queued despite the B16 scout suggestion.
- At Wave 2, noheadroom and WeKnora were queued as B25/B26; Wave 4 below records their acceptance. Headroom remains excluded. Ark and xAI remain no-card candidates; Responses API is non-project material; B32 later accepted Laya only as a verified model-family card.
- Reviewer report: `/home/g0/ttt/测试数据/报告/reviewer-20261201-wave2-wiki-ontology-review-wiki.md`.
- Review was FORMAT/CONSISTENCY only. No Wiki source re-check, evidence-line verification, runtime test or full semantic coverage audit was performed.

## Wave 3 integration

- Seven cards were integrated: Qwen3-Embedding-4B, Qwen3-Reranker-4B, Context Mode, KIOKU, SoL-Pi, MemPalace and 1Cat-vLLM. The two Qwen cards and 1Cat-vLLM are `verified`; the other four remain `candidate`.
- No direct project relation was added. The integrated total is 32 cards and seven direct `omit` rows.
- 1Cat-vLLM is now independent from vLLM, with only its software pointer and two dedicated backend documents as source roots. vLLM's B24-pending note was updated to reference the accepted card.
- `COVERAGE.md` now records every assigned root: B17–B22 and B24. LocalAI remains excluded only; B19's partial itemization and B21's unconfirmed HEAD remain explicit limits.
- At Wave 3, discovered follow-ups were queued separately; Waves 4–5 below record their card/no-card dispositions. Research methods and article-only model mentions are not accepted cards.
- Reviewer report: `/home/g0/ttt/测试数据/报告/reviewer-20261201-wave3-wiki-ontology-review-wiki.md`.
- Review was FORMAT/CONSISTENCY only. No source re-check, runtime test or full semantic coverage audit was performed.

## Wave 4 integration

- Thirteen cards were integrated: noheadroom, WeKnora, Code Review Graph, LiteLLM, OpenSpec, OpenSpace, llm-wiki-skill, Qwen3-ASR-1.7B, Qwen3-TTS-0.6B, Ornith-1.0-35B, Ornith-1.5-35B-A3B, Qwopus-35B-A3B and Laya.
- Ten cards are `verified`; Code Review Graph, OpenSpec and Qwopus remain `candidate`. Qwopus uses an explicitly provisional summary because its page-title/body name mapping is unresolved.
- No direct relation was added. The integrated total is 45 cards and seven direct `omit` rows.
- LiteLLM's category rationale now points to its centralized model gateway, not a reversed service/model rule. Evidence paths were normalized to Wiki-relative paths and `CATEGORIES.md`.
- oh-my-claudecode, Ark and xAI remain unresolved no-card candidates. Responses API material is non-project content; Laya is accepted only as a model family.
- Source snapshots remain separate: B26/B29 `f5e29907d0ad730cab49966bd959cd5da3942713`; B25/B28/B30/B31/B32 `6f502a9933c2e2497bcb9382a69a672014494f9c`; B27 unconfirmed. No clean-tree or runtime claim is made.
- Reviewer report: `/home/g0/ttt/测试数据/报告/reviewer-20261201-wave4-wiki-ontology-review-wiki.md`.
- Review was FORMAT/CONSISTENCY only. No source re-check, runtime test or full semantic coverage audit was performed.

## Wave 5 integration

- Five model cards were integrated: verified Bonsai-8B, GPT-OSS-20B and LFM2.5-8B-A1B; candidate North-Mini-Code-1.0 and Ternary-Bonsai-27B.
- Seven no-card dispositions were recorded: Agents-A1 35B APEX, Gemma 4 12B, Gemma 4 26B-A4B, MiniCPM5-Fable5, Jina Reranker v3.5, Qwen3.8-27B GPTQ Int4 Ark and Qwythos-9B.
- Candidate summaries explicitly preserve unresolved portable identity/lineage. No aliases or direct relations were added.
- Integrated totals are 50 cards (36 verified, 14 candidate), 13 models cards and seven direct `omit` rows.
- B35's complete report was delivered inline because its designated report file is absent; its HEAD remains unconfirmed. Other report HEADs stay per batch in COVERAGE.md.
- Reviewer report: `/home/g0/ttt/测试数据/报告/reviewer-20261201-wave5-wiki-ontology-review-wiki.md`.
- Review was FORMAT/CONSISTENCY only. No source re-check, runtime test or full semantic coverage audit was performed.

## B23 final reconciliation

- Final verdict: **READY**. Static review confirmed 50 cards (36 verified, 14 candidate), 13 models cards, 28 fully shaped terms and seven six-field direct `plugin_of` rows, all `prompt_policy: omit`.
- COVERAGE.md now has B01–B13 and B33–B40 batch indexes, current B25/B26/B32 pointers, and 1cat-vllm's three source roots. Historical queue wording is distinguished from current dispositions.
- The initial three-card acceptance table is explicitly historical; populated path fields are not represented as B23 path-existence verification.
- Final reports: `/home/g0/ttt/测试数据/报告/reviewer-20261201-b23-final-wiki-ontology-consistency-wiki.md`, `/home/g0/ttt/测试数据/报告/reviewer-20261201-b23-final-wiki-ontology-recheck-wiki.md`, and `/home/g0/ttt/测试数据/报告/reviewer-20261201-b23-final-wiki-ontology-confirm-wiki.md`.
- B23 was FORMAT/CONSISTENCY only. No Wiki source re-check, path-existence test, runtime test or retrieval evaluation was performed.
