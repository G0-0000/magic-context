<!-- source: agent/pi-subagents/pi-subagent-child-env.md | heading: 验证报告：PI_SUBAGENT_CHILD 环境变量泄漏回主会话假设 > 5. 假设排除后的下一步 -->

<!-- S01B047#L128-L128 -->
1. **Pi 启动环境即带该变量**：若 Pi 由某个本身处于 runner 进程内的脚本/wrapper 启动（嵌套 spawn、`pi` 从子会话内拉起新 `pi`），新主会话自诞生起 `PI_SUBAGENT_CHILD=1` → ①号守卫为真 → 扩展从加载起就不注册，表现为「新建 subagent 后重启/新开会话便始终无注入块」，且每轮皆然而非偶发。可用 `ps eww <pi-pid> | grep PI_SUBAGENT` 或启动脚本核查。

<!-- source: agent/pi-subagents/web-tools-abort-after-restart.md | heading: pi-subagents 0.70.1 重启后 web_search / web_fetch 复测简报 > 结论 -->

<!-- S04B009#L46-L46 -->
- `web_search` 与 `web_fetch` 在 0.70.1 重启后**均已恢复正常可用**。

<!-- S04B010#L47-L47 -->
- 未复现「runner 事件循环冻结」迹象；本次请求正常出网（经本地 HTTP 代理），工具结果合法完整。

<!-- S04B011#L48-L48 -->
- 由此推断：此前的 abort/timeout 属重启前后态问题，重启后自愈；重启是此类工具失败的首选处置手段（先复测，勿急换方案）。
