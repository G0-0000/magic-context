# Rebuilt Wiki Project Cards

Status: integrated project cards from the initial samples and Waves 1–5. Whole-Wiki coverage and discovered candidates are reconciled in COVERAGE.md. All Wiki evidence paths below are relative to `/home/g0/wiki-sources`. The source repository HEAD reported during initial drafting was `6f502a9933c2e2497bcb9382a69a672014494f9c`; individual reports carry narrower source-snapshot limits and this does not assert a clean working tree.

`verified` means the documented identity has source support. It does not assert installation, current operation or runtime compatibility. Owner decisions are identified separately from source statements.

## Pi

```yaml
id: pi
name: Pi
category: agents
summary: Pi is a minimal terminal coding-agent harness for interactive and programmatic use, extensible through extensions, skills, prompt templates, and packages.
aliases:
  - pi
  - pi-coding-agent
source_roots:
  - software/pi.md
  - agent/pi/
representative_docs:
  - software/pi.md
  - agent/pi/README.md
terms:
  - name: "@earendil-works/pi-coding-agent"
    kind: other
    project: pi
    aliases: []
    evidence: "agent/pi/README.md:8, 15, 66"
    status: verified
status: verified
evidence:
  identity:
    - "agent/pi/README.md:15, 19"
    - "software/pi.md:12-18"
  summary:
    - "agent/pi/README.md:15, 19"
  aliases:
    - "Lowercase pi is an observed casing variant: software/pi.md:3, 12; agent/pi/README.md:15."
    - "pi-coding-agent is an owner-confirmed Pi grouping and the unscoped package/project name: ../PROJECT-CATALOG.md:59; agent/pi/README.md:8, 15, 66."
  category:
    - "Owner decision: Pi belongs to agents; CATEGORIES.md:9, 19-25, 36-38."
notes: []
```

## pi-subagents

```yaml
id: pi-subagents
name: pi-subagents
category: extensions
summary: pi-subagents is a Pi extension for delegating work to focused child agents.
aliases: []
source_roots:
  - plugin/pi-subagents.md
  - plugin/pi-subagents/
  - plugin/pi/pi-subagents.md
representative_docs:
  - plugin/pi-subagents.md
  - plugin/pi/pi-subagents.md
terms: []
status: verified
evidence:
  identity:
    - "plugin/pi-subagents.md:2-3, 9-12: the page is typed as plugin and calls it Pi's subagent extension."
    - "plugin/pi-subagents/upgrade-0.87.0.md:10-16: separately named pi-subagents project upgrade record."
  summary:
    - "plugin/pi-subagents.md:11"
    - "plugin/pi/pi-subagents.md:8; only the delegation role is used, not old version claims."
  aliases: []
  category:
    - "Owner decision: pi-subagents is an independent project in extensions, not a Pi component; CATEGORIES.md:13, 19-20, 36-38."
notes:
  - "Independent-project status is owner-confirmed. Wiki sources independently confirm the separately named plugin and its Pi-extension role, but do not themselves state the ontology rule independent project, not component."
  - "The Pi association is plugin_of, not component_of. pi-subagent is a possible query misspelling, not an established alias."
```

## 9router

```yaml
id: 9router
name: 9router
category: inference
summary: 9router is a model-serving gateway that routes client model requests to provider backends and provides format translation, quota tracking, and fallback.
aliases:
  - 9Router
source_roots:
  - software/9router.md
  - infra/9router/
representative_docs:
  - software/9router.md
  - infra/9router/README.md
  - infra/9router/gitbook/en/features/quota-tracking.md
terms:
  - name: /api/quota
    kind: route
    project: 9router
    aliases: []
    evidence: "infra/9router/gitbook/en/features/quota-tracking.md:558-565"
    status: verified
status: verified
evidence:
  identity:
    - "infra/9router/README.md:5, 11-15, 47-62"
    - "software/9router.md:3, 10-12"
  summary:
    - "infra/9router/README.md:47-69, 118-122"
  aliases:
    - "9Router is an observed official casing variant: infra/9router/README.md:5, 57; software/9router.md:3, 10."
  category:
    - "Owner decision: 9router belongs to inference; CATEGORIES.md:11, 19-20, 36-38."
notes:
  - "Broad client coverage advertised in infra/9router/README.md:9, 43 is not converted into a universal compatibility guarantee."
```

## OpenCode

```yaml
id: opencode
name: OpenCode
category: agents
summary: OpenCode is an open-source AI coding agent available as a terminal interface, desktop app, or IDE extension.
aliases:
  - opencode
source_roots:
  - agent/opencode/
  - software/opencode.md
representative_docs:
  - agent/opencode/intro.md
  - agent/opencode/plugins.md
  - software/opencode.md
terms:
  - name: opencode.json
    kind: config
    project: opencode
    aliases: []
    evidence: "agent/opencode/config.md:42, 55-67"
    status: verified
status: verified
evidence:
  identity:
    - "agent/opencode/intro.md:1-3"
    - "software/opencode.md:5-7"
  summary:
    - "agent/opencode/intro.md:3"
  aliases:
    - "Lowercase opencode is an observed casing variant: software/opencode.md:5, 24."
  category:
    - "CATEGORIES.md:9, 19-25 includes OpenCode in agents."
notes:
  - "Verified concerns documentary identity only, not installation, operation or compatibility."
  - "software/opencode.md:7, 21 records a time-bounded local removal, not the documented project's global identity or status."
```

## Kimi Code

```yaml
id: kimi-code
name: Kimi Code
category: agents
summary: Kimi Code is a developer coding service providing code reading, file editing and command execution through CLI, VS Code extension and third-party tool integrations.
aliases: []
source_roots:
  - agent/kimi/
representative_docs:
  - agent/kimi/00-kimi-code-overview.md
  - agent/kimi/01-cli-getting-started.md
  - agent/kimi/19-cli-plugins.md
terms:
  - name: kimi
    kind: command
    project: kimi-code
    aliases: []
    evidence: "agent/kimi/00-kimi-code-overview.md:33"
    status: verified
status: verified
evidence:
  identity:
    - "agent/kimi/00-kimi-code-overview.md:5-7, 19-33"
    - "agent/kimi/01-cli-getting-started.md:1, 5-10"
  summary:
    - "agent/kimi/00-kimi-code-overview.md:5-7, 19-33"
  aliases: []
  category:
    - "CATEGORIES.md:9, 19-20; the documented primary artifact is the coding agent/service and its CLI/IDE forms: agent/kimi/00-kimi-code-overview.md:5-7, 19-21."
notes:
  - "Kimi Code CLI and Kimi Code for VS Code are client forms, not aliases of the whole Kimi Code project."
  - "Kimi alone is a model label, not an alias for this project: agent/kimi/00-kimi-code-overview.md:44-51; agent/kimi/24-kimi-code-models.md:7-15."
  - "Documented API/model information does not assert current availability or compatibility."
```

## pi-provider-kimi-code

```yaml
id: pi-provider-kimi-code
name: pi-provider-kimi-code
category: extensions
summary: pi-provider-kimi-code is an independent Pi extension that registers a Kimi Coding provider with Pi.
aliases: []
source_roots:
  - plugin/pi-provider-kimi-code/
representative_docs:
  - plugin/pi-provider-kimi-code/responses-migration.md
  - plugin/pi-provider-kimi-code/pr70-responses-status.md
terms: []
status: verified
evidence:
  identity:
    - "plugin/pi-provider-kimi-code/responses-migration.md:19-23, 28-40"
    - "plugin/pi-provider-kimi-code/pr70-responses-status.md:19, 39"
  summary:
    - "plugin/pi-provider-kimi-code/responses-migration.md:28-40"
  aliases: []
  category:
    - "CATEGORIES.md:13, 19-20; provider plugin identity and Pi registration: plugin/pi-provider-kimi-code/responses-migration.md:19-23, 28-40."
notes:
  - "This separately named plugin is distinct from Kimi Code and Pi; its documents do not prove current installation, publication or availability."
  - "PR #70, Responses protocol and version status are dated investigation records, not current-state claims."
```

## Magic Context

```yaml
id: magic-context
name: Magic Context
category: extensions
summary: Magic Context is a context-management and durable project-memory extension project for coding agents, including OpenCode and Pi/OMP plugin packages.
aliases:
  - magic-context
source_roots:
  - software/magic-context.md
  - infra/magic-context/
  - agent/magic-context/
  - backend/magic-context/
  - plugin/magic-context/
  - plugin/pi-magic-context/
  - plugin/pi/pi-magic-context.md
representative_docs:
  - infra/magic-context/index.mdx
  - infra/magic-context/getting-started/installation.md
  - plugin/pi/pi-magic-context.md
  - backend/magic-context/upstream-contribution-process.md
terms:
  - name: "@cortexkit/opencode-magic-context"
    kind: extension
    project: magic-context
    aliases: []
    evidence: "backend/magic-context/upstream-contribution-process.md:57-64; infra/magic-context/getting-started/installation.md:41-50"
    status: verified
  - name: "@cortexkit/pi-magic-context"
    kind: extension
    project: magic-context
    aliases: []
    evidence: "backend/magic-context/upstream-contribution-process.md:57-64; plugin/pi/pi-magic-context.md:14"
    status: verified
status: verified
evidence:
  identity:
    - "infra/magic-context/index.mdx:17-20, 24-53"
    - "backend/magic-context/upstream-contribution-process.md:20-22, 55-64"
    - "plugin/pi/pi-magic-context.md:14"
  summary:
    - "infra/magic-context/index.mdx:24-53"
    - "infra/magic-context/getting-started/installation.md:41-76"
  aliases:
    - "magic-context is the established lowercase spelling: software/magic-context.md:10-12; backend/magic-context/upstream-contribution-process.md:20-22."
  category:
    - "CATEGORIES.md:13, 19-20; the project is an extension/plugin artifact and the Pi package is included by owner decision."
notes:
  - "Owner confirmed pi-magic-context belongs with Magic Context; it remains a package identity here, not an independently reviewed card alias."
  - "The old software pointer's Pi-only description is historical/local context, not the canonical identity or current compatibility claim."
  - "Unresolved: plugin/pi/pi-magic-context.md:14 says packages/pi-magic-context, while backend/magic-context/upstream-contribution-process.md:59-64 says packages/pi-plugin. No path verdict is made."
```

## GBrain

```yaml
id: gbrain
name: GBrain
category: services
summary: GBrain is a service for building and querying personal or team knowledge bases and exposing memory access to AI clients.
aliases:
  - gbrain
source_roots:
  - infra/gbrain/
  - backend/gbrain/
  - software/gbrain.md
representative_docs:
  - infra/gbrain/README.md
  - software/gbrain.md
terms:
  - name: "gbrain serve"
    kind: command
    project: gbrain
    aliases: []
    evidence: "infra/gbrain/README.md:156-175"
    status: verified
  - name: "gbrain query"
    kind: command
    project: gbrain
    aliases: []
    evidence: "infra/gbrain/README.md:156-164"
    status: verified
status: verified
evidence:
  identity:
    - "infra/gbrain/README.md:1, 66-78"
    - "software/gbrain.md:2-14"
  summary:
    - "infra/gbrain/README.md:9-16, 168-175"
    - "software/gbrain.md:9-17"
  aliases:
    - "Lowercase gbrain is an observed casing variant: software/gbrain.md:3, 9-11; infra/gbrain/README.md:1, 69-78."
  category:
    - "CATEGORIES.md:12, 17-25; GBrain remains services when it invokes models: infra/gbrain/README.md:9-16."
notes:
  - "Model, backend, router and client mentions do not establish direct project relationships or compatibility."
  - "General MCP/client access is not proof of a dedicated Pi plugin project or plugin_of edge."
```

## CRW

```yaml
id: crw
name: CRW
category: services
summary: CRW is a Rust web-scraping and crawling service with search, map, and extraction APIs that turn web pages into Markdown or structured data.
aliases:
  - crw
  - fastCRW
source_roots:
  - infra/crw/
  - backend/fastcrw/
representative_docs:
  - infra/crw/chrome-renderer-deploy.md
  - backend/fastcrw/vs-9router-compare.md
terms:
  - name: /v1/scrape
    kind: route
    project: crw
    aliases: []
    evidence: "concepts/crw-vs-9router-websearch.md:57-65"
    status: verified
  - name: /v1/search
    kind: route
    project: crw
    aliases: []
    evidence: "concepts/crw-vs-9router-websearch.md:57-65"
    status: verified
status: candidate
evidence:
  identity:
    - "infra/crw/chrome-renderer-deploy.md:21-25"
    - "concepts/crw-vs-9router-websearch.md:24-41"
    - "backend/fastcrw/vs-9router-compare.md:18-24; owner grouping: ../PROJECT-CATALOG.md:61-64."
  summary:
    - "concepts/crw-vs-9router-websearch.md:45-67"
  aliases:
    - "fastCRW is a documented product-name variant: concepts/crw-vs-9router-websearch.md:36-41."
    - "Lowercase crw is documented: infra/crw/chrome-renderer-deploy.md:21-23."
    - "fastcrw to CRW is owner-confirmed grouping only, not implementation equivalence: ../PROJECT-CATALOG.md:57-64."
  category:
    - "Candidate services category based on the documented web API: concepts/crw-vs-9router-websearch.md:45-67; CATEGORIES.md:12, 19-23. The category remains unresolved."
notes:
  - "The fastcrw grouping does not establish implementation equivalence."
  - "Primary category is unresolved; services is a candidate, not a verified classification."
  - "No current installation, operation or client compatibility is asserted."
```

## ggmlc

```yaml
id: ggmlc
name: ggmlc
category: inference
summary: ggmlc is an open-source C++ inference runtime and serving implementation, including a model-serving HTTP server and decision-model tooling.
aliases: []
source_roots:
  - backend/ggmlc/
representative_docs:
  - backend/ggmlc/overview.md
  - backend/ggmlc/repo-audit.md
terms:
  - name: ggmlc.decision
    kind: config
    project: ggmlc
    aliases: []
    evidence: "backend/ggmlc/overview.md:119-122"
    status: verified
  - name: /v1/systemone
    kind: route
    project: ggmlc
    aliases: []
    evidence: "backend/ggmlc/overview.md:134-151"
    status: verified
status: verified
evidence:
  identity:
    - "backend/ggmlc/overview.md:8-15"
    - "backend/ggmlc/repo-audit.md:23, 29-42"
  summary:
    - "backend/ggmlc/overview.md:21-24, 134-151"
  aliases: []
  category:
    - "CATEGORIES.md:11, 19-20; backend/ggmlc/overview.md:21-24, 124-151 documents inference runtime and serving."
notes:
  - "GGML is bundled under third_party/ggml and is not an alias or equivalent identity for ggmlc."
  - "Verified concerns documentary identity, not universal model/backend compatibility or current operation."
```

## llama.cpp

```yaml
id: llama.cpp
name: llama.cpp
category: inference
summary: llama.cpp is a C/C++ software project for running large language and vision-language model inference across CPU and accelerator hardware.
aliases: []
source_roots:
  - backend/llama.cpp/
  - software/llamacpp.md
representative_docs:
  - backend/llama.cpp/README.md
  - backend/llama.cpp/docs/models.md
  - backend/llama.cpp/docs/build.md
  - backend/llama.cpp/docs/function-calling.md
terms:
  - name: llama-server
    kind: command
    project: llama.cpp
    aliases: []
    evidence: "backend/llama.cpp/docs/function-calling.md:3-5, 282-299"
    status: verified
status: verified
evidence:
  identity:
    - "backend/llama.cpp/README.md:1, 7, 51-65"
    - "software/llamacpp.md:10-16"
  summary:
    - "backend/llama.cpp/README.md:51-65"
  aliases: []
  category:
    - "CATEGORIES.md:11, 19-20 defines inference as model-serving engines and backend-specific implementation."
notes:
  - "GGUF is mentioned only as this backend's input format, not as a project-owned canonical term or a universal model fact: backend/llama.cpp/docs/models.md:18-19."
  - "Portable model facts belong to models; this card covers the serving project and backend-specific behavior."
  - "The ggml dependency mention and hardware/backend breadth do not create direct project relationships or compatibility claims."
```

## Strata

```yaml
id: strata
name: Strata
category: inference
summary: Strata is a local mixture-of-experts inference engine for running large models on personal computers.
aliases: []
source_roots:
  - software/strata.md
  - backend/strata/
representative_docs:
  - software/strata.md
  - backend/strata/README.zh-CN.md
  - backend/strata/docs/HOW_IT_WORKS.md
terms: []
status: verified
evidence:
  identity:
    - "software/strata.md:9-11"
    - "backend/strata/strata-readme.md:10-14"
  summary:
    - "software/strata.md:9-11"
    - "backend/strata/docs/HOW_IT_WORKS.md:12-15, 21-27, 42"
    - "backend/strata/README.zh-CN.md:149-156"
  aliases: []
  category:
    - "CATEGORIES.md:11, 19-20; software/strata.md:9-11 identifies Strata as a local inference engine."
notes:
  - "Model names such as Qwen3.8-Flash-Next are not Strata aliases: backend/strata/docs/HOW_IT_WORKS.md:71-75; backend/strata/README.zh-CN.md:21-22."
  - "Strata-v100 is treated as source/fork provenance, not an established alias or separate reviewed card."
  - "No current installed version, active service or runtime configuration is asserted."
```

## vLLM

```yaml
id: vllm
name: vLLM
category: inference
summary: vLLM is an open-source library for large language model inference and serving.
aliases:
  - vllm
source_roots:
  - backend/vllm/
representative_docs:
  - backend/vllm/overview.md
  - backend/vllm/getting_started/quickstart.md
terms:
  - name: PagedAttention
    kind: other
    project: vllm
    aliases: []
    evidence: "backend/vllm/overview.md:41-45, 77-80"
    status: verified
  - name: continuous batching
    kind: other
    project: vllm
    aliases: []
    evidence: "backend/vllm/overview.md:41-46"
    status: verified
  - name: OpenAI-compatible API server
    kind: other
    project: vllm
    aliases: []
    evidence: "backend/vllm/overview.md:60-64"
    status: verified
status: verified
evidence:
  identity:
    - "backend/vllm/overview.md:7, 26-28"
  summary:
    - "backend/vllm/overview.md:26, 41-64"
  aliases:
    - "vllm is an observed lowercase casing variant: backend/vllm/overview.md:7, 21, 26."
  category:
    - "CATEGORIES.md:11, 19-20; backend/vllm/overview.md:26 identifies inference and serving."
notes:
  - "1Cat-vLLM is accepted as an independent engineering branch/project, not a vLLM alias: backend/vllm/1cat-vllm-nvfp4-sm70.md:17, 21-24; backend/vllm/1cat-vllm-v1.3.0.md:15-18, 34. See the separate 1cat-vllm card integrated by B24."
  - "No installation, current operation, compatibility or performance-state claim is made."
```

## FFF

```yaml
id: fff
name: FFF
category: extensions
summary: FFF is a Rust-based file-search library and toolkit providing typo-tolerant file and content search through language bindings, an MCP server, and editor or agent integrations.
aliases:
  - fff
source_roots:
  - plugin/fff/
  - software/fff.md
representative_docs:
  - plugin/fff/readme.md
  - software/fff.md
terms:
  - name: fff-search
    kind: other
    project: fff
    aliases: []
    evidence: "plugin/fff/readme.md:589-603, 861-863"
    status: verified
  - name: "@ff-labs/fff-node"
    kind: other
    project: fff
    aliases: []
    evidence: "plugin/fff/readme.md:550-587, 865-867"
    status: verified
  - name: "@ff-labs/fff-bun"
    kind: other
    project: fff
    aliases: []
    evidence: "plugin/fff/readme.md:865-867"
    status: verified
  - name: fff-mcp
    kind: other
    project: fff
    aliases: []
    evidence: "plugin/fff/readme.md:20-25, 45-52, 96-100"
    status: verified
status: verified
evidence:
  identity:
    - "plugin/fff/readme.md:7-11, 802-806"
    - "software/fff.md:5-7"
  summary:
    - "plugin/fff/readme.md:802-806, 859-867"
  aliases:
    - "Lowercase fff is an observed casing variant: plugin/fff/readme.md:7, 11; software/fff.md:5."
  category:
    - "CATEGORIES.md:13, 19-23; independent agent/editor tooling: plugin/fff/readme.md:802-806, 859-867."
notes:
  - "The Pi extension is an integration form, not a reason to merge FFF into Pi. No separate pi-fff card is accepted in this wave."
  - "Verified concerns documentary identity only, not installation, operation, release status or host compatibility."
```

## AFT

```yaml
id: aft
name: AFT
category: extensions
summary: AFT is a Rust coding-agent tool engine with host adapters providing structured code navigation, search, editing, diagnostics, and background process tools.
aliases:
  - Agent File Tools
source_roots:
  - plugin/pi/aft/
representative_docs:
  - plugin/pi/aft/README.md
  - plugin/pi/aft/ARCHITECTURE.md
  - plugin/pi/aft/STRUCTURE.md
  - plugin/pi/aft/docs/tools.md
terms:
  - name: aft_search
    kind: other
    project: aft
    aliases: []
    evidence: "plugin/pi/aft/docs/tools.md:66-78"
    status: verified
  - name: aft_outline
    kind: other
    project: aft
    aliases: []
    evidence: "plugin/pi/aft/docs/tools.md:66-78"
    status: verified
  - name: aft_zoom
    kind: other
    project: aft
    aliases: []
    evidence: "plugin/pi/aft/docs/tools.md:66-78"
    status: verified
  - name: aft_callgraph
    kind: other
    project: aft
    aliases: []
    evidence: "plugin/pi/aft/docs/tools.md:80-87"
    status: verified
status: verified
evidence:
  identity:
    - "plugin/pi/aft/README.md:36-52"
    - "plugin/pi/aft/ARCHITECTURE.md:7-23"
  summary:
    - "plugin/pi/aft/README.md:42-52"
    - "plugin/pi/aft/ARCHITECTURE.md:27-35"
  aliases:
    - "Agent File Tools is the documented expansion associated with AFT: plugin/pi/aft/README.md:42-52."
  category:
    - "CATEGORIES.md:13, 19-23; independent agent tooling with host adapters: plugin/pi/aft/README.md:42-52; plugin/pi/aft/ARCHITECTURE.md:27-35."
notes:
  - "AFT remains separate from Pi, OMP and OpenCode; adapters do not prove a direct plugin edge."
  - "Verified concerns documentary identity only, not installation, operation, release status or host compatibility."
```

## Pi MCP Adapter

```yaml
id: pi-mcp-adapter
name: Pi MCP Adapter
category: extensions
summary: Pi MCP Adapter is a Pi extension for connecting MCP servers through on-demand discovery and a compact proxy tool.
aliases: []
source_roots:
  - plugin/pi-mcp-adapter/
representative_docs:
  - plugin/pi-mcp-adapter/readme.md
  - plugin/pi-mcp-adapter/changelog.md
terms:
  - name: pi-mcp-adapter
    kind: extension
    project: pi-mcp-adapter
    aliases: []
    evidence: "plugin/pi-mcp-adapter/readme.md:7-9, 21-27"
    status: verified
status: verified
evidence:
  identity:
    - "plugin/pi-mcp-adapter/readme.md:7-9, 21-27"
  summary:
    - "plugin/pi-mcp-adapter/readme.md:15-19, 76-95"
  aliases: []
  category:
    - "CATEGORIES.md:13, 17-23; plugin/pi-mcp-adapter/readme.md:7-9, 21-27 identifies a Pi extension."
notes:
  - "Pi is the host/use context, not the adapter's identity. MCP is a protocol/ecosystem, not a project card or alias."
  - "No direct relation is stored because the summary carries the host context and no additional edge was judged necessary."
  - "The B10 scout did not confirm the source HEAD; no installation or runtime compatibility is asserted."
```

## Subagent Workbench

```yaml
id: subagent-workbench
name: Subagent Workbench
category: services
summary: Subagent Workbench is a Bun-served web workbench for viewing and changing CodeBuddy custom-agent model and effort settings.
aliases:
  - CodeBuddy subagent 模型工作台
source_roots:
  - infra/codebuddy-subagent-workbench.md
representative_docs:
  - infra/codebuddy-subagent-workbench.md
terms:
  - name: subagent-workbench.service
    kind: other
    project: subagent-workbench
    aliases: []
    evidence: "infra/codebuddy-subagent-workbench.md:10, 18"
    status: verified
status: verified
evidence:
  identity:
    - "infra/codebuddy-subagent-workbench.md:8-10, 18"
  summary:
    - "infra/codebuddy-subagent-workbench.md:10, 20-29"
  aliases:
    - "Exact documented Chinese title: infra/codebuddy-subagent-workbench.md:3, 8."
  category:
    - "infra/codebuddy-subagent-workbench.md:10, 18, 20-29 documents a served system utility/web workbench."
notes:
  - "Documentary identity only; the dated page does not prove current service state or availability."
```

## CCteam-creator

```yaml
id: ccteam-creator
name: CCteam-creator
category: extensions
summary: CCteam-creator is a Claude Code skill for setting up multi-agent project teams with persistent file-based planning and collaboration procedures.
aliases: []
source_roots:
  - ideas/CCteam-creator/
  - concepts/ideas/CCteam-creator/
  - concepts/ideas/ccteam-creator/
representative_docs:
  - ideas/CCteam-creator/README.md
  - concepts/ideas/CCteam-creator/SKILL.md
terms: []
status: candidate
evidence:
  identity:
    - "ideas/CCteam-creator/README.md:4-8, 26-34"
    - "concepts/ideas/CCteam-creator/SKILL.md:2-21, 35-43"
  summary:
    - "ideas/CCteam-creator/README.md:26-34, 36-67"
  aliases: []
  category:
    - "concepts/ideas/CCteam-creator/SKILL.md:4-21 identifies a Claude Code skill; CATEGORIES.md:13 defines extensions."
notes:
  - "Candidate source material is under ideas and does not establish local adoption, installation or deployment."
  - "CCteam-creator-cn is an invocation spelling, not an accepted project alias: ideas/CCteam-creator/README.md:188-199, 203-218, 242."
  - "No Claude Code endpoint card or direct relation is invented."
```

## CC-Switch CLI

```yaml
id: cc-switch-cli
name: CC-Switch CLI
category: services
summary: CC-Switch CLI is a command-line management tool for provider configurations and related integrations across Claude Code, Codex, Gemini, OpenCode, and OpenClaw.
aliases: []
source_roots:
  - ideas/cc-switch-cli/
representative_docs:
  - ideas/cc-switch-cli/README.md
terms: []
status: candidate
evidence:
  identity:
    - "ideas/cc-switch-cli/README.md:3-14, 22-29"
  summary:
    - "ideas/cc-switch-cli/README.md:12-14, 105-130, 240-267"
  aliases: []
  category:
    - "Candidate services only: ideas/cc-switch-cli/README.md:12-14, 105-130; CATEGORIES.md:11-13, 19-23 does not explicitly define this tool class."
notes:
  - "Scout-reported as a distinct CLI fork of CC Switch, not an alias or plugin relationship: ideas/cc-switch-cli/README.md:22-29."
  - "The executable cc-switch is not an alias because it is ambiguous with the desktop project's naming."
  - "Primary category remains unresolved; no runtime, release or compatibility status is asserted."
```

## CC Switch

```yaml
id: cc-switch
name: CC Switch
category: services
summary: CC Switch is a cross-platform desktop manager for provider configurations and related integrations across Claude Code, Codex, Gemini CLI, OpenCode, and OpenClaw.
aliases: []
source_roots:
  - ideas/cc-switch/
representative_docs:
  - ideas/cc-switch/README.md
terms: []
status: candidate
evidence:
  identity:
    - "ideas/cc-switch/README.md:3-10, 130-142"
  summary:
    - "ideas/cc-switch/README.md:130-142, 154-184"
  aliases: []
  category:
    - "Candidate services only: ideas/cc-switch/README.md:130-142; CATEGORIES.md:11-13, 19-23 does not explicitly define this tool class."
notes:
  - "Scout-reported as the distinct desktop upstream of CC-Switch CLI; fork provenance is not a direct project relation."
  - "The command spelling cc-switch is not assigned as an alias because of CLI ambiguity."
  - "Primary category remains unresolved; no runtime, release or compatibility status is asserted."
```

## CCG Gateway

```yaml
id: ccg-gateway
name: CCG Gateway
category: inference
summary: CCG Gateway is a desktop management tool for Claude Code, Codex and Gemini CLI with model gateway, proxy and configuration management.
aliases: []
source_roots:
  - ideas/ccg-gateway/
representative_docs:
  - ideas/ccg-gateway/README.md
terms: []
status: verified
evidence:
  identity:
    - "ideas/ccg-gateway/README.md:1, 13-17"
  summary:
    - "ideas/ccg-gateway/README.md:15, 21-29"
  aliases: []
  category:
    - "ideas/ccg-gateway/README.md:15, 23-25 identifies model routing/failover; CATEGORIES.md:11 includes model-serving services."
notes:
  - "Inference is assigned for the documented model-routing artifact, not as a deployment or compatibility claim."
  - "CCG alone is not an established alias."
```

## RTK

```yaml
id: rtk
name: RTK (Rust Token Killer)
category: extensions
summary: RTK is a Rust command-line proxy that filters and compresses command output before it enters an LLM context, with coding-agent integrations.
aliases:
  - rtk
source_roots:
  - ideas/rtk/
representative_docs:
  - ideas/rtk/README.md
terms:
  - name: "rtk init -g --opencode"
    kind: command
    project: rtk
    aliases: []
    evidence: "ideas/rtk/README.md:302-309, 351-366"
    status: verified
status: candidate
evidence:
  identity:
    - "ideas/rtk/README.md:2, 36, 118"
  summary:
    - "ideas/rtk/README.md:36, 118, 351-369"
  aliases:
    - "Lowercase rtk is an observed command/project spelling: ideas/rtk/README.md:36, 95, 105-118."
  category:
    - "Candidate extensions only: ideas/rtk/README.md:302-309, 351-369; CATEGORIES.md:13, 19-20. The independent Rust CLI identity leaves the primary category unresolved."
notes:
  - "Candidate status reflects unresolved primary category, not absence of a documented project identity."
  - "Performance, support coverage and installation statements are source claims, not locally verified runtime facts."
  - "RTK may collide with Rust Type Kit; this card is explicitly Rust Token Killer and does not merge that identity: ideas/rtk/README.md:99."
```

## OmniRoute

```yaml
id: omniroute
name: OmniRoute
category: inference
summary: OmniRoute is a model-routing gateway that routes requests across model providers and can manage selected local engines as embedded services.
aliases:
  - omniroute
source_roots:
  - software/omniroute.md
  - software/omniroute-embedded-services.md
representative_docs:
  - software/omniroute.md
  - software/omniroute-embedded-services.md
terms: []
status: verified
evidence:
  identity:
    - "software/omniroute.md:10-16"
    - "software/omniroute-embedded-services.md:19-25"
  summary:
    - "software/omniroute.md:12, 15-16"
    - "software/omniroute-embedded-services.md:25, 35-42"
  aliases:
    - "Lowercase omniroute is observed in the source: software/omniroute.md:3, 10, 12."
  category:
    - "CATEGORIES.md:11; software/omniroute.md:12, 15-16 identifies the model-routing gateway."
notes:
  - "Embedded Services is an OmniRoute feature, not a separate project card."
  - "Historical local trials and changing configuration do not establish current operation, version or provider compatibility."
```

## pi-open-tui

```yaml
id: pi-open-tui
name: pi-open-tui
category: extensions
summary: pi-open-tui is a Pi extension that provides a customizable terminal UI with status displays and run telemetry.
aliases: []
source_roots:
  - plugin/pi/pi-open-tui.md
representative_docs:
  - plugin/pi/pi-open-tui.md
  - plugin/pi/open-tui-responses-statusbar.md
terms: []
status: verified
evidence:
  identity:
    - "plugin/pi/pi-open-tui.md:14"
  summary:
    - "plugin/pi/pi-open-tui.md:14"
  aliases: []
  category:
    - "CATEGORIES.md:13, 19-20; plugin/pi/pi-open-tui.md:14 identifies a Pi extension."
notes: []
```

## pi-curated-themes

```yaml
id: pi-curated-themes
name: pi-curated-themes
category: extensions
summary: pi-curated-themes is a Pi extension package that provides a curated collection of terminal color themes.
aliases: []
source_roots:
  - plugin/pi/pi-curated-themes.md
representative_docs:
  - plugin/pi/pi-curated-themes.md
terms: []
status: verified
evidence:
  identity:
    - "plugin/pi/pi-curated-themes.md:14"
  summary:
    - "plugin/pi/pi-curated-themes.md:14"
  aliases: []
  category:
    - "CATEGORIES.md:13, 19-20; plugin/pi/pi-curated-themes.md:14 identifies a Pi package."
notes: []
```

## Qwen3-Embedding-4B

```yaml
id: qwen3-embedding-4b
name: Qwen3-Embedding-4B
category: models
summary: Qwen3-Embedding-4B is an embedding model for producing vector representations used in search and retrieval.
aliases: []
source_roots:
  - models/qwen3-embedding-4b.md
representative_docs:
  - models/qwen3-embedding-4b.md
terms: []
status: verified
evidence:
  identity:
    - "models/qwen3-embedding-4b.md:6-8 identifies a 2560-dimensional embedding model."
  summary:
    - "models/qwen3-embedding-4b.md:8 identifies its embedding role and search/retrieval use."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/qwen3-embedding-4b.md:8 documents a portable embedding task; quantization and serving instances are deployment details."
notes:
  - "llama.cpp/T10/GBrain deployment and reported local performance are not generalized into backend compatibility or model-wide performance claims."
```

## Qwen3-Reranker-4B

```yaml
id: qwen3-reranker-4b
name: Qwen3-Reranker-4B
category: models
summary: Qwen3-Reranker-4B is a cross-encoder model for reranking search results.
aliases: []
source_roots:
  - models/qwen3-reranker-4b.md
representative_docs:
  - models/qwen3-reranker-4b.md
terms: []
status: verified
evidence:
  identity:
    - "models/qwen3-reranker-4b.md:10-12 identifies a cross-encoder reranking model."
  summary:
    - "models/qwen3-reranker-4b.md:12, 18-28 documents its reranking role; comparison numbers are not included in the summary."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/qwen3-reranker-4b.md:12 identifies a model task portable beyond its described serving backend."
notes:
  - "llama.cpp version, T10 deployment, GBrain usage, service chronology and benchmark comparisons remain backend/service/evaluation evidence."
```

## Context Mode

```yaml
id: context-mode
name: Context Mode
category: extensions
summary: Context Mode is a context-management extension for coding agents that isolates tool output and retrieves session history to reduce content entering the context.
aliases: []
source_roots:
  - ideas/context-mode/
representative_docs:
  - ideas/context-mode/README.md
terms: []
status: candidate
evidence:
  identity:
    - "ideas/context-mode/README.md:1-3, 17-24"
  summary:
    - "ideas/context-mode/README.md:11-15, 26-46"
  aliases: []
  category:
    - "ideas/context-mode/README.md:17-24 documents Claude Code plugin installation; CATEGORIES.md:13, 19-20 defines extensions."
notes:
  - "Candidate status retains category/scope review; the documented project identity is scout-reported."
  - "Platform counts, reduction percentages, releases and compatibility statements are source claims, not independently checked."
  - "No Claude Code endpoint card or direct relation is created."
```

## KIOKU

```yaml
id: kioku
name: KIOKU
category: extensions
summary: KIOKU is a session-memory tool for Claude Code that organizes sessions into a searchable Wiki and supplies historical knowledge in later sessions.
aliases: []
source_roots:
  - ideas/kioku/
representative_docs:
  - ideas/kioku/README.md
terms: []
status: candidate
evidence:
  identity:
    - "ideas/kioku/README.md:8-19, 26-30"
  summary:
    - "ideas/kioku/README.md:26-49"
  aliases: []
  category:
    - "ideas/kioku/README.md:42-48 documents Claude Code hooks, prompt injection and MCP integration; CATEGORIES.md:13, 19-20 defines extensions."
notes:
  - "Candidate status retains category/scope review; the README documents a distinct named product."
  - "Hooks, scheduling, Git sync and injection are product documentation, not verified local operation or deployment."
  - "No Claude Code endpoint card or direct relation is created."
```

## SoL-Pi

```yaml
id: sol-pi
name: SoL-Pi
category: extensions
summary: SoL-Pi is an independent TypeScript extension for the Pi coding agent that provides harness mechanisms to reduce long-session token consumption.
aliases: []
source_roots:
  - decision/sol-pi-vs-deep-research.md
representative_docs:
  - decision/sol-pi-vs-deep-research.md
terms: []
status: candidate
evidence:
  identity:
    - "decision/sol-pi-vs-deep-research.md:21, 27-32 identifies an independent TypeScript extension for Pi."
  summary:
    - "decision/sol-pi-vs-deep-research.md:27 describes reducing token use and turns without reducing work."
  aliases: []
  category:
    - "decision/sol-pi-vs-deep-research.md:27, 32 documents a Pi extension package; CATEGORIES.md:13, 19-20 defines extensions."
notes:
  - "Identity and category rely on a Wiki investigation record citing external README/package.json; upstream sources were not independently retrieved."
  - "Auto-Research/RSI internal experiments are not SoL-Pi or a second project: decision/sol-pi-vs-deep-research.md:35-38."
  - "B21 did not confirm the source HEAD; no direct Pi edge is added because the summary and category relation carry the host context."
```

## MemPalace

```yaml
id: mempalace
name: MemPalace
category: services
summary: MemPalace is a local-first AI conversation-memory system that stores original text and retrieves history semantically.
aliases: []
source_roots:
  - concepts/ideas/mempalace.md
representative_docs:
  - concepts/ideas/mempalace.md
terms: []
status: candidate
evidence:
  identity:
    - "concepts/ideas/mempalace.md:1-3 names MemPalace and lists GitHub, PyPI and documentation entry points."
    - "concepts/ideas/mempalace.md:9-15 describes the local-first memory product and its original-text/semantic-retrieval boundary."
  summary:
    - "concepts/ideas/mempalace.md:9-15"
  aliases: []
  category:
    - "Candidate services classification: concepts/ideas/mempalace.md:9-15; CATEGORIES.md:12 includes other system services."
notes:
  - "Candidate status retains primary-category review; no current installation or operation is inferred."
  - "B21 did not confirm the source HEAD."
```

## 1Cat-vLLM

```yaml
id: 1cat-vllm
name: 1Cat-vLLM
category: inference
summary: 1Cat-vLLM is a model inference and serving engineering project derived from vLLM and adapted for V100/SM70 hardware.
aliases:
  - 1cat-vllm
source_roots:
  - software/1cat-vllm.md
  - backend/vllm/1cat-vllm-nvfp4-sm70.md
  - backend/vllm/1cat-vllm-v1.3.0.md
representative_docs:
  - software/1cat-vllm.md
  - backend/vllm/1cat-vllm-nvfp4-sm70.md
  - backend/vllm/1cat-vllm-v1.3.0.md
terms: []
status: verified
evidence:
  identity:
    - "software/1cat-vllm.md:11-16 identifies a named community branch adapted for V100/T10 (SM70)."
    - "backend/vllm/1cat-vllm-nvfp4-sm70.md:17, 21-24 identifies the named branch and 1CatAI-owned repository."
    - "backend/vllm/1cat-vllm-v1.3.0.md:12-18 records a separately named release and wheel."
  summary:
    - "software/1cat-vllm.md:11-16"
    - "backend/vllm/1cat-vllm-nvfp4-sm70.md:17"
  aliases:
    - "Lowercase 1cat-vllm is an observed casing variant: software/1cat-vllm.md:3, 11; backend/vllm/1cat-vllm-v1.3.0.md:3, 12."
  category:
    - "CATEGORIES.md:11, 19-20; software/1cat-vllm.md:11-16 and backend/vllm/1cat-vllm-nvfp4-sm70.md:17 describe an inference/serving-engine branch."
notes:
  - "vLLM lineage is provenance, not an alias or plugin_of relation; the whole backend/vllm/ directory remains vLLM's source root, not this card's."
  - "Verified concerns documented identity only, not installation, operation, release currency, compatibility or performance."
```

## noheadroom

```yaml
id: noheadroom
name: noheadroom
category: extensions
summary: noheadroom is a local-first context-compression bridge for Pi that compresses large tool outputs, results and logs before model requests.
aliases: []
source_roots:
  - plugin/pi/noheadroom.md
representative_docs:
  - plugin/pi/noheadroom.md
terms:
  - name: "@raquezha/noheadroom"
    kind: extension
    project: noheadroom
    aliases: []
    evidence: "plugin/pi/noheadroom.md:14 identifies the independent npm package in the installation/source section."
    status: verified
status: verified
evidence:
  identity:
    - "plugin/pi/noheadroom.md:14 identifies the project and independent npm package."
  summary:
    - "plugin/pi/noheadroom.md:14 describes compression between Pi and the LLM for large tool outputs/results and logs."
  aliases: []
  category:
    - "plugin/pi/noheadroom.md:14 identifies a Pi compression bridge; CATEGORIES.md:13, 19-20 defines extensions."
notes:
  - "Identity comes from one captured Wiki document without an independent repository URL; npm registration, installation, operation and compatibility were not independently checked."
  - "noheadroom is distinct from the excluded Headroom project; no Headroom card or relation is created."
```

## WeKnora

```yaml
id: weknora
name: WeKnora
category: services
summary: WeKnora is an open-source knowledge platform for ingesting documents into queryable RAG knowledge bases, with agent and Wiki capabilities.
aliases: []
source_roots:
  - backend/weknora/models-memory-autoorganize.md
  - decision/weknora-vs-gbrain.md
representative_docs:
  - backend/weknora/models-memory-autoorganize.md
  - decision/weknora-vs-gbrain.md
terms: []
status: verified
evidence:
  identity:
    - "decision/weknora-vs-gbrain.md:25-31 identifies WeKnora as an open-source enterprise LLM knowledge platform with ingestion, RAG, agent and Wiki functions."
    - "backend/weknora/models-memory-autoorganize.md:25-30 names WeKnora and bounds the product investigation."
  summary:
    - "decision/weknora-vs-gbrain.md:27-31"
  aliases: []
  category:
    - "decision/weknora-vs-gbrain.md:27, 30-31 describes a multi-service knowledge platform rather than a model-serving engine; CATEGORIES.md:12, 19-21 defines services."
notes:
  - "Memory is one feature among Wiki, chunking, tagging, question generation, GraphRAG and queueing, not the whole project identity: backend/weknora/models-memory-autoorganize.md:172-235."
  - "No direct relation to GBrain or another project is inferred; documentary identity does not establish installation or operation."
```

## Code Review Graph

```yaml
id: code-review-graph
name: Code Review Graph
category: extensions
summary: Code Review Graph is a code-review tool for AI coding assistants that builds Tree-sitter structure graphs and exposes impact scope and compact review context through CLI and MCP tools.
aliases: []
source_roots:
  - ideas/code-review-graph/
representative_docs:
  - ideas/code-review-graph/README.md
terms: []
status: candidate
evidence:
  identity:
    - "ideas/code-review-graph/README.md:1, 16-22, 29, 37-45 identifies the project, PyPI package and independent commands."
    - "ideas/code-review-graph/README.md:77-85 describes parsing, graph storage and review-time queries."
  summary:
    - "ideas/code-review-graph/README.md:29, 77-85"
  aliases: []
  category:
    - "Candidate extensions: ideas/code-review-graph/README.md:22, 321-360, 441-467 documents MCP interfaces, while the independent CLI/analyzer leaves the primary category unresolved; CATEGORIES.md:9-13, 19-23."
notes:
  - "MCP server/tools are product interfaces, not proof of a built-in tool or plugin for a particular host: ideas/code-review-graph/README.md:45, 274-280, 321-360, 441-467."
  - "Multiple coding-tool mentions do not establish a specific plugin_of relation: ideas/code-review-graph/README.md:45, 47-58, 514."
  - "B27 did not confirm source HEAD or runtime state."
```

## LiteLLM

```yaml
id: litellm
name: LiteLLM
category: inference
summary: LiteLLM provides a Python SDK for calling multiple model providers and a deployable AI Gateway/Proxy Server with a unified OpenAI-format endpoint.
aliases:
  - litellm
source_roots:
  - ideas/litellm/
representative_docs:
  - ideas/litellm/README.md
terms: []
status: verified
evidence:
  identity:
    - "ideas/litellm/README.md:1-2, 17-21, 44-48 identifies the project, PyPI package and SDK/Gateway forms."
  summary:
    - "ideas/litellm/README.md:46-48, 87-119 distinguishes direct SDK integration from the centralized proxy service."
  aliases:
    - "Lowercase litellm is the observed package/import spelling: ideas/litellm/README.md:17-21, 90, 94."
  category:
    - "ideas/litellm/README.md:46-48, 107-119 identifies the centralized AI Gateway/Proxy Server; CATEGORIES.md:11 assigns this model-serving gateway to inference."
notes:
  - "The Python SDK and AI Gateway/Proxy Server are two forms of one project, not separate cards: ideas/litellm/README.md:48, 87-119, 374-401."
  - "Verified concerns documentary identity and category only, not installation, service operation or provider compatibility; B27 did not confirm source HEAD."
```

## OpenSpec

```yaml
id: openspec
name: OpenSpec
category: extensions
summary: OpenSpec is a specification-workflow framework and CLI for AI coding assistants that iterates proposals, specs, designs and task lists before implementation.
aliases: []
source_roots:
  - ideas/openspec/
representative_docs:
  - ideas/openspec/README.md
terms: []
status: candidate
evidence:
  identity:
    - "ideas/openspec/README.md:2, 12 identifies the Fission-AI/OpenSpec repository and @fission-ai/openspec package."
    - "ideas/openspec/README.md:84-95 documents installation and openspec init."
  summary:
    - "ideas/openspec/README.md:47-68 demonstrates the proposal/spec/design/tasks workflow."
    - "ideas/openspec/README.md:120-125 describes the spec layer for AI coding assistants."
  aliases: []
  category:
    - "Candidate extensions: ideas/openspec/README.md:84-99, 120-125 spans CLI/framework and assistant integrations; CATEGORIES.md:13, 19-20 does not settle the primary artifact."
notes:
  - "Candidate status preserves unresolved primary-category classification, not absence of a documented identity."
  - "Advertised tool support is not verified compatibility, installation or runtime behavior."
```

## OpenSpace

```yaml
id: openspace
name: OpenSpace
category: extensions
summary: OpenSpace is a tool for evolving and sharing AI-agent skills, with task execution, local skill management and community skill capabilities.
aliases:
  - openspace
source_roots:
  - concepts/ideas/openspace.md
representative_docs:
  - concepts/ideas/openspace.md
terms: []
status: verified
evidence:
  identity:
    - "concepts/ideas/openspace.md:18-29 introduces OpenSpace as a product for multiple agents."
    - "concepts/ideas/openspace.md:109-115 describes its skill-evolution and agent-integration identity."
  summary:
    - "concepts/ideas/openspace.md:115-142 describes skill evolution, sharing and local capabilities."
    - "concepts/ideas/openspace.md:287-309 describes CLI and skill-community commands."
  aliases:
    - "Lowercase openspace is the observed command spelling: concepts/ideas/openspace.md:217-220, 294-300."
  category:
    - "concepts/ideas/openspace.md:115-116, 238-280 identifies agent skill/MCP tooling; CATEGORIES.md:13, 19-20 defines extensions."
notes:
  - "CLI, Python API and MCP forms do not prove compatibility with any particular host."
  - "OpenSpace is distinct from OpenSpec; concept-mirror installation/version claims do not establish local adoption or operation."
```

## llm-wiki-skill

```yaml
id: llm-wiki-skill
name: llm-wiki-skill
category: extensions
summary: llm-wiki-skill is a set of coding-agent skills for turning source material into a continuously maintained, interlinked local knowledge base.
aliases:
  - llm-wiki
source_roots:
  - concepts/ideas/llm-wiki-skill.md
representative_docs:
  - concepts/ideas/llm-wiki-skill.md
terms: []
status: verified
evidence:
  identity:
    - "concepts/ideas/llm-wiki-skill.md:5-15 identifies the llm-wiki project, releases and supported platforms."
    - "concepts/ideas/llm-wiki-skill.md:31-51 documents repository installation and source-digestion use."
  summary:
    - "concepts/ideas/llm-wiki-skill.md:55-68 describes knowledge graph generation, links, caching and context injection."
    - "concepts/ideas/llm-wiki-skill.md:119-147 describes platform installation and upgrades."
  aliases:
    - "llm-wiki is the observed title/skill-directory name for the same project: concepts/ideas/llm-wiki-skill.md:5, 13, 123-125."
  category:
    - "concepts/ideas/llm-wiki-skill.md:31-44, 87-94, 119-125 identifies installable coding-agent skills; CATEGORIES.md:13, 19-20 defines extensions."
notes:
  - "Documented installation platforms do not establish actual installation, deployment or compatibility."
```

## Qwen3-ASR-1.7B

```yaml
id: qwen3-asr-1.7b
name: Qwen3-ASR-1.7B
category: models
summary: Qwen3-ASR-1.7B is a speech-recognition model for transcribing spoken audio.
aliases: []
source_roots:
  - models/qwen3-asr-1.7b.md
representative_docs:
  - models/qwen3-asr-1.7b.md
terms: []
status: verified
evidence:
  identity:
    - "models/qwen3-asr-1.7b.md:5-7 names the model and identifies speech recognition."
  summary:
    - "models/qwen3-asr-1.7b.md:7 identifies the speech-recognition task; local experiment details are omitted."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/qwen3-asr-1.7b.md:7 documents a portable model task, not a serving backend."
notes:
  - "Transformers, size, P100 experiments and benchmarks are local deployment/evaluation details, not portable identity or general performance claims."
```

## Qwen3-TTS-0.6B

```yaml
id: qwen3-tts-0.6b
name: Qwen3-TTS-0.6B
category: models
summary: Qwen3-TTS-0.6B is a text-to-speech model for synthesizing speech from text.
aliases: []
source_roots:
  - models/qwen3-tts-0.6b.md
representative_docs:
  - models/qwen3-tts-0.6b.md
terms: []
status: verified
evidence:
  identity:
    - "models/qwen3-tts-0.6b.md:5-7 names the model and identifies speech synthesis."
  summary:
    - "models/qwen3-tts-0.6b.md:7 identifies the speech-synthesis task; local experiment details are omitted."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/qwen3-tts-0.6b.md:7 documents a portable model task, not a serving backend."
notes:
  - "Base plus LoRA voice fine-tuning, 24 kHz and P100 experiments do not establish a general variant, backend, deployment or performance claim."
```

## Ornith-1.0-35B

```yaml
id: ornith-1.0-35b
name: Ornith-1.0-35B
category: models
summary: Ornith-1.0-35B is a Qwen3.5-based mixture-of-experts language model.
aliases: []
source_roots:
  - models/ornith-35b.md
representative_docs:
  - models/ornith-35b.md
terms: []
status: verified
evidence:
  identity:
    - "models/ornith-35b.md:12-18 names Ornith-1.0-35B as a Qwen3.5 MoE model and Ornith 1.5 as its successor."
  summary:
    - "models/ornith-35b.md:14 identifies the Qwen3.5 MoE model."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/ornith-35b.md:12-14 describes a model rather than a serving engine."
notes:
  - "Ornith 1.0 and 1.5 are distinct generations, not aliases: models/ornith-35b.md:14, 18."
  - "APEX/I-Balanced, file sizes, AWQ/vLLM and V100 benchmarks are artifact/deployment/evaluation details."
```

## Ornith-1.5-35B-A3B

```yaml
id: ornith-1.5-35b-a3b
name: Ornith-1.5-35B-A3B
category: models
summary: Ornith-1.5-35B-A3B is a mixture-of-experts language model developed for coding and agentic tasks.
aliases: []
source_roots:
  - models/ornith-1.5-35b-a3b.md
  - models/ornith-1.5-35b-a3b-model-card.md
representative_docs:
  - models/ornith-1.5-35b-a3b.md
  - models/ornith-1.5-35b-a3b-model-card.md
terms: []
status: verified
evidence:
  identity:
    - "models/ornith-1.5-35b-a3b-model-card.md:18-20 identifies an Ornith-1.5 MoE member."
    - "models/ornith-1.5-35b-a3b.md:12-19 identifies the local GGUF record as Ornith 1.5 and distinguishes it from 1.0."
  summary:
    - "models/ornith-1.5-35b-a3b-model-card.md:18-20 describes the coding/agentic focus."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/ornith-1.5-35b-a3b-model-card.md:18-20 describes a portable model identity, not an inference engine."
notes:
  - "The model card and local GGUF record support one Ornith 1.5 identity, not separate cards."
  - "Quantization, serving recipes, context settings, parameter figures and benchmark results are excluded from the portable summary."
  - "Ornith-1.0-35B is a distinct predecessor, not an alias."
```

## Qwopus-35B-A3B

```yaml
id: qwopus-35b-a3b
name: Qwopus-35B-A3B
category: models
summary: Qwopus-35B-A3B is a provisional label for a reported mixture-of-experts language model.
aliases: []
source_roots:
  - models/qwopus-35b-a3b.md
representative_docs:
  - models/qwopus-35b-a3b.md
terms: []
status: candidate
evidence:
  identity:
    - "models/qwopus-35b-a3b.md:3, 6-8 titles the page Qwopus-35B-A3B and describes Qwopus3.6-35B-A3B as a Qwen3.6 MoE model."
  summary:
    - "models/qwopus-35b-a3b.md:8 reports a MoE model description; the provisional summary intentionally does not assert the unresolved name/version mapping."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/qwopus-35b-a3b.md:6-8 describes a model rather than a serving engine."
notes:
  - "Candidate pending resolution of page-title Qwopus-35B-A3B versus body name Qwopus3.6-35B-A3B; the latter is not an accepted alias."
  - "Expert counts, Balanced/Compact file sizes and V100 benchmarks are excluded from the portable summary."
```

## Laya

```yaml
id: laya
name: Laya
category: models
summary: Laya is ConvAI Innovations' family of encoder-only, non-autoregressive decision-classification models that return typed judgments for supplied state and questions.
aliases:
  - laya
source_roots:
  - models/laya.md
representative_docs:
  - models/laya.md
terms: []
status: verified
evidence:
  identity:
    - "models/laya.md:19-25"
  summary:
    - "models/laya.md:19-25"
  aliases:
    - "Lowercase laya is the observed source spelling: models/laya.md:3, 19."
  category:
    - "models/laya.md:19-25 identifies a model family; CATEGORIES.md:7-11, 19-23 defines models and the model/backend boundary."
notes:
  - "The model family is distinct from the Python SDK, third-party ggmlc runner and HTTP/hosted services: models/laya.md:21-25, 27-40; backend/laya/http-server-interface.md:24-32, 37-55."
  - "Jev is a separate hosted product, not part of Laya; model identity does not establish current installation, hosted availability or backend compatibility."
```

## Bonsai-8B

```yaml
id: bonsai-8b
name: Bonsai-8B
category: models
summary: Bonsai-8B is a dense language-model variant of Qwen3-8B.
aliases: []
source_roots:
  - models/bonsai-8b.md
representative_docs:
  - models/bonsai-8b.md
terms: []
status: verified
evidence:
  identity:
    - "models/bonsai-8b.md:5-7 names Bonsai-8B and identifies it as a Qwen3-8B dense variant."
  summary:
    - "models/bonsai-8b.md:7 supports the model-family and dense-variant description; local experiment details are omitted."
  aliases: []
  category:
    - "CATEGORIES.md:10, 19-20; models/bonsai-8b.md:7 documents a model variant, not a serving backend."
notes:
  - "One-bit/end-to-end-training and Q1_0 details are omitted from portable identity; P100 benchmarks are deployment/evaluation material."
  - "The native-context decision link does not establish a separate model identity or backend compatibility."
```

## GPT-OSS-20B

```yaml
id: gpt-oss-20b
name: GPT-OSS-20B
category: models
summary: GPT-OSS-20B is a 20B-parameter dense language model.
aliases: []
source_roots:
  - models/gpt-oss-20b.md
representative_docs:
  - models/gpt-oss-20b.md
terms: []
status: verified
evidence:
  identity:
    - "models/gpt-oss-20b.md:1-7 identifies the document as model, names GPT-OSS-20B and records 20B Dense."
  summary:
    - "models/gpt-oss-20b.md:7 records 20B Dense; quantization, context, format and experiment details are omitted."
  aliases: []
  category:
    - "models/gpt-oss-20b.md:1-7 identifies a model; CATEGORIES.md:10, 19-20 defines models."
notes:
  - "Verified concerns documentary identity only, not installation, operation or backend compatibility."
  - "B35 delivered its full report inline, not at its designated report path; source HEAD remains unconfirmed."
```

## LFM2.5-8B-A1B

```yaml
id: lfm2.5-8b-a1b
name: LFM2.5-8B-A1B
category: models
summary: LFM2.5-8B-A1B is a hybrid mixture-of-experts language model.
aliases: []
source_roots:
  - models/lfm25-8b-a1b.md
representative_docs:
  - models/lfm25-8b-a1b.md
terms: []
status: verified
evidence:
  identity:
    - "models/lfm25-8b-a1b.md:1-7 identifies the document as model, names LFM2.5-8B-A1B and records hybrid MoE."
  summary:
    - "models/lfm25-8b-a1b.md:7 records hybrid MoE; quantization, hardware, backend and experiment details are omitted."
  aliases: []
  category:
    - "models/lfm25-8b-a1b.md:1-7 identifies a model; CATEGORIES.md:10, 19-20 defines models."
notes:
  - "Verified concerns documentary identity only, not installation, operation or backend compatibility."
  - "B35 delivered its full report inline, not at its designated report path; source HEAD remains unconfirmed."
```

## North-Mini-Code-1.0

```yaml
id: north-mini-code-1-0
name: North-Mini-Code-1.0
category: models
summary: North-Mini-Code-1.0 is a provisional label for a reported coding model whose independent portable identity remains unconfirmed.
aliases: []
source_roots:
  - models/north-mini-code.md
representative_docs:
  - models/north-mini-code.md
terms: []
status: candidate
evidence:
  identity:
    - "models/north-mini-code.md:5-7 names North-Mini-Code-1.0 and calls it a coding model."
  summary:
    - "models/north-mini-code.md:5-7 supports only the reported coding-model description; the summary preserves the unresolved portable identity."
  aliases: []
  category:
    - "models/north-mini-code.md:5-7 identifies the subject as a coding model; CATEGORIES.md:10, 19-20 defines models. Portability is not established, so status remains candidate."
notes:
  - "The page gives no model publisher/source or independently verifiable identity material; undeployed status is not identity evidence."
  - "Quantization, deployment, memory and comparison details are omitted and do not establish backend compatibility."
```

## Ternary-Bonsai-27B

```yaml
id: ternary-bonsai-27b
name: Ternary-Bonsai-27B
category: models
summary: Ternary-Bonsai-27B is a provisional label for a reported ternary-quantized model build whose separate portable identity and lineage remain unconfirmed.
aliases: []
source_roots:
  - models/ternary-bonsai-27b.md
representative_docs:
  - models/ternary-bonsai-27b.md
terms: []
status: candidate
evidence:
  identity:
    - "models/ternary-bonsai-27b.md:3, 6-8"
  summary:
    - "models/ternary-bonsai-27b.md:8 reports the ternary-quantized build; the summary intentionally leaves separate identity and lineage unresolved."
  aliases: []
  category:
    - "CATEGORIES.md:10-11, 19-20; models/ternary-bonsai-27b.md:3, 6-8 places the page in the model/build topic. Independent portable identity remains unresolved."
notes:
  - "The source names Qwen3.6-27B as the underlying hybrid-variant reference, but does not establish whether this is an independent model or only a quantized/build artifact."
  - "1.71 bpw, Q2_0, 7.17 GB, dspark and T10 experiment details are not aliases or portable identity claims."
  - "The PrismML llama.cpp fork and self-compiled sm75 CUDA requirement describe this build, not a model-to-backend relation or universal serving requirement."
```

## Routine prompt projection

Only the following fields are projected into the first-layer context: `id`, `name`, `category`, `summary`, and non-empty `aliases`. All current direct project relations in `PROJECT-RELATIONSHIPS.md` are marked `omit` and are not routinely appended.
