<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 -->

<!-- S01B003#L22-L22 -->
- **结论先行：假设排除** —— pi-subagents 两条子 agent 路径均不会在主会话进程中设置 `PI_SUBAGENT_CHILD=1`；首调与后续调用亦无进程归属差异（各路径全程同进程）。主会话守卫偶发失效须另寻根因（见「假设排除后的下一步」）。

<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 > 1. 变量在何处设置 / 读取 > 设置点（全盘仅一处） -->

<!-- S01B005#L30-L35 -->
```ts
// This process hosts child sessions. An ambient copy of pi-subagents loaded
// into one of them must register nothing; the variable marks the process as a
// child host.
process.env[SUBAGENT_CHILD_ENV] = "1";
```

<!-- S01B010#L41-L41 -->
- **父进程（主会话）的导入图中不含 subagent-runner.ts**，故该行永不于主进程执行。

<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 > 1. 变量在何处设置 / 读取 > 关键旁证：异步路径的 env 注入不含本变量 -->

<!-- S01B013#L55-L55 -->
`src/runs/shared/child-launch.ts:161-170` `childProcessEnv()` 只设 `PI_SUBAGENT_EXTENSION_BINDINGS` 与 `MCP_DIRECT_TOOLS`，**不含** `PI_SUBAGENT_CHILD`；且 `:305` 显示该 processEnv 仅 `input.host === "runner"` 时附加。即设计上把「子进程标记」完全交给 runner 进程自举（模块顶层自设），而非 spawn env 传入。

<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 > 2. 子 agent 运行机制：同进程还是子进程 > 路径 A：async（默认）—— 独立 OS 进程 -->

<!-- S01B016#L64-L64 -->
- runner 进程启动即 import `binary-bootstrap.ts` → `subagent-runner.ts`，模块顶层 `:185` 设 `PI_SUBAGENT_CHILD=1`。**只污染 runner 自身进程**；OS 进程环境不可上行污染父进程。

<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 > 2. 子 agent 运行机制：同进程还是子进程 > 路径 B：foreground（async:false）—— 与主会话同进程 -->

<!-- S01B021#L72-L72 -->
- **此路径全程不设 `PI_SUBAGENT_CHILD`**：`buildInProcessChildLaunch({... host: "parent" })`（`execution.ts:447`）→ `child-launch.ts:305` processEnv 仅 runner host 才附加；`childProcessEnv()` 本身也不含该变量。

<!-- S01B022#L73-L73 -->
- 前台子会话 `ambientExtensions=false`（`child-launch.ts:298`）→ `child-session.ts:240` `noExtensions: !launch.ambientExtensions` 为 true —— **前台子会话默认不自动加载 `~/.pi/agent/extensions/` 下的 orchestrator-prompt-inject / ceiling**（除非 agent 配置显式列入 extensions，走 `child-tool-plan.ts:505-521` extensionArgs）。

<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 > 2. 子 agent 运行机制：同进程还是子进程 > ①号（加载时守卫）与 ②号（每轮守卫）在各路径的表现 -->

<!-- S01B023#L77-L81 -->
| 场景 | 进程内 `PI_SUBAGENT_CHILD` | prompt-inject 是否加载 | 守卫结果 |
|---|---|---|---|
| 主会话 | 永不设置 | 是（常驻） | ①②均为假 → 正常注入 |
| 前台子会话（同进程） | 未设置 | 默认不加载（noExtensions） | 不涉守卫 |
| async runner 进程 | 模块顶层即 =1 | 是（ambient 加载） | ①为真 → 扩展直接不注册；②号为双保险 |

<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 > 7. PI_SUBAGENT_CAPABILITY_CEILING_V1 专项 -->

<!-- S01B056#L143-L143 -->
- 该变量名**仅存在于用户自研扩展** `orchestrator-ceiling.ts:16,35`（及其 .bak），pi-subagents 全库（含 capability-ceiling.ts、child-tool-plan.ts、async-execution.ts）**零设置、零引用**。

<!-- S01B057#L144-L144 -->
- 现行 ceiling 传递机制是进程内经 `ChildRuntimeConfig.capabilityCeiling`（`child-runtime-config.ts:64`）直传 + `registerSubagentCapabilityCeiling` 按会话 key 解析——**不经环境变量**。orchestrator-ceiling 守卫中 `process.env[SUBAGENT_ENV]` 分支是**死守卫**，实际生效的只有 `PI_SUBAGENT_CHILD === "1"` 分支。runner 进程内该值为 1，ceiling 拦截同样被 ①号守卫跳过，功能无恙，但注释所述「注入环境变量」机制已与实现脱节。

<!-- source: agent/pi-subagents/session-start-no-refire.md -->

<!-- S02B001#L17-L17 -->
结论：**假设不成立——无重燃路径**。per-session `ExtensionRunner` 隔离 + 前台子会话根本不加载宿主扩展 + async 路径全在子进程，三者共同排除「新建 subagent → 主会话 session_start 重跑 → 工具集改写 → 前缀变化 → cache miss」这条因果链。

<!-- source: agent/pi-subagents/session-start-no-refire.md | heading: 1. 前台（同进程，async:false）子会话创建链路 > 1.2 前台 launch 的 ambientExtensions 恒为 false -->

<!-- S02B013#L49-L49 -->
`host === "runner"` 仅 async 后台路径为真（child-launch.ts L297 同样只在 runner 路径注入 processEnv）。**前台同进程子会话 `ambientExtensions = false` → L236 `noExtensions: true`**。

<!-- S02B014#L51-L51 -->
→ 前台子会话的 loader 不发现、不加载 `~/.pi/agent/extensions/` 下任何扩展（含 orchestrator-ceiling、orchestrator-prompt-inject）。子会话的 ExtensionRunner 里只有 pi-subagents 内联 hooks（`child-hooks.ts` 的 completion-intent 等）。

<!-- source: agent/pi-subagents/session-start-no-refire.md | heading: 1. 前台（同进程，async:false）子会话创建链路 > 1.3 session_start 发射点（pi 核心） -->

<!-- S02B019#L61-L61 -->
→ **主会话注册的钩子收不到子会话的 session_start**。

<!-- source: agent/pi-subagents/session-start-no-refire.md | heading: 2. async（后台 runner 子进程）路径 -->

<!-- S02B025#L74-L74 -->
- runner 子进程入口 `subagent-runner.ts`（独立进程）内 `loadRunnerChildSessionFactory` → 同一 `createDefaultChildSessionFactory`，在**子进程内**建会话、`bindExtensions({mode:"print"})` 发射 session_start——与主进程完全隔离。

<!-- S02B026#L76-L76 -->
→ **async 委派在主进程中不创建、不触碰任何 session**。主进程 pi-subagents 侧只有 job 状态机（status json）与 notify 投递。
