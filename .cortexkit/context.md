# Magic Context 项目参考文档

本文件为直忆（strata-ask）存盘语料之固定参考文档，置于项目 git 根；记忆库语料节（【项目参考文档】）整节读取本文件。内容为稳定方向与名词口径，不随版本细节变动。

## 项目介绍

Magic Context 是长会话编码代理的上下文窗口管理器：在不丢失历史的前提下把会话保持在模型窗口内，同时保持提供商提示词缓存稳定——长会话里缓存前缀即主要成本。它以 OpenCode 插件（`packages/plugin`，TypeScript 核心本体）、Pi/OMP 插件（`packages/pi-plugin`）两种宿主形态发布；全机所有宿主共用一份 SQLite 数据库 `context.db`。

宿主内模式（OpenCode/Pi/OMP 插件宿主）下，系统在每次模型调用前重写即将发送的消息数组与系统提示词；变换本身不调用模型，摘要与后台维护在隐藏子会话中运行。会话页首的归约、历史与记忆全部按既定车道落在此重写之内。模式 3（会话托管于 llm-runner）不在此列：变换以「视图」增量发布、由 runner 应用到每个请求，不逐请求整列重写。

## 本体

- **标签与归约**：每条消息部件与工具输出带 `§N§` 标签；代理用 `ctx_reduce` 标记不再需要的内容，已标记项随后搭一次本来就要重建缓存前缀的变换趟落地。被丢的文本部件留下 `[dropped §N§]` 占位；任何原文都可用 `ctx_expand` 从原始历史完整找回。
- **历史**：史官把较早的原始历史分块写成「分室」摘要，每室四个细节层级并配重要性分数；确定性渲染器按室龄、重要性与当前预算各选一档，历史随年龄优雅退化。
- **提示词头部**：分室、记忆、项目文档与用户画像渲染为开头两条合成用户消息——m[0] 为冻结基线，m[1] 为自上次基线重建以来的增量，两类内容分槽承载，大段稳定前缀得以长期缓存。
- **知识**：`ctx_memory` 写项目记忆（项目级共享）；`ctx_note` 记便签；`ctx_search` 统一检索记忆、会话历史、git 提交与便签；`ctx_expand` 取回原文。
- **压力**：常规归约只搭便车于本来发生的缓存重建，不主动破缓存；接近上限有强制带（约 85%）；实测 95% 且无可折叠内容时拒发请求，而不是把超限请求发出。

## 名词规范

- **直忆接口（strata_ask）**：裸 `ctx_search` 查询由 Strata 会话档（存盘语料）合成应答的通道；查询侧只发新轮＋`strata_session:{restore,splice}`，旁档陈旧（sidecar-stale）或 splice 409/400 时回落经典检索；写档唯在全量重建或固化时发生。
- **直忆文档（.cortexkit/context.md）**：直忆语料之固定参考文档，置项目 git 根；唯全量重建时整节读入档基，查询侧不读；其存在可豁免建档门槛。
- **直忆wiki**：以本地 wiki 语料（用户级语料根 `/home/g0/wiki-sources`）为源的直忆回退通道；默认禁用，语料根与启闭皆用户级、项目级不可改。


## 关键位置

- 数据库：`~/.local/share/cortexkit/magic-context/context.db`（全宿主共用）
- 配置：`~/.config/cortexkit/magic-context.jsonc`
- 日志：`/tmp/pi/magic-context/magic-context.log`
- pi 插件安装位：`~/.pi/agent/npm/node_modules/@cortexkit/pi-magic-context`
- 工作仓：`/home/g0/magic-context/magic-context`（分支 `g0-patched`）
