# Rebuilt Direct Project Relationships

Status: integrated relationship table for the initial samples, Wave 1 and Wave 2. This table stores only specific, reviewed project facts that cannot be represented by an alias or category relation alone. It is not a compatibility matrix.

All Wiki evidence paths are relative to `/home/g0/wiki-sources`.

| Subject | Relation | Object | Evidence | Status | Prompt policy |
|---|---|---|---|---|---|
| `pi-subagents` | `plugin_of` | `pi` | `plugin/pi-subagents.md:2-3, 11`; Pi-plugin role is also owner-confirmed. | `verified` | `omit` |
| `pi-provider-kimi-code` | `plugin_of` | `pi` | `plugin/pi-provider-kimi-code/responses-migration.md:19-23, 28-40` | `verified` | `omit` |
| `magic-context` | `plugin_of` | `pi` | `plugin/pi/pi-magic-context.md:14`; `infra/magic-context/getting-started/installation.md:60-76` | `verified` | `omit` |
| `magic-context` | `plugin_of` | `opencode` | `infra/magic-context/getting-started/installation.md:41-50, 90-99` | `verified` | `omit` |
| `rtk` | `plugin_of` | `opencode` | `ideas/rtk/README.md:302-309, 365-366` | `verified` | `omit` |
| `pi-open-tui` | `plugin_of` | `pi` | `plugin/pi/pi-open-tui.md:14` | `verified` | `omit` |
| `pi-curated-themes` | `plugin_of` | `pi` | `plugin/pi/pi-curated-themes.md:14` | `verified` | `omit` |

## Why the initial pi-subagents row is stored

The generic `extensions plugin_of agents` category relation cannot identify the particular host named by this plugin. The source explicitly calls pi-subagents a Pi subagent extension, so the specific fact has retrieval value.

Each row is omitted from the routine first-layer prompt because the project-card summary and category relation supply the generic routing context. The structured rows remain available when an exact project relationship is needed.

`plugin_of` does not mean `component_of`: pi-subagents remains an independent project card in `extensions`. This relation makes no installation, runtime-version or universal compatibility claim.

No `pi`/`9router` edge is added. Shared names, paths, client mentions or model-routing references are not sufficient evidence for the initial `plugin_of` vocabulary.

The proposed `oh-my-opencode-slim plugin_of opencode` row from Wave 1 was not integrated because its subject card was not part of the reviewed set. This is a review-boundary decision, not a denial of the documented plugin claim; it may return only with an accepted subject card.

Wave 1 added the pi-provider-kimi-code/Pi and two Magic Context host rows above. Wave 2 added RTK/OpenCode and two Pi extension rows. The RTK row records only the specific documented OpenCode integration; it does not promote RTK's candidate category. All rows remain `omit`, and none asserts installation, runtime versions or general compatibility.
