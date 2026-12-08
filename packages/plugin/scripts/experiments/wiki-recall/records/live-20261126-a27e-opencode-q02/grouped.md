<!-- source: agent/opencode/config.md | heading: Source: https://opencode.ai/docs/config > Locations -->

<!-- S05B003#L11-L13 -->
:::note
Configuration files are **merged together**, not replaced.
:::

<!-- S05B004#L15-L15 -->
Configuration files are merged together, not replaced. Settings from the following config locations are combined. Later configs override earlier ones only for conflicting keys. Non-conflicting settings from all configs are preserved.

<!-- S05B005#L17-L17 -->
For example, if your global config sets `autoupdate: true` and your project config sets `model: "anthropic/claude-sonnet-4-5"`, the final configuration will include both settings.

<!-- source: agent/opencode/config.md | heading: Source: https://opencode.ai/docs/config > Locations > Per project -->

<!-- S05B012#L57-L57 -->
Add `opencode.json` in your project root. Project config has the highest precedence among standard config files - it overrides both global and remote configs.

<!-- source: agent/opencode/config.md | heading: Source: https://opencode.ai/docs/config > Schema > Policies -->

<!-- S05B035#L141-L141 -->
Use the `experimental.policies` option to allow or deny OpenCode actions on configured resources. Currently, policies can control which providers OpenCode may use.

<!-- S05B036#L143-L156 -->
```json title="opencode.json"
{
  "$schema": "https://opencode.ai/config.json",
  "experimental": {
    "policies": [
      {
        "effect": "deny",
        "action": "provider.use",
        "resource": "openai"
      }
    ]
  }
}
```

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions -->

<!-- S21B001#L3-L3 -->
OpenCode uses the `permission` config to decide whether a given action should run automatically, prompt you, or be blocked.

<!-- S21B002#L5-L5 -->
As of `v1.1.1`, the legacy `tools` boolean config is deprecated and has been merged into `permission`. The old `tools` config is still supported for backwards compatibility.

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions > Granular Rules (Object Syntax) -->

<!-- S21B009#L29-L29 -->
For most permissions, you can use an object to apply different actions based on the tool input.

<!-- S21B010#L31-L48 -->
```json title="opencode.json"
{
  "$schema": "https://opencode.ai/config.json",
  "permission": {
    "bash": {
      "*": "ask",
      "git *": "allow",
      "npm *": "allow",
      "rm *": "deny",
      "grep *": "allow"
    },
    "edit": {
      "*": "deny",
      "packages/web/src/content/docs/*.mdx": "allow"
    }
  }
}
```

<!-- S21B011#L50-L50 -->
Rules are evaluated by pattern match, with the **last matching rule winning**. A common pattern is to put the catch-all `"*"` rule first, and more specific rules after it.

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions > Granular Rules (Object Syntax) > Wildcards -->

<!-- S21B012#L54-L54 -->
Permission patterns use simple wildcard matching:

<!-- S21B013#L56-L56 -->
- `*` matches zero or more of any character

<!-- S21B014#L57-L57 -->
- `?` matches exactly one character

<!-- S21B015#L58-L58 -->
- All other characters match literally

<!-- source: agent/opencode/policies.md | heading: Source: https://opencode.ai/docs/policies -->

<!-- S23B001#L3-L3 -->
Policies control whether OpenCode may perform an action on a named resource. This feature is experimental and is configured with the `experimental.policies` array in `opencode.json`.

<!-- S23B002#L5-L5 -->
Policies are separate from [permissions](/docs/permissions). Permissions control what tools can do during a session, while policies control whether OpenCode may use a resource such as an LLM provider.

<!-- source: agent/opencode/policies.md | heading: Source: https://opencode.ai/docs/policies > Available Policies -->

<!-- S23B003#L10-L10 -->
OpenCode currently supports one policy action:

<!-- S23B004#L12-L14 -->
| Action         | Resource                      | Description                           |
| -------------- | ----------------------------- | ------------------------------------- |
| `provider.use` | Provider ID, such as `openai` | Allow or deny use of an LLM provider. |

<!-- source: agent/opencode/policies.md | heading: Source: https://opencode.ai/docs/policies > Rule Order -->

<!-- S23B006#L21-L21 -->
When multiple statements match, the last matching statement wins. Put broad rules first, then more specific exceptions after them.

<!-- S23B007#L23-L23 -->
For example, allow only Anthropic:

<!-- S23B008#L25-L43 -->
```json title="opencode.json"
{
  "$schema": "https://opencode.ai/config.json",
  "experimental": {
    "policies": [
      {
        "effect": "deny",
        "action": "provider.use",
        "resource": "*"
      },
      {
        "effect": "allow",
        "action": "provider.use",
        "resource": "anthropic"
      }
    ]
  }
}
```

<!-- S23B009#L45-L45 -->
If no policy matches a provider, provider use is allowed by default.

<!-- S23B010#L47-L47 -->
Policies may be set in both your global config and project config. If policies from both locations match the same provider, your global policy takes priority over the project policy. This prevents a repository from re-enabling a provider that you deny globally.
