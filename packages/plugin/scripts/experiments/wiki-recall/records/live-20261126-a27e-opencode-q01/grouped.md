<!-- source: agent/opencode/agents.md | heading: Source: https://opencode.ai/docs/agents > Configure > Tools (deprecated) -->

<!-- S02B036#L151-L151 -->
`tools` is **deprecated**. Prefer the agent's [`permission`](#permissions) field for new configs, updates and more fine-grained control.

<!-- S02B037#L153-L153 -->
Allows you to control which tools are available in this agent. You can enable or disable specific tools by setting them to `true` or `false`. In an agent's `tools` config, `true` is equivalent to `{"*": "allow"}` permission and `false` is equivalent to `{"*": "deny"}` permission.

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions -->

<!-- S21B001#L3-L3 -->
OpenCode uses the `permission` config to decide whether a given action should run automatically, prompt you, or be blocked.

<!-- S21B002#L5-L5 -->
As of `v1.1.1`, the legacy `tools` boolean config is deprecated and has been merged into `permission`. The old `tools` config is still supported for backwards compatibility.

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions > Auto mode -->

<!-- S21B003#L10-L10 -->
Start OpenCode with `--auto` to automatically approve permission requests that are not explicitly denied.

<!-- S21B004#L12-L14 -->
```bash
opencode --auto
```

<!-- S21B005#L16-L16 -->
You can also use auto mode with [`opencode run`](/docs/cli#run).

<!-- S21B006#L18-L20 -->
```bash
opencode run --auto "Refactor this module"
```

<!-- S21B007#L22-L22 -->
Explicit `"deny"` rules are still enforced. Auto mode only changes requests that would otherwise ask for approval.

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

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions > Granular Rules (Object Syntax) > Home Directory Expansion -->

<!-- S21B016#L62-L62 -->
You can use `~` or `$HOME` at the start of a pattern to reference your home directory. This is particularly useful for [`external_directory`](#external-directories) rules.

<!-- S21B017#L64-L64 -->
- `~/projects/*` -> `/Users/username/projects/*`

<!-- S21B018#L65-L65 -->
- `$HOME/projects/*` -> `/Users/username/projects/*`

<!-- S21B019#L66-L66 -->
- `~` -> `/Users/username`

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions > Granular Rules (Object Syntax) > External Directories -->

<!-- S21B020#L70-L70 -->
Use `external_directory` to allow tool calls that touch paths outside the working directory where OpenCode was started. This applies to any tool that takes a path as input (for example `read`, `edit`, `glob`, `grep`, and many `bash` commands).

<!-- S21B021#L72-L72 -->
Home expansion (like `~/...`) only affects how a pattern is written. It does not make an external path part of the current workspace, so paths outside the working directory must still be allowed via `external_directory`.

<!-- S21B022#L74-L74 -->
For example, this allows access to everything under `~/projects/personal/`:

<!-- S21B023#L76-L85 -->
```json title="opencode.json"
{
  "$schema": "https://opencode.ai/config.json",
  "permission": {
    "external_directory": {
      "~/projects/personal/**": "allow"
    }
  }
}
```

<!-- S21B024#L87-L87 -->
Any directory allowed here inherits the same defaults as the current workspace. Since [`read` defaults to `allow`](#defaults), reads are also allowed for entries under `external_directory` unless overridden. Add explicit rules when a tool should be restricted in these paths, such as blocking edits while keeping reads:

<!-- S21B025#L89-L101 -->
```json title="opencode.json"
{
  "$schema": "https://opencode.ai/config.json",
  "permission": {
    "external_directory": {
      "~/projects/personal/**": "allow"
    },
    "edit": {
      "~/projects/personal/**": "deny"
    }
  }
}
```

<!-- S21B026#L103-L103 -->
Keep the list focused on trusted paths, and layer extra allow or deny rules as needed for other tools (for example `bash`).

<!-- source: agent/opencode/permissions.md | heading: Source: https://opencode.ai/docs/permissions > Defaults -->

<!-- S21B027#L108-L108 -->
If you don’t specify anything, OpenCode starts from permissive defaults:

<!-- S21B028#L110-L110 -->
- Most permissions default to `"allow"`.

<!-- S21B029#L111-L111 -->
- `doom_loop` and `external_directory` default to `"ask"`.

<!-- S21B030#L112-L112 -->
- `read` is `"allow"`, but `.env` files are denied by default:

<!-- S21B031#L114-L125 -->
```json title="opencode.json"
{
  "permission": {
    "read": {
      "*": "allow",
      "*.env": "deny",
      "*.env.*": "deny",
      "*.env.example": "allow"
    }
  }
}
```

<!-- source: agent/opencode/tools.md | heading: Source: https://opencode.ai/docs/tools > Built-in > edit -->

<!-- S32B004#L15-L15 -->
Modify existing files using exact string replacements.

<!-- S32B005#L17-L24 -->
```json title="opencode.json" {4}
{
  "$schema": "https://opencode.ai/config.json",
  "permission": {
    "edit": "allow"
  }
}
```

<!-- S32B006#L26-L26 -->
This tool performs precise edits to files by replacing exact text matches. It's the primary way the LLM modifies code.

<!-- source: agent/opencode/tools.md | heading: Source: https://opencode.ai/docs/tools > Built-in > apply_patch -->

<!-- S32B013#L63-L63 -->
Apply patches to files.

<!-- S32B014#L65-L72 -->
```json title="opencode.json" {4}
{
  "$schema": "https://opencode.ai/config.json",
  "permission": {
    "edit": "allow"
  }
}
```

<!-- S32B015#L74-L74 -->
This tool applies patch files to your codebase. Useful for applying diffs and patches from various sources.

<!-- S32B018#L80-L82 -->
:::note
The `apply_patch` tool is controlled by the `edit` permission, which covers all file modifications (`edit`, `write`, `apply_patch`).
:::
