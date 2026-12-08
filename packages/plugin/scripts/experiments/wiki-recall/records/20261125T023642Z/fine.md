<!-- source: agent/pi-subagents/pi-subagent-child-env.md#L122-L132 5. 假设排除后的下一步 -->
## 5. 假设排除后的下一步

**pi-subagents 范围内：无任何委派路径可令主会话进程内 `PI_SUBAGENT_CHILD` 变为 "1"。** OS 进程环境单向继承（父→子），子进程对 `process.env` 的写入物理上不可达父进程；主进程内唯一可能执行该写入的模块（subagent-runner.ts）不在主进程导入图中。

若「失效皆在新建 subagent 之后但仅偶发」属实，可能方向（本报告范围外、仅供下一步排查）：

1. **Pi 启动环境即带该变量**：若 Pi 由某个本身处于 runner 进程内的脚本/wrapper 启动（嵌套 spawn、`pi` 从子会话内拉起新 `pi`），新主会话自诞生起 `PI_SUBAGENT_CHILD=1` → ①号守卫为真 → 扩展从加载起就不注册，表现为「新建 subagent 后重启/新开会话便始终无注入块」，且每轮皆然而非偶发。可用 `ps eww <pi-pid> | grep PI_SUBAGENT` 或启动脚本核查。
2. **失效现象与注入块无因果**：`<orchestrator_role>` 缺席更直接的嫌疑是 `loadOrchestratorBody()` 的 mtime 缓存（`orchestrator-prompt-inject.ts:36-56`：ENOENT 时 cache=null 静默返回 null → 该轮不注入但前缀仍变）或 `event.systemPrompt?.includes(BEGIN_MARKER)` 去重分支。两者都会造成「偶发缺块 + 缓存前缀变化」，与 subagent 时间相邻纯属时序巧合。
3. **第三方派发器**：`~/.pi/agent/extensions/` 之外的派发扩展（如既往调研过的 async-subagent-isolation，以 `process.execPath + process.argv[1]` 重启完整 pi）spawn 的子进程继承父 env 副本——仍是父→子单向，不反向污染；但这类子进程**不带** `PI_SUBAGENT_CHILD`，会使子侧守卫失效（子被注入主编排块/被 ceiling 拦截），方向与本假设相反，勿混淆。
4. **多 Pi 实例/会话串环境**：runner 进程复用、`PI_SUBAGENT_PARENT_SESSION` 在共享 shell 中残留等，影响的是 PARENT_SESSION 而非 CHILD。


<!-- source: agent/pi-subagents/web-tools-abort-after-restart.md#L44-L49 结论 -->
## 结论

- `web_search` 与 `web_fetch` 在 0.70.1 重启后**均已恢复正常可用**。
- 未复现「runner 事件循环冻结」迹象；本次请求正常出网（经本地 HTTP 代理），工具结果合法完整。
- 由此推断：此前的 abort/timeout 属重启前后态问题，重启后自愈；重启是此类工具失败的首选处置手段（先复测，勿急换方案）。

