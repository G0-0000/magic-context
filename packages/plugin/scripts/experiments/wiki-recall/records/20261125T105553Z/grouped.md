<!-- source: agent/kimi/02-cli-migration.md | heading: 从 kimi-cli 迁移 -->

<!-- S03B002#L5-L5 -->
Kimi Code CLI 已完成重大版本升级，底层从 Python/uv 迁移至 Node.js。旧版将逐渐停止维护。

<!-- source: agent/kimi/02-cli-migration.md | heading: 从 kimi-cli 迁移 > 迁移会发生什么 -->

<!-- S03B010#L26-L26 -->
**会被迁移**：配置（`config.toml`）、MCP 服务配置、输入历史、选择的聊天会话。

<!-- S03B011#L28-L28 -->
**不会被迁移**：OAuth 登录凭证、MCP 服务授权（需重新 `/login` 和重新授权）、kimi-cli 插件。

<!-- S03B012#L30-L30 -->
> 迁移**不会改动或删除** `~/.kimi/` 下任何旧数据，kimi-cli 仍可照常使用。迁移可重复运行。导入的会话带 `[imported]` 标记。

<!-- source: agent/kimi/09-cli-overrides.md | heading: 配置覆盖（Overrides） > 命令行选项 -->

<!-- S10B017#L36-L46 -->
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

<!-- S10B018#L48-L48 -->
互斥规则：`--output-format` 只配 `-p`；`--prompt` 不能配 `--yolo`/`--plan`；`--continue` 和 `--session` 互斥；非 prompt 模式下 `--yolo`/`--plan` 不能配 `--continue`/`--session`。

<!-- source: agent/kimi/11-cli-kimi-command.md | heading: kimi 命令参考 > 主命令选项 > flag 冲突规则 -->

<!-- S12B006#L34-L34 -->
*   `--yolo` 和 `--auto` 互斥

<!-- S12B007#L35-L35 -->
*   `--prompt` 不能配 `--yolo`/`--auto`/`--plan`（非交互固定 `auto` 权限）

<!-- source: agent/kimi/11-cli-kimi-command.md | heading: kimi 命令参考 > 非交互执行（`-p`） -->

<!-- S12B010#L54-L54 -->
输出 transcript 样式：thinking 和 Assistant 正文以 `•` 开头；Assistant 正文到 stdout，thinking/工具进度到 stderr。`-p` 模式不请求人工审批，普通工具按 `auto` 权限策略处理，静态 deny 规则仍生效。

<!-- S12B011#L56-L60 -->
```sh
kimi -p "Summarize the current repository status"
kimi -m kimi-code/kimi-for-coding -p "Explain the latest diff"
kimi -p "List changed files" --output-format stream-json
```

<!-- S12B012#L62-L62 -->
`stream-json`：stdout 每行一个 JSON 对象；thinking 不写入 JSONL。

<!-- source: agent/kimi/14-cli-tools.md | heading: 内置工具参考 -->

<!-- S15B002#L5-L5 -->
内置工具由运行时直接管理，生命周期与会话绑定。**只读类工具默认自动放行**（`Read`、`Grep`、`Glob`），**写入与执行类默认需审批**（`Write`、`Edit`、`Bash`）。

<!-- source: agent/kimi/18-cli-hooks.md | heading: Hooks（钩子） > 工作原理 -->

<!-- S19B004#L11-L16 -->
| 退出码 | 含义 | CLI 处理 |
| --- | --- | --- |
| `0` | 放行 | 继续执行；stdout 内容可附加到上下文 |
| `2` | 阻断 | 停止操作；stderr 作为阻断原因 |
| 其他非零值 | 脚本出错 | 默认放行（fail-open） |
| 超时或崩溃 | 异常 | 默认放行（fail-open） |

<!-- S19B007#L29-L29 -->
只有**可阻断事件**（`PreToolUse`、`Stop`、`UserPromptSubmit`）影响主流程；其余是观察型事件。

<!-- source: agent/kimi/18-cli-hooks.md | heading: Hooks（钩子） > 事件一览 -->

<!-- S19B011#L46-L61 -->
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

<!-- source: agent/kimi/18-cli-hooks.md | heading: Hooks（钩子） > 示例：阻断危险 Shell 命令 -->

<!-- S19B012#L65-L71 -->
```toml
[[hooks]]
event = "PreToolUse"
matcher = "Bash"
command = "node ~/.kimi-code/hooks/block-dangerous-bash.mjs"
timeout = 5
```

<!-- S19B013#L73-L85 -->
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

<!-- S19B014#L87-L87 -->
> 因 fail-open 设计，Hooks 适合提醒和轻量拦截，**不应作为唯一安全防线**；高风险操作仍依赖权限审批和人工确认。

<!-- source: agent/kimi/20-cli-use-cases.md | heading: 常见使用案例 > 一次性脚本与自动化任务 -->

<!-- S21B009#L41-L41 -->
安全批处理可用 `--yolo` 或 `/yolo` 跳过审批，或在 config.toml 预置白名单规则。
