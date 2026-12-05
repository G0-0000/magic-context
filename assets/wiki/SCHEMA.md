# Rebuilt Wiki Ontology Schema

Status: draft for owner review. Scope: the whole Wiki. This is a source-grounded ontology, not a retrieval program, a runtime inventory or a claim of current software compatibility.

## 1. Design constraints

- Project cards are the main artifact. Category and project relationships stay sparse.
- Keep durable evidence in storage, but project only compact routing fields into the first-layer recall context.
- Use five primary categories only. Document type, physical directory and date are metadata, not extra categories.
- Every independent plugin or extension may have its own project card. Do not fold a plugin into its host merely because it integrates with that host.
- Do not build a project-to-project compatibility matrix.
- Current owner corrections supersede older drafts and reports. In particular, `pi-subagents` is an independent project in `extensions`, not a component of the Pi project.
- Unknown identity or unsupported relationships remain unverified; never fill gaps by inference from names or adjacent paths.

## 2. Entity records

### 2.1 Category

Stored fields:

| Field | Rule |
|---|---|
| `id` | One of `agents`, `models`, `inference`, `services`, `extensions`. |
| `label` | Short display name. |
| `scope` | One sentence defining the durable subject boundary. |
| `classification_notes` | Only rules needed to resolve common boundary errors. |
| `evidence` | Source document and section/line anchors for the definition. |

First-layer prompt projection: `id`, `label`, `scope`. Classification notes and evidence stay outside the routine prompt.

### 2.2 Project card

Stored fields:

| Field | Rule |
|---|---|
| `id` | Stable, lowercase canonical identifier. |
| `name` | Canonical display name. |
| `category` | Exactly one primary category ID. |
| `summary` | One sentence saying what the project is and what it is for; no marketing or runtime claims. |
| `aliases` | Established names only: official aliases, old names and observed casing variants. Do not enumerate possible typos. |
| `source_roots` | Wiki-relative directories or files that primarily document this project. |
| `representative_docs` | A small set of source documents supporting identity and scope. |
| `terms` | Optional references to canonical configuration keys, commands, routes or other retrieval-worthy terms. |
| `status` | `verified`, `candidate` or `excluded`. Verification concerns documentary identity, not installation or operation. |
| `evidence` | Exact path and section/line anchor for identity, aliases and category decisions. |
| `notes` | Only bounded qualifications needed to prevent a known misreading. |

First-layer prompt projection: `id`, `name`, `category`, `summary`, and non-empty `aliases`. Source roots remain available to retrieval code but need not be shown to the model. Evidence, status, notes and term provenance stay outside the routine prompt.

### 2.3 Canonical term

Terms are added only when they have demonstrated routing or name-normalization value. Do not generate a complete configuration dictionary in the first pass.

Stored fields: `name`, `kind`, `project`, `aliases`, `evidence` and `status`.

- `kind` may be `config`, `environment`, `command`, `route`, `function`, `error`, `model`, `extension` or `other`.
- `project` is the owning or defining project, not every project that happens to mention the term.
- `aliases` contain established spellings, not arbitrary mistakes.
- A query-time correction may map a misspelling to a canonical name only when the name is present in the supplied ontology or source evidence.

## 3. Relationship rules

### 3.1 Project to category

Every verified or candidate project has exactly one primary `category`. This is stored on the project card and is not duplicated as a project-to-project edge.

Examples under the current owner correction:

- `pi-subagents → extensions`
- `pi → agents`
- `9router → inference`

### 3.2 Category to category

Category relations provide broad routing hints. They do not assert universal compatibility, installation or support. Keep them in `CATEGORIES.md`, with one canonical direction and no inverse duplicate.

Initial relations:

- `extensions — plugin_of → agents`
- `models — runs_on → inference`

Additional category relations require a concrete recurring retrieval need and a source-backed definition.

### 3.3 Project to project

Default: no direct edge.

A direct project edge is allowed only when all conditions hold:

1. The fact is explicitly supported by a source or an owner decision.
2. It is retrieval-relevant.
3. A category relation or alias field cannot express it without losing essential specificity.
4. It does not create a pairwise compatibility matrix.

Store accepted rows in `PROJECT-RELATIONSHIPS.md` with `subject`, `relation`, `object`, `evidence`, `status` and `prompt_policy`.

- Initial direct relation vocabulary: `plugin_of`. Add another predicate only by explicit review.
- `plugin_of` records a specific documented plugin/host fact; it does not imply that every extension supports every agent.
- An alias is not a relationship. Project membership is not `component_of`.
- A category-level routing relation and a specific direct fact may coexist in storage. If the direct row adds no query-time value, mark `prompt_policy: omit` to keep the context small.

### 3.4 Term to project

Store ownership on the term record. Do not create edges to every project that mentions the same term.

## 4. Context discipline

Routine first-layer context contains only:

1. Five compact category rows.
2. The two category relations.
3. Compact project cards.
4. A direct project relation only when its `prompt_policy` is `include` and it is relevant to the query scope.

Exclude from routine context: evidence prose, verification history, exclusions, coverage accounting, long source lists, full term dictionaries and unrelated relationship rows.

The original user question is never rewritten in storage. Name normalization and typo correction happen in the later query plan, using canonical names and aliases supplied here.

## 5. Evidence and acceptance

- Each project identity, category and alias needs exact source evidence or an explicit owner decision.
- Candidate and excluded records never silently become verified.
- Excluded source decisions remain separate from unknown or unfiled projects.
- Old artifacts are leads, not authority when they conflict with current owner corrections.
- Alias collisions, duplicate canonical IDs and contradictory categories are validation failures.
- A category relation must not be read as proof that two particular projects work together.
- A direct project relation must not be inferred merely from a shared name prefix, directory or mentioned product.
- Coverage accounting must distinguish documented projects, unresolved candidates and excluded material.

## 6. Rebuilt artifact set

- `SCHEMA.md`: these field and relationship rules.
- `CATEGORIES.md`: five category definitions and category relations.
- `PROJECT-CARDS.md`: source-grounded project cards.
- `PROJECT-RELATIONSHIPS.md`: sparse, reviewed direct project relations.
- `ACCEPTANCE.md`: focused checks and unresolved coverage.

No FFF query generation, retrieval merging or production `ctx_search` integration is part of this ontology stage.
