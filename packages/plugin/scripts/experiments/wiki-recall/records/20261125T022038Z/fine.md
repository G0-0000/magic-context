<!-- source: agent/kimi/02-cli-migration.md#L14-L23 如何迁移 -->
## 如何迁移

装好 kimi-code 后**第一次运行 `kimi`** 时自动检测 `~/.kimi/` 下旧数据并弹出迁移提示；也可随时手动运行：

```sh
kimi migrate
```

可选择是否迁移聊天会话：**Config only** 或 **Config + N sessions**。


<!-- source: agent/kimi/02-cli-migration.md#L24-L31 迁移会发生什么 -->
## 迁移会发生什么

**会被迁移**：配置（`config.toml`）、MCP 服务配置、输入历史、选择的聊天会话。

**不会被迁移**：OAuth 登录凭证、MCP 服务授权（需重新 `/login` 和重新授权）、kimi-cli 插件。

> 迁移**不会改动或删除** `~/.kimi/` 下任何旧数据，kimi-cli 仍可照常使用。迁移可重复运行。导入的会话带 `[imported]` 标记。


<!-- source: agent/kimi/04-cli-sessions.md#L27-L37 启动与恢复 -->
## 启动与恢复

```sh
kimi                # 新会话
kimi --continue     # 继续当前目录最近会话
kimi --session abc123   # 恢复指定会话
kimi --session      # 交互式浏览
```

`--continue` 与 `--session` 互斥。


<!-- source: agent/kimi/15-cli-mcp.md#L13-L49 配置 -->
## 配置

`mcp.json` 分两层：用户级 `~/.kimi-code/mcp.json` 和项目级 `.kimi-code/mcp.json`（同名项目级覆盖用户级）。

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]
    },
    "linear": {
      "url": "https://mcp.linear.app/mcp"
    },
    "legacy-events": {
      "transport": "sse",
      "url": "https://mcp.example.com/sse"
    }
  }
}
```

可选字段：

| 字段 | 类型 | 适用方式 | 说明 |
| --- | --- | --- | --- |
| `env` | `Record<string,string>` | stdio | 子进程环境变量 |
| `cwd` | `string` | stdio | 子进程工作目录 |
| `headers` | `Record<string,string>` | HTTP、SSE | 静态请求头 |
| `bearerTokenEnvVar` | `string` | HTTP、SSE | bearer token 环境变量名 |
| `enabled` | `boolean` | 全部 | `false` 禁用 |
| `startupTimeoutMs` | `number` | 全部 | 连接超时，默认 `30000` |
| `toolTimeoutMs` | `number` | 全部 | 工具调用超时 |
| `enabledTools` / `disabledTools` | `string[]` | 全部 | 工具白/黑名单 |

TUI 命令：`/mcp-config` 交互配置、`/mcp` 查看连接状态。HTTP/SSE 支持静态凭证；OAuth 用 `/mcp-config login <server-name>`。


<!-- source: agent/kimi/11-cli-kimi-command.md#L52-L63 非交互执行（`-p`） -->
## 非交互执行（`-p`）

输出 transcript 样式：thinking 和 Assistant 正文以 `•` 开头；Assistant 正文到 stdout，thinking/工具进度到 stderr。`-p` 模式不请求人工审批，普通工具按 `auto` 权限策略处理，静态 deny 规则仍生效。

```sh
kimi -p "Summarize the current repository status"
kimi -m kimi-code/kimi-for-coding -p "Explain the latest diff"
kimi -p "List changed files" --output-format stream-json
```

`stream-json`：stdout 每行一个 JSON 对象；thinking 不写入 JSONL。

