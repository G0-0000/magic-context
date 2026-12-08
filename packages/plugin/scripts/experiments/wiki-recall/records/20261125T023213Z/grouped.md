<!-- source: agent/magic-context/classify-memories-status.md | heading: classify-memories 运行状态与新六类落盘核查（只读勘察） -->

<!-- S01B001#L20-L20 -->
- 日期：2026-09-16

<!-- source: agent/magic-context/classify-memories-status.md | heading: classify-memories 运行状态与新六类落盘核查（只读勘察） > A. 各类别记忆分布（status='active'，共 83 条） -->

<!-- S01B010#L38-L47 -->
| category | 现役条数 | 归属 |
|---|---|---|
| OPS_RULES | 26 | 新六 |
| CONFIG_VALUES | 23 | 新旧交叉 |
| RESEARCH | 13 | 新六 |
| INCIDENTS | 10 | 新六 |
| ENV_STATE | 8 | 新六 |
| PROJECT_RULES | 2 | 旧五 |
| NAMING | 1 | 旧五 |
| MODEL_KNOWLEDGE | 0 | 新六（现役为零） |

<!-- source: agent/magic-context/classify-memories-status.md | heading: classify-memories 运行状态与新六类落盘核查（只读勘察） > B. 最近 7 天新写入记忆的 category 分布（created_at 字段，毫秒 epoch；cutoff 2026-09-09 08:07） -->

<!-- S01B014#L55-L55 -->
- 7 天共新建 58 条（现役 41 / 已归档 17）。

<!-- S01B015#L56-L56 -->
- 现役按类别：OPS_RULES 12、CONFIG_VALUES 12、RESEARCH 8、INCIDENTS 3、ENV_STATE 3、PROJECT_RULES 2、NAMING 1。

<!-- S01B016#L57-L57 -->
- 新六类占比 38/41（92.7%）；3 条旧五类（PROJECT_RULES×2、NAMING×1）全部由 dreamer（retrospective 任务）写入，即 dreamer 自带 prompt 仍用旧五类名。

<!-- source: agent/magic-context/classify-memories-status.md | heading: classify-memories 运行状态与新六类落盘核查（只读勘察） > C. classify-memories 运行痕迹 -->

<!-- S01B023#L69-L69 -->
**任务性质（重要）**：`classify-memories` 是**打分任务**，不是分类任务。dist 中定义 "Scores memory importance, scope, and shareability"；写库语句仅 `SET importance=?, scope=?, shareable=?, classified_at=?`。它每轮全量复核现役记忆的 importance/scope/shareable 三列并批量盖章 `classified_at`（最近一轮 82 条现役记忆的 classified_at 全部落在同一 ~50ms 窗口内，即批量盖章）。**category 不归它管**。

<!-- source: backend/magic-context/upstream-contribution-process.md | heading: 调研：magic-context 上游贡献流程（issue + PR 准备） > 发现 > 3. 我方 issue / PR 记录与维护者偏好 -->

<!-- S02B061#L131-L139 -->
| 编号 | 类型 | 标题 | 状态 | 时间（UTC） |
|---|---|---|---|---|
| [#421](https://github.com/cortexkit/magic-context/issues/421) | issue | Config parse error silently swallowed | **closed completed**（维护者修，0.41.4） | 开 09-04，关 09-06 |
| [#422](https://github.com/cortexkit/magic-context/issues/422) | issue | `/ctx-status` Cache TTL 显示 DB seed | **closed completed** | 同批，关 09-06 |
| [#428](https://github.com/cortexkit/magic-context/issues/428) | issue | dismissed notes 可搜且 positional 1.00；求 limit/threshold/decay/rerank | **closed completed**（修资格+校准；**拒绝**新配置旋钮） | 开 09-07，评 09-08；issue 页显示关于 09-13 |
| [#429](https://github.com/cortexkit/magic-context/issues/429) | issue | ctx_search 工具描述缺 hybrid 问法指导 | **closed completed**（维护者自行改 master） | 开 09-07，关 09-08 |
| [#430](https://github.com/cortexkit/magic-context/pull/430) | PR | docs(ctx_search): 工具描述（Refs #429） | **closed abandoned**（`merged_at: null`） | 开 09-07，关 09-08 与 #429 同时 |
| [#436](https://github.com/cortexkit/magic-context/issues/436) | issue | ctx_memory update 忽略 category | **closed completed** via #438 | 开 09-11，关 09-12 |
| [#438](https://github.com/cortexkit/magic-context/pull/438) | PR | fix(ctx_memory): honor category in update | **merged** 09-12T00:37Z by **ualtinok** | 开 09-11；约 4.5h 内合入 |

<!-- source: plugin/magic-context/ctx-memory-update-category-upstream.md | heading: Magic Context：ctx_memory update 改分类的上游 issue/PR 准备 > 结论 -->

<!-- S07B001#L21-L21 -->
[cortexkit/magic-context](https://github.com/cortexkit/magic-context) 的 `ctx_memory update` 当前不能可靠地把记忆迁移至新 `category`：TS 实现的更新 SQL 仅写入内容及相关派生字段，更新分支还在 duplicate 查重、mutation 队列记录和成功回显中继续使用旧分类。

<!-- source: plugin/magic-context/memory-mess-diagnosis.md | heading: magic-context 记忆「乱」诊断：分类分布 / 抽样 / 排名机制 / 可配空间 -->

<!-- S08B001#L22-L22 -->
- 核查时间：2026-09-11

<!-- S08B002#L23-L23 -->
- 对象：`magic-context` 记忆库（`context.db`，约 187M）、`@cortexkit/pi-magic-context@0.41.4`
