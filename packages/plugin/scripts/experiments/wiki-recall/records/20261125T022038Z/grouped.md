<!-- source: agent/kimi/02-cli-migration.md | heading: 从 kimi-cli 迁移 -->

<!-- S03B002#L5-L5 -->
Kimi Code CLI 已完成重大版本升级，底层从 Python/uv 迁移至 Node.js。旧版将逐渐停止维护。

<!-- source: agent/kimi/02-cli-migration.md | heading: 从 kimi-cli 迁移 > 如何迁移 -->

<!-- S03B007#L16-L16 -->
装好 kimi-code 后**第一次运行 `kimi`** 时自动检测 `~/.kimi/` 下旧数据并弹出迁移提示；也可随时手动运行：

<!-- S03B008#L18-L20 -->
```sh
kimi migrate
```

<!-- S03B009#L22-L22 -->
可选择是否迁移聊天会话：**Config only** 或 **Config + N sessions**。

<!-- source: agent/kimi/02-cli-migration.md | heading: 从 kimi-cli 迁移 > 迁移会发生什么 -->

<!-- S03B010#L26-L26 -->
**会被迁移**：配置（`config.toml`）、MCP 服务配置、输入历史、选择的聊天会话。

<!-- S03B011#L28-L28 -->
**不会被迁移**：OAuth 登录凭证、MCP 服务授权（需重新 `/login` 和重新授权）、kimi-cli 插件。

<!-- S03B012#L30-L30 -->
> 迁移**不会改动或删除** `~/.kimi/` 下任何旧数据，kimi-cli 仍可照常使用。迁移可重复运行。导入的会话带 `[imported]` 标记。

<!-- source: agent/kimi/04-cli-sessions.md | heading: 会话与上下文 -->

<!-- S05B002#L5-L5 -->
所有会话保存在 `$KIMI_CODE_HOME/sessions/`（默认 `~/.kimi-code/sessions/`），按工作目录分组：

<!-- source: agent/kimi/15-cli-mcp.md | heading: MCP（Model Context Protocol） > 配置 -->

<!-- S16B006#L15-L15 -->
`mcp.json` 分两层：用户级 `~/.kimi-code/mcp.json` 和项目级 `.kimi-code/mcp.json`（同名项目级覆盖用户级）。

<!-- source: agent/kimi/11-cli-kimi-command.md | heading: kimi 命令参考 > 非交互执行（`-p`） -->

<!-- S12B010#L54-L54 -->
输出 transcript 样式：thinking 和 Assistant 正文以 `•` 开头；Assistant 正文到 stdout，thinking/工具进度到 stderr。`-p` 模式不请求人工审批，普通工具按 `auto` 权限策略处理，静态 deny 规则仍生效。
