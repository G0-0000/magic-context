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
