# Wiki Categories and Category Relations

Status: draft for owner review. These are the five primary routing categories for the rebuilt whole-Wiki ontology. Category relations are retrieval hints, not assertions of universal compatibility or current deployment.

## 1. Category records

| `id` | Label | Scope |
|---|---|---|
| `agents` | Agents | Agent and host behavior or configuration, including Pi, OpenCode, and Claude Code. |
| `models` | Models | Model identity, weights, capabilities, evaluations, and resource requirements that are portable across serving backends. |
| `inference` | Inference | Model-serving engines and services, including llama.cpp, vLLM, Strata, 9router, runtime APIs, and backend-specific configuration or implementation. |
| `services` | Services | Other system services, such as GBrain, Milvus, and wiki automation. |
| `extensions` | Extensions | Plugins, extensions, MCP, Magic Context, and host integrations. |

Evidence: `WIKI-RECALL-PLAN.md`, section 2, lines 19–27. The definitions are retained rather than replaced with a new taxonomy.

## 2. Boundary rules

- **Agent versus extension:** classify the main artifact. Host or agent behavior belongs to `agents`; a plugin, extension, MCP component or integration artifact belongs to `extensions`. An independent plugin receives its own project card rather than becoming a component of its host.
- **Model versus inference:** portable model facts belong to `models`; backend-specific flags, APIs, bugs, lifecycle and implementation belong to `inference`.
- **Service versus model use:** a service remains `services` when it invokes models; model invocation does not change its primary subject.
- **Multi-subject material:** keep one primary project/category owner and use links or multi-scope retrieval for related subjects. Do not duplicate ownership.
- **Physical paths:** source directories are evidence and retrieval pointers, not the category taxonomy.

Evidence: `WIKI-RECALL-PLAN.md`, section 3, lines 31–40.

## 3. Category relationship table

Only these two initial relations are accepted. Each is stored in one direction, without an inverse duplicate.

| Subject category | Relation | Object category | Routing meaning | Limit |
|---|---|---|---|---|
| `extensions` | `plugin_of` | `agents` | Plugin or integration questions may require both extension documentation and relevant agent-host documentation. | Does not assert that every extension supports every agent. |
| `models` | `runs_on` | `inference` | A model question may require both portable model documentation and backend-specific serving documentation. | Does not assert that every model runs on every inference backend. |

The first relation implements the current owner direction: `pi-subagents` belongs to `extensions`, Pi belongs to `agents`, and the plugin/agent routing relationship is expressed primarily at category level rather than through a large project-pair matrix.

Evidence for the generic routing rules: `PROJECT-CATALOG.md`, lines 17–18. The current project-specific interpretation is bounded by `SCHEMA.md` and reviewed project evidence; it is not a compatibility claim.

## 4. Compact first-layer projection

The routine context needs only the five rows from section 1 and these two relation triples:

```text
extensions plugin_of agents
models runs_on inference
```

Boundary rules, evidence and this explanatory prose remain in storage and are supplied only for authoring or review. Representative examples already present in a scope sentence must not be repeated as a second project list.

## 5. Validation rules

- No sixth primary category may be introduced for a document type, physical folder or date.
- A project has exactly one primary category, while a query may select multiple categories.
- `extensions plugin_of agents` must not be expanded into all possible project pairs.
- `models runs_on inference` must not be expanded into unsupported model/backend compatibility claims.
- Unknown or mixed-subject projects remain candidates until their main durable subject is supported by source evidence.
