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


<!-- source: agent/kimi/00-kimi-code-overview.md#L19-L34 使用官方客户端 -->
### 使用官方客户端

📢 CLI 已升级：Kimi Code CLI 已完成重大版本升级，底层从 Python/uv 迁移至 Node.js。旧版将不再维护。查看 [版本升级](https://www.kimi.com/code/docs/kimi-code-cli/guides/migration.html)，旧版内容见 Python 版 [文档站](https://moonshotai.github.io/kimi-cli/zh/)。

```bash
# macOS / Linux
curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://code.kimi.com/kimi-code/install.ps1 | iex
```

安装完成后运行 `kimi` 启动，首次使用通过 `/login` 登录 Kimi Code 平台。


<!-- source: agent/kimi/01-cli-getting-started.md#L58-L61 数据存放在哪里 -->
## 数据存放在哪里

默认 `~/.kimi-code/`（配置、会话、日志、更新缓存）。用 `KIMI_CODE_HOME` 环境变量迁移。


<!-- source: agent/kimi/04-cli-sessions.md#L27-L37 启动与恢复 -->
## 启动与恢复

```sh
kimi                # 新会话
kimi --continue     # 继续当前目录最近会话
kimi --session abc123   # 恢复指定会话
kimi --session      # 交互式浏览
```

`--continue` 与 `--session` 互斥。


<!-- source: agent/kimi/10-cli-data-locations.md#L9-L34 目录结构 -->
## 目录结构

```
$KIMI_CODE_HOME  （默认 ~/.kimi-code）
├── config.toml             # 用户配置
├── tui.toml                # 终端界面偏好（含自动更新开关）
├── AGENTS.md               # 全局 Kimi 专属 Agent 指令（可选）
├── mcp.json                # 用户级 MCP server 声明（可选）
├── skills/                 # Kimi 专属用户级 Skills（可选）
├── plugins/
│   ├── installed.json      # 已安装 plugin 记录
│   └── managed/            # zip/本地安装的 plugin 副本
├── session_index.jsonl     # 会话索引
├── credentials/            # OAuth 凭据（目录 0700，文件 0600）
│   ├── <name>.json
│   └── mcp/                # MCP server 凭据
├── sessions/               # 会话数据
│   └── <workDirKey>/<sessionId>/
├── bin/                    # 托管 rg / fd 二进制
├── logs/
│   └── kimi-code.log       # 全局诊断日志
├── updates/                # 自动更新状态
└── user-history/
    └── <md5(workDir)>.jsonl  # 输入历史
```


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

