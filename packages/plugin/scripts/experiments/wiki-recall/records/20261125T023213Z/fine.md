<!-- source: agent/magic-context/classify-memories-status.md#L36-L52 A. 各类别记忆分布（status='active'，共 83 条） -->
## A. 各类别记忆分布（status='active'，共 83 条）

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

- 全库 415 条（active 83 / archived 332）全时段分布：OPS_RULES 203、ENV_STATE 70、INCIDENTS 49、RESEARCH 46、CONFIG_VALUES 37、MODEL_KNOWLEDGE 7、PROJECT_RULES 2、NAMING 1。
- MODEL_KNOWLEDGE 现役 0 条：7 条历史记录全部 archived，最近写入 2026-09-08（Kimi Responses 端点那条）。
- 杂类：无。库内 8 个 distinct category 全部落在「旧五 ∪ 新六」并集内，无第三体系类别。


<!-- source: agent/magic-context/classify-memories-status.md#L53-L59 B. 最近 7 天新写入记忆的 category 分布（created_at 字段，毫秒 epoch；cutoff 2026-09-09 08:07） -->
## B. 最近 7 天新写入记忆的 category 分布（created_at 字段，毫秒 epoch；cutoff 2026-09-09 08:07）

- 7 天共新建 58 条（现役 41 / 已归档 17）。
- 现役按类别：OPS_RULES 12、CONFIG_VALUES 12、RESEARCH 8、INCIDENTS 3、ENV_STATE 3、PROJECT_RULES 2、NAMING 1。
- 新六类占比 38/41（92.7%）；3 条旧五类（PROJECT_RULES×2、NAMING×1）全部由 dreamer（retrospective 任务）写入，即 dreamer 自带 prompt 仍用旧五类名。
- 写入主体：agent 人工写（全部新六类）与 dreamer（混合，含旧五类漏网）。


<!-- source: agent/magic-context/classify-memories-status.md#L60-L94 C. classify-memories 运行痕迹 -->
## C. classify-memories 运行痕迹

**存储位置**：数据目录下**没有** dreamer/、logs/ 子目录或 JSONL 任务日志（仅有 backups/、models/、rpc/、digests 目录、window-reports.jsonl）。运行记录在：

1. `context.db` 表 `dream_runs`（每次运行一行，含 tasks_json 的 backlog 明细）
2. `task_schedule_state`（调度状态）
3. `subagent_invocations`（模型调用明细：输入/输出 token）
4. 详细日志（约 13MB，仅覆盖 2026-09-13 14:30 UTC 起，更早日志已轮转丢失）

**任务性质（重要）**：`classify-memories` 是**打分任务**，不是分类任务。dist 中定义 "Scores memory importance, scope, and shareability"；写库语句仅 `SET importance=?, scope=?, shareable=?, classified_at=?`。它每轮全量复核现役记忆的 importance/scope/shareable 三列并批量盖章 `classified_at`（最近一轮 82 条现役记忆的 classified_at 全部落在同一 ~50ms 窗口内，即批量盖章）。**category 不归它管**。

**最近 10 次运行摘要**（dream_runs，均 ok=1 fail=0，backlog 清零）：

| 开始（本地时间） | 结束 | 耗时 | processed |
|---|---|---|---|
| 09-16 08:00:27 | 08:03:09 | 162s | 10 |
| 09-15 07:46:22 | 07:51:37 | 315s | 18 |
| 09-14 07:45:40 | 07:52:52 | 432s | 1 |
| 09-14 06:47:29 | 06:49:55 | 146s | 17 |
| 09-13 07:45:23 | 07:48:36 | 192s | 8 |
| 09-12 07:45:51 | 07:51:37 | 346s | 12 |
| 09-11 07:35:10 | 07:40:28 | 318s | 20 |
| 09-10 07:39:24 | 07:43:00 | 216s | 1 |
| 09-10 04:52:47 | 04:58:31 | 344s | 13 |
| 09-09 07:45:56 | 07:51:53 | 357s | 22 |

- 调度：每日 07:35（配置顶层 dreamer.tasks，`35 7 * * *`）；task_schedule_state 显示最后一次 completed、无 last_error、次日 07:35 到期。
- 模型调用：共 11 次（9 成功 + 2 失败）；09-13 起改用 `9router/qwen-balanced`，最近一次 in=19317 / out=10374 tokens / 162s；更早（07-29~08-07）用 `free` 档模型。
- 日志完成行（仅 4 条，覆盖 09-14~09-16）：
  - 09-14 06:49 `classify: stage=2 classified=69 changed=41`
  - 09-14 07:52 `classified=70 changed=58`
  - 09-15 07:51 `classified=74 changed=65`
  - 09-16 08:03 `classified=82 changed=73 chunks=1 remaining=0 complete=true`
- 注意 `changed` 计数每轮居高不下（41→58→65→73），指 importance/scope/shareable 打分大幅漂移（非错误，属模型打分不稳定，供参考）。


<!-- source: plugin/magic-context/ctx-memory-update-category-upstream.md#L19-L26 结论 -->
## 结论

[cortexkit/magic-context](https://github.com/cortexkit/magic-context) 的 `ctx_memory update` 当前不能可靠地把记忆迁移至新 `category`：TS 实现的更新 SQL 仅写入内容及相关派生字段，更新分支还在 duplicate 查重、mutation 队列记录和成功回显中继续使用旧分类。

建议采用 **issue-first**：先以精确复现和语义契约开 issue，再提交附带测试的 PR。维护者近期对高质量 issue 响应快，但有吸收外部 PR 方案、自行改写后关闭原 PR 的先例；因此 PR 应作为可审查实现参考，而非预期必然合并。

本议题与 [Magic Context 分类可配置化 #358](https://github.com/cortexkit/magic-context/issues/358) 正交：即使 taxonomy 日后可配置，update 支持合法的分类变更仍是基础能力。


<!-- source: backend/magic-context/upstream-contribution-process.md#L127-L158 3. 我方 issue / PR 记录与维护者偏好 -->
### 3. 我方 issue / PR 记录与维护者偏好

账号：**[G0-0000](https://github.com/G0-0000)**（显示名 G0.0000）。GitHub API `author:G0-0000` 在本仓共 5 issue + 2 PR。

| 编号 | 类型 | 标题 | 状态 | 时间（UTC） |
|---|---|---|---|---|
| [#421](https://github.com/cortexkit/magic-context/issues/421) | issue | Config parse error silently swallowed | **closed completed**（维护者修，0.41.4） | 开 09-04，关 09-06 |
| [#422](https://github.com/cortexkit/magic-context/issues/422) | issue | `/ctx-status` Cache TTL 显示 DB seed | **closed completed** | 同批，关 09-06 |
| [#428](https://github.com/cortexkit/magic-context/issues/428) | issue | dismissed notes 可搜且 positional 1.00；求 limit/threshold/decay/rerank | **closed completed**（修资格+校准；**拒绝**新配置旋钮） | 开 09-07，评 09-08；issue 页显示关于 09-13 |
| [#429](https://github.com/cortexkit/magic-context/issues/429) | issue | ctx_search 工具描述缺 hybrid 问法指导 | **closed completed**（维护者自行改 master） | 开 09-07，关 09-08 |
| [#430](https://github.com/cortexkit/magic-context/pull/430) | PR | docs(ctx_search): 工具描述（Refs #429） | **closed abandoned**（`merged_at: null`） | 开 09-07，关 09-08 与 #429 同时 |
| [#436](https://github.com/cortexkit/magic-context/issues/436) | issue | ctx_memory update 忽略 category | **closed completed** via #438 | 开 09-11，关 09-12 |
| [#438](https://github.com/cortexkit/magic-context/pull/438) | PR | fix(ctx_memory): honor category in update | **merged** 09-12T00:37Z by **ualtinok** | 开 09-11；约 4.5h 内合入 |

wiki 盘点页 [exp/magic-context-upstream-triage](exp/magic-context-upstream-triage) 只覆盖到 #421/#422 投递时（当时仍 OPEN）；其后 #428/#429/#430/#436/#438 以 GitHub 为准。

**维护者声音**：

- 真人合并者 / 作者：**ualtinok**（email ufukaltinok@gmail.com，git 名 ismeth）。#438 events 里 `actor: ualtinok` + `referenced`/`merged`。
- 对外长评几乎全是 **magic-alfonso[bot]**（CortexKit GitHub App），口吻第一人称 "We fixed…"——可当维护者口径。
- 另有 Greptile / cubic / codesmith 机器审。#438 我方按 Greptile P1 与 "three merge blockers" 补事务、delta 属性、golden，随后合入。

**偏好（从回复归纳）**：

1. **先 issue、可带 PR offer**。#436 正文 "PR offer: Happy to send a PR implementing the above if welcome." 同日 #438 被收。#429 我方 PR #430 **未被合**，维护者用自己的文案关 issue——小 copy 变更他们更愿自改。
2. **粒度：一个可证伪的行为契约**。#421/#436 因「源码函数名 + bundle 行号 + 版本 + 四条 live validation」被夸 *precise / source cites were exact*。
3. **默认路径修对，拒堆配置**。#428：`min_score` / time filter / scoring mode **declined**；rerank 推到 Rust/remote embeddings roadmap。新功能若只需「标记则注入」可默认开、少旋钮。
4. **测试与 golden 是合并门槛**。#430 Greptile 抓 golden 未同步；#438 要求 UNIQUE 回退、三渲染器（OpenCode/Pi/Rust）属性一致、重跑 `export-agent-surface.ts`。
5. **范围写清**。#438 声明 Rust MODULE 路径未改仍被合，但 bot 摘要保留 residual。
6. **他们常自己落地 bugfix**（#421/#422/#428/#429），外部 PR 在「有测试的行为修复」上更吃香（#438）。**纯文档 PR 容易被内部重写替代**。
7. 回复长、技术密、引用路径:行号；合入后感谢实测。

