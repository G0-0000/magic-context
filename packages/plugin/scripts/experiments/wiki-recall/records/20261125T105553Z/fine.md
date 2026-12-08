<!-- source: agent/kimi/11-cli-kimi-command.md#L52-L63 非交互执行（`-p`） -->
## 非交互执行（`-p`）

输出 transcript 样式：thinking 和 Assistant 正文以 `•` 开头；Assistant 正文到 stdout，thinking/工具进度到 stderr。`-p` 模式不请求人工审批，普通工具按 `auto` 权限策略处理，静态 deny 规则仍生效。

```sh
kimi -p "Summarize the current repository status"
kimi -m kimi-code/kimi-for-coding -p "Explain the latest diff"
kimi -p "List changed files" --output-format stream-json
```

`stream-json`：stdout 每行一个 JSON 对象；thinking 不写入 JSONL。


<!-- source: agent/kimi/09-cli-overrides.md#L34-L49 命令行选项 -->
## 命令行选项

| 选项 | 作用 |
| --- | --- |
| `-S, --session [id]` | 恢复会话 |
| `-c, --continue` | 继续上次会话 |
| `-y, --yolo` | 自动批准普通工具调用 |
| `--auto` | auto 权限模式 |
| `--plan` | Plan 模式启动 |
| `-m, --model <model>` | 指定模型别名 |
| `-p, --prompt <prompt>` | 非交互单次 prompt |
| `--output-format <format>` | `text` 或 `stream-json`（仅配 `-p`） |
| `--skills-dir <dir>` | 替换自动发现的 Skills 目录（可重复） |

互斥规则：`--output-format` 只配 `-p`；`--prompt` 不能配 `--yolo`/`--plan`；`--continue` 和 `--session` 互斥；非 prompt 模式下 `--yolo`/`--plan` 不能配 `--continue`/`--session`。


<!-- source: agent/kimi/11-cli-kimi-command.md#L31-L37 flag 冲突规则 -->
### flag 冲突规则

*   `--continue` 与 `--session` 互斥
*   `--yolo` 和 `--auto` 互斥
*   `--prompt` 不能配 `--yolo`/`--auto`/`--plan`（非交互固定 `auto` 权限）
*   `--output-format` 只能配 `--prompt`


<!-- source: agent/kimi/18-cli-hooks.md#L7-L30 工作原理 -->
## 工作原理

配置需要：**事件**、**匹配目标**、**运行脚本**。CLI 把事件详情打包 JSON 经 stdin 传给脚本。响应由退出码和 stdout 决定：

| 退出码 | 含义 | CLI 处理 |
| --- | --- | --- |
| `0` | 放行 | 继续执行；stdout 内容可附加到上下文 |
| `2` | 阻断 | 停止操作；stderr 作为阻断原因 |
| 其他非零值 | 脚本出错 | 默认放行（fail-open） |
| 超时或崩溃 | 异常 | 默认放行（fail-open） |

也可通过 stdout 返回 JSON 阻断：

```json
{
  "hookSpecificOutput": {
    "permissionDecision": "deny",
    "permissionDecisionReason": "请用 rg 代替 grep"
  }
}
```

只有**可阻断事件**（`PreToolUse`、`Stop`、`UserPromptSubmit`）影响主流程；其余是观察型事件。


<!-- source: agent/kimi/18-cli-hooks.md#L63-L88 示例：阻断危险 Shell 命令 -->
## 示例：阻断危险 Shell 命令

```toml
[[hooks]]
event = "PreToolUse"
matcher = "Bash"
command = "node ~/.kimi-code/hooks/block-dangerous-bash.mjs"
timeout = 5
```

```js
// block-dangerous-bash.mjs
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  const payload = JSON.parse(input);
  const command = payload.tool_input?.command ?? '';
  if (command.includes('rm -rf')) {
    console.error('检测到危险命令，已阻断');
    process.exit(2);
  }
});
```

> 因 fail-open 设计，Hooks 适合提醒和轻量拦截，**不应作为唯一安全防线**；高风险操作仍依赖权限审批和人工确认。


<!-- source: agent/kimi/18-cli-hooks.md#L44-L62 事件一览 -->
## 事件一览

| 事件 | Matcher 匹配 | 可阻断？ | 说明 |
| --- | --- | --- | --- |
| `UserPromptSubmit` | 用户提交文本 | ✓ | 返回文本附加上下文 |
| `PreToolUse` | 工具名 | ✓ | 工具调用前（权限检查前） |
| `Stop` | 空字符串 | ✓ | 模型准备结束本轮时 |
| `PostToolUse` | 工具名 | — | 工具成功后 |
| `PostToolUseFailure` | 工具名 | — | 工具失败/被阻断后 |
| `PermissionRequest` | 工具名 | — | 等待审批前 |
| `PermissionResult` | 工具名 | — | 审批结束后 |
| `SessionStart` | `startup`/`resume` | — | 会话启动/恢复后 |
| `SessionEnd` | `exit` | — | 会话关闭后 |
| `SubagentStart` / `SubagentStop` | 子 Agent 名称 | — | 子 Agent 开始/完成 |
| `StopFailure` | 错误类型 | — | 本轮失败后 |
| `Interrupt` | 空字符串 | — | 用户中断时（替代 Stop） |
| `PreCompact` / `PostCompact` | `manual`/`auto` | — | 压缩前后 |
| `Notification` | 通知类型 | — | 后台任务状态变化 |


<!-- source: agent/kimi/07-cli-config-files.md#L198-L208 `permission` -->
## `permission`

`[[permission.rules]]` 数组表，按顺序匹配，第一条命中生效。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `string` | 是 | `allow` / `deny` / `ask` |
| `scope` | `string` | 否 | `turn-override`、`session-runtime`、`project`、`user`；默认 `user` |
| `pattern` | `string` | 是 | `工具名` 或 `工具名(参数模式)`，如 `Read`、`Bash(rm -rf*)` |
| `reason` | `string` | 否 | 调试/审计说明 |


<!-- source: agent/kimi/07-cli-config-files.md#L9-L79 完整示例 -->
## 完整示例

```toml
default_model = "kimi-code/k3"
default_permission_mode = "manual"
default_plan_mode = false
merge_all_available_skills = true
telemetry = true

[providers."managed:kimi-code"]
type = "kimi"
base_url = "https://api.kimi.com/coding/v1"
api_key = ""

[models."kimi-code/k3"]
provider = "managed:kimi-code"
model = "k3"
max_context_size = 1048576
capabilities = [ "thinking", "always_thinking", "image_in", "video_in", "tool_use" ]
display_name = "K3"
support_efforts = [ "max" ]
default_effort = "max"

[models."kimi-code/kimi-for-coding"]
provider = "managed:kimi-code"
model = "kimi-for-coding"
max_context_size = 262144
capabilities = [ "thinking", "always_thinking", "image_in", "video_in", "tool_use" ]

[models."kimi-code/kimi-for-coding-highspeed"]
provider = "managed:kimi-code"
model = "kimi-for-coding-highspeed"
max_context_size = 262144
capabilities = [ "thinking", "always_thinking", "image_in", "video_in", "tool_use" ]

[thinking]
enabled = true
effort = "high"
keep = "all"

[loop_control]
max_retries_per_step = 10
reserved_context_size = 50000

[background]
max_running_tasks = 4
keep_alive_on_exit = false

[services.moonshot_search]
base_url = "https://api.kimi.com/coding/v1/search"
api_key = ""

[services.moonshot_fetch]
base_url = "https://api.kimi.com/coding/v1/fetch"
api_key = ""

[[permission.rules]]
decision = "allow"
pattern = "Read"

[[permission.rules]]
decision = "deny"
pattern = "Bash(rm -rf*)"

[[hooks]]
event = "PreToolUse"
matcher = "Bash"
command = "node ~/.kimi-code/hooks/check-bash.mjs"
timeout = 5
```


<!-- source: agent/kimi/05-cli-interaction.md#L26-L29 审批流程 -->
## 审批流程

产生副作用的工具调用弹出审批面板。方向键选择、Enter 确认，`1`/`2`/`3` 数字键选择；Esc/Ctrl-C/Ctrl-D 拒绝。「Approve for this session」本次会话内同类调用自动放行。永久规则在 config.toml `[[permission.rules]]` 预置。


<!-- source: agent/kimi/01-cli-getting-started.md#L32-L36 升级与卸载 -->
## 升级与卸载

*   **升级**：`kimi upgrade` 或 `npm install -g @moonshot-ai/kimi-code@latest`
*   **卸载**：脚本安装删除 `kimi` 可执行文件；npm 安装 `npm uninstall -g @moonshot-ai/kimi-code`


<!-- source: agent/kimi/20-cli-use-cases.md#L39-L42 一次性脚本与自动化任务 -->
## 一次性脚本与自动化任务

安全批处理可用 `--yolo` 或 `/yolo` 跳过审批，或在 config.toml 预置白名单规则。


<!-- source: agent/kimi/02-cli-migration.md#L24-L31 迁移会发生什么 -->
## 迁移会发生什么

**会被迁移**：配置（`config.toml`）、MCP 服务配置、输入历史、选择的聊天会话。

**不会被迁移**：OAuth 登录凭证、MCP 服务授权（需重新 `/login` 和重新授权）、kimi-cli 插件。

> 迁移**不会改动或删除** `~/.kimi/` 下任何旧数据，kimi-cli 仍可照常使用。迁移可重复运行。导入的会话带 `[imported]` 标记。

