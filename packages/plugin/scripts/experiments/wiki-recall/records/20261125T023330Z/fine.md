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

