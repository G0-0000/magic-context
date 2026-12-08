<!-- source: agent/pi-subagents/pi-subagent-child-env.md#L24-L56 1. 变量在何处设置 / 读取 -->
## 1. 变量在何处设置 / 读取

### 设置点（全盘仅一处）

`src/runs/background/subagent-runner.ts:179-185`：

```ts
// This process hosts child sessions. An ambient copy of pi-subagents loaded
// into one of them must register nothing; the variable marks the process as a
// child host.
process.env[SUBAGENT_CHILD_ENV] = "1";
```

- 属 **进程级 `process.env` 直写**，但位于 `subagent-runner.ts` 模块顶层，仅在被加载执行时生效。
- 该模块的加载者只有两处（全盘 grep 核验）：
  - `src/runs/background/binary-bootstrap.ts:4` —— `import { runConfiguredSubagent } from "./subagent-runner.ts"`，即被 **spawn 出来的 runner 进程的入口文件**；
  - `src/runs/background/async-execution.ts:546` —— 仅 `path.join(...)` 拼出 runner 文件路径用于 spawn，不 import 其模块。
- **父进程（主会话）的导入图中不含 subagent-runner.ts**，故该行永不于主进程执行。

常量定义：`src/runs/shared/child-runtime-config.ts:15` `export const SUBAGENT_CHILD_ENV = "PI_SUBAGENT_CHILD";`；同文件头注释明确其作用域为「Set in processes that host child sessions (the async runner)」。

### 读取点（全部只读）

| 位置 | 性质 |
|---|---|
| `src/extension/index.ts:4`（模块顶层 `registerParentExtension`） | 主进程扩展注册时判定，为真则整个扩展不注册（`:424` 二次校验） |
| `src/extension/index.ts:980` | 设置 `PI_SUBAGENT_PARENT_SESSION` 前的判定 |
| `src/extension/doctor.ts:211-212` | doctor 诊断输出 |

### 关键旁证：异步路径的 env 注入不含本变量

`src/runs/shared/child-launch.ts:161-170` `childProcessEnv()` 只设 `PI_SUBAGENT_EXTENSION_BINDINGS` 与 `MCP_DIRECT_TOOLS`，**不含** `PI_SUBAGENT_CHILD`；且 `:305` 显示该 processEnv 仅 `input.host === "runner"` 时附加。即设计上把「子进程标记」完全交给 runner 进程自举（模块顶层自设），而非 spawn env 传入。


<!-- source: agent/pi-subagents/pi-subagent-child-env.md#L57-L82 2. 子 agent 运行机制：同进程还是子进程 -->
## 2. 子 agent 运行机制：同进程还是子进程

pi-subagents 有且仅有两条执行路径（`src/extension/index.ts:9`：「Toggle: async parameter (default: true)」）。

### 路径 A：async（默认）—— 独立 OS 进程

- `src/runs/background/async-execution.ts:540-590` `spawnRunner()`：配置写盘（`cfgPath`）后，以 `resolveBunPiExecutable()`/`resolveNodeExecutable()` + `binary-bootstrap.ts` **spawn 全新进程**（`:546` runner 路径、`:547` bootstrap 路径、后续 fd 重定向/日志）。
- runner 进程启动即 import `binary-bootstrap.ts` → `subagent-runner.ts`，模块顶层 `:185` 设 `PI_SUBAGENT_CHILD=1`。**只污染 runner 自身进程**；OS 进程环境不可上行污染父进程。
- runner 进程内再由 `loadRunnerChildSessionFactory`（`src/runs/background/runner-child-sessions.ts:5-13`）创建子会话 —— **子会话与 runner 同进程**。

### 路径 B：foreground（async:false）—— 与主会话同进程

- `src/runs/foreground/subagent-executor.ts:3892` 调 `runSync`（`src/runs/foreground/execution.ts:2232`）。
- `execution.ts:596` `const childSessions = options.childSessionFactory ?? childSessionFactory();` → 默认工厂 `createDefaultChildSessionFactory`（`src/runs/shared/child-session.ts:206-214`：real pi sessions sharing one `ModelRuntime`，created lazily…dropped on `dispose()`）。
- `execution.ts:1388` `childSessions.create(input)` → `child-session.ts` 的 `open()` 内 `pi.createAgentSession(...)`（约 `:283`）—— **在父进程内**用共享 ModelRuntime 建会话；`execution.ts:1427` `await created.prompt(...)` 后整个 agent 循环在父进程事件循环内运行。
- **此路径全程不设 `PI_SUBAGENT_CHILD`**：`buildInProcessChildLaunch({... host: "parent" })`（`execution.ts:447`）→ `child-launch.ts:305` processEnv 仅 runner host 才附加；`childProcessEnv()` 本身也不含该变量。
- 前台子会话 `ambientExtensions=false`（`child-launch.ts:298`）→ `child-session.ts:240` `noExtensions: !launch.ambientExtensions` 为 true —— **前台子会话默认不自动加载 `~/.pi/agent/extensions/` 下的 orchestrator-prompt-inject / ceiling**（除非 agent 配置显式列入 extensions，走 `child-tool-plan.ts:505-521` extensionArgs）。

### ①号（加载时守卫）与 ②号（每轮守卫）在各路径的表现

| 场景 | 进程内 `PI_SUBAGENT_CHILD` | prompt-inject 是否加载 | 守卫结果 |
|---|---|---|---|
| 主会话 | 永不设置 | 是（常驻） | ①②均为假 → 正常注入 |
| 前台子会话（同进程） | 未设置 | 默认不加载（noExtensions） | 不涉守卫 |
| async runner 进程 | 模块顶层即 =1 | 是（ambient 加载） | ①为真 → 扩展直接不注册；②号为双保险 |


<!-- source: agent/pi-subagents/pi-subagent-child-env.md#L141-L145 7. PI_SUBAGENT_CAPABILITY_CEILING_V1 专项 -->
## 7. PI_SUBAGENT_CAPABILITY_CEILING_V1 专项

- 该变量名**仅存在于用户自研扩展** `orchestrator-ceiling.ts:16,35`（及其 .bak），pi-subagents 全库（含 capability-ceiling.ts、child-tool-plan.ts、async-execution.ts）**零设置、零引用**。
- 现行 ceiling 传递机制是进程内经 `ChildRuntimeConfig.capabilityCeiling`（`child-runtime-config.ts:64`）直传 + `registerSubagentCapabilityCeiling` 按会话 key 解析——**不经环境变量**。orchestrator-ceiling 守卫中 `process.env[SUBAGENT_ENV]` 分支是**死守卫**，实际生效的只有 `PI_SUBAGENT_CHILD === "1"` 分支。runner 进程内该值为 1，ceiling 拦截同样被 ①号守卫跳过，功能无恙，但注释所述「注入环境变量」机制已与实现脱节。


<!-- source: agent/pi-subagents/session-start-no-refire.md#L29-L66 1. 前台（同进程，async:false）子会话创建链路 -->
## 1. 前台（同进程，async:false）子会话创建链路

### 1.1 创建入口

`~/.pi/agent/npm/node_modules/pi-subagents/src/runs/shared/child-session.ts`：

- **L205-267** `createDefaultChildSessionFactory().create(launch)`：
  - L222-240 为子会话 new 一个**全新的** `pi.DefaultResourceLoader`，关键参数：
    - L236 `noExtensions: !launch.ambientExtensions`
    - L237 `additionalExtensionPaths: launch.extensionPaths`（仅 tool-plan 显式 `--extension` 项）
    - L238 `extensionFactories: launch.hooks`（pi-subagents 自己的 captured inline hooks）
  - L267-281 `pi.createAgentSession({ ..., resourceLoader: loader, sessionStartEvent: { type: "session_start", reason: "startup" } })`
  - L283-289 `session.bindExtensions({ mode: "print", ... })`

### 1.2 前台 launch 的 ambientExtensions 恒为 false

`pi-subagents/src/runs/shared/child-launch.ts`：

- **L286** `const ambientExtensions = input.host === "runner" && !toolPlan.disableAmbientExtensions;`

`host === "runner"` 仅 async 后台路径为真（child-launch.ts L297 同样只在 runner 路径注入 processEnv）。**前台同进程子会话 `ambientExtensions = false` → L236 `noExtensions: true`**。

→ 前台子会话的 loader 不发现、不加载 `~/.pi/agent/extensions/` 下任何扩展（含 orchestrator-ceiling、orchestrator-prompt-inject）。子会话的 ExtensionRunner 里只有 pi-subagents 内联 hooks（`child-hooks.ts` 的 completion-intent 等）。

### 1.3 session_start 发射点（pi 核心）

`@earendil-works/pi-coding-agent/dist/core/agent-session.js`：

- **L1924-1928** `bindExtensions()`：`await this._extensionRunner.emit(this._sessionStartEvent);` —— `this` 是**子 AgentSession 实例**，`_extensionRunner` 是子会话自己的 runner。
- **L2202** `_buildRuntime()`：`this._extensionRunner = new ExtensionRunner(extensionsResult.extensions, ...)`，`extensionsResult` 来自 `this._resourceLoader.getExtensions()`（L2192）——即**该 session 自己的 loader**。
- **L152** `this._sessionStartEvent = config.sessionStartEvent ?? { type: "session_start", reason: "startup" }` —— 事件对象按会话持有，无全局总线。

→ **主会话注册的钩子收不到子会话的 session_start**。

### 1.4 noExtensions:true 的旁证：readonly evidence

`child-session.ts` L116（`readonly-session-evidence.ts`）：`return launch.ambientExtensions === false && !launch.extensionPaths.length` —— pi-subagents 自己把「无扩展子会话」作为只读证据的判定条件，与上述一致。


<!-- source: agent/pi-subagents/session-start-no-refire.md#L67-L77 2. async（后台 runner 子进程）路径 -->
## 2. async（后台 runner 子进程）路径

`pi-subagents/src/runs/background/async-execution.ts`：

- **L540** `spawnRunner(...)`；**L594** `--import runner-peer-preload.mjs`；**L599** `const proc = spawn(command, args, {...})`。
- 主进程侧 grep `AgentSession|createAgentSession|bindExtensions`（async-execution.ts / async-resume.ts / retained-children.ts）**零命中**。
- 全 pi-subagents src 中 `createAgentSession` 唯一出现点就是 `child-session.ts:267`（前台同进程工厂与 runner 进程共用同一工厂实现，`runner-child-sessions.ts` L25）。
- runner 子进程入口 `subagent-runner.ts`（独立进程）内 `loadRunnerChildSessionFactory` → 同一 `createDefaultChildSessionFactory`，在**子进程内**建会话、`bindExtensions({mode:"print"})` 发射 session_start——与主进程完全隔离。

→ **async 委派在主进程中不创建、不触碰任何 session**。主进程 pi-subagents 侧只有 job 状态机（status json）与 notify 投递。

