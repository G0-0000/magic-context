<!-- source: backend/gbrain/v0-48-3-0-upstream-migration.md#L31-L42 0. 摘要（TL;DR） -->
## 0. 摘要（TL;DR）

| 项 | 结论 |
|---|---|
| 发布时间 | v0.48.3.0 于 **2026-09-06T19:01:58Z** 发布（tag `v0.48.3.0`，target commit `ede85e2e`） |
| 版本性质 | **无 DB schema 迁移、无需新服务**；纯行为/权限/验证面收紧 |
| 最大影响 | ① 语义结果缓存**临时双向禁用**（`cache stats` 报 `enabled: false`，改配置无法恢复）；② 既有 chunks **被挡在 chunk 检索之外**，须用修正后的 indexer 重建才恢复；③ 代码检视类 MCP 工具（code_def / code_refs / code_callers / code_callees / code_blast / code_flow）**仅可信本地调用者可用** |
| 分块重建是否强制 | **不强制**（官方措辞 "optional chunk-rebuild steps"），但不重建 ⇒ chunk 型远程检索不可用；直接读页不受影响 |
| 必跑命令 | `gbrain doctor`、`gbrain search modes`、`gbrain cache stats` |
| PR #4871 / #4874 | **均 open、未合入**（`mergedAt: null`），且均被自动三审（time-attack, COLLABORATOR）判为 **HIGH-risk**、排队等 maintainer 人工复核，**未做自动化测试、未合并** |
| 与本机补丁相犯 | 补丁⑤（CJK chunk overlap）**与上游 v4 chunker 撞车风险高**（上游 v0.48.3.0 的 `MARKDOWN_CHUNKER_VERSION` 已 = `SAFE_FENCE_CHUNKER_VERSION` = 4）；补丁②（llama-server `max_batch_tokens`）**上游仍无，须回贴**；补丁①（query-instruction 前缀）/③（mrl-truncate）**未见上游变动，但需 scout 逐文件 diff 确认** |


<!-- source: backend/gbrain/v0-48-3-0-upstream-migration.md#L150-L163 5.1 补丁⑤ CJK chunk overlap（PR #4871）—— **撞车，须重估** -->
### 5.1 补丁⑤ CJK chunk overlap（PR #4871）—— **撞车，须重估**

上游 v0.48.3.0 实读源码：

* `src/core/search/safe-chunks.ts`：`export const SAFE_FENCE_CHUNKER_VERSION = 4;`（注释："First markdown index built from the strict full-body fence sanitizer"）
* `src/core/chunkers/recursive.ts`：`export const MARKDOWN_CHUNKER_VERSION = SAFE_FENCE_CHUNKER_VERSION;` —— 即**上游 v0.48.3.0 的 markdown chunker 版本已是 4**，且 v4 语义是"严格全正文 Facts/Takes fence 净化"，与本机 PR 的 v4 语义（CJK overlap 修正）**不是同一件事**。

后果与建议：

1. 若原样回贴 #4871 的 `3 → 4` bump，本地版本号会与上游 v4 同值但语义不同 —— `safeChunksFilter()` 用 `chunker_version >= SAFE_FENCE_CHUNKER_VERSION` 判定"是否可信 chunk"，**同值会被判为已净化**，绕过上游新引入的 fence 保护，属正确性风险。
2. 上游 v0.48.3.0 迁移文档明文："**Do not manually change chunker version fields to suppress pending work**" —— 官方禁止手改版本字段。
3. 建议：回贴时**去掉版本号 bump**（保留算法修正即可），或把本机修正重定到 v5，并把 bump 语义与上游 fence 净化明确区分。**动手前须 [scout](agent/scout) 先核对本机 v0.48.1.0 的 `MARKDOWN_CHUNKER_VERSION` / 是否存在 `safe-chunks.ts`**。
4. 无论取哪种，`reindex --markdown` 都会被触发一次全量重建（与迁移文档第 5 条同源），成本须先估。


<!-- source: backend/gbrain/v0-48-3-0-upstream-migration.md#L164-L175 5.2 补丁② llama-server 配方（PR #4874）—— **上游仍未吸收，须回贴** -->
### 5.2 补丁② llama-server 配方（PR #4874）—— **上游仍未吸收，须回贴**

上游 v0.48.3.0 `src/core/ai/recipes/llama-server.ts` 实测仍只声明：

```ts
max_batch_items: 32,   // v0.32 (#779)：llama-server 按 --batch-size 硬限请求条数
```

**无 `max_batch_tokens`、无 `chars_per_token`** —— 与 PR 描述完全吻合（`max_batch_tokens` 缺失 ⇒ 网关走快路径，整批不预切分）。故升级后**必须回贴**。

注意：本机 T10 嵌入走本地嵌入网关（端口已脱敏）、gateway 前缀 `t10e`；若该节点即 llama-server 系，回贴后 CJK 批次会切得更小（safety_factor 0.8 ⇒ 有效 ~3276 tokens/子批），吞吐略降、正确性升。


<!-- source: backend/gbrain/v0-48-3-0-upstream-migration.md#L100-L124 2. 迁移文档全文（skills/migrations/v0.48.3.0.md） -->
## 2. 迁移文档全文（skills/migrations/v0.48.3.0.md）

> 来源：`https://raw.githubusercontent.com/garrytan/gbrain/v0.48.3.0/skills/migrations/v0.48.3.0.md`

**v0.48.3.0: verify access rules and temporary search behavior** — 应用一致的访问规则并改进远程调用与验证行为，无 DB schema 迁移、无新服务。

1. 校验安装版本与 brain 健康：`gbrain --version`、`gbrain doctor`、`gbrain search modes`、`gbrain cache stats`。
2. 向操作者解释语义结果缓存的临时变更：即便配置了缓存，搜索也走 fresh retrieval；`cache stats` 报 `enabled: false`；已存行与维护命令仍在。重复搜索更慢、更耗 provider token。**不要改 provider 凭据，也不要承诺某个 cache 配置能恢复缓存。**
3. 已存储的矛盾报告临时只对"可信、无 source 过滤的本地调用者"可用；远程/source 受限请求收到 availability note。**不要为绕过该响应而放宽调用者的 source 权限。**
4. 远程 salience 分数若有变化，用"调用者被许可的 active takes"解释：受限分数省略存储的情绪权重、改用 page 更新时间做近期性。既有无 holder 限制的可信本地调用者公式不变。
5. 既有 chunks 在用修正后的 indexer 重建前，被排除在 chunk 型远程检索之外（公共页同样适用）；直接读页仍按连接访问规则可用。预览与重建：

   ```bash
   gbrain reindex --markdown --dry-run --no-embed   # 预览
   gbrain reindex --markdown --no-embed             # 不调嵌入 provider 的重建
   ```

   重建会替换已处理页的 chunks 并清除其旧向量；keyword 检索重建后即可用，semantic 检索需要新嵌入。授权嵌入时走 `gbrain reindex --markdown`，或事后 `gbrain embed --stale` 补向量。**跑嵌入路径前先讲清 provider 用量；不要手工改 chunker 版本字段来消掉 pending work。**

   代码页走既有 `gbrain reindex-code --force --no-embed`（加 `--dry-run` 预览）。图片页须重新导入原始文件，以便 OCR 与视觉索引一并重建；导入前说明 OCR/嵌入 provider 用量。含受保护 OCR 段的图片仍不进远程 chunk 检索，须先更新源图再导入；直接访问页面仍按常态策略。

6. 代码检视操作（`code_def`、`code_refs`、`code_callers`、`code_callees`、`code_blast`、`code_flow`）临时只对可信本地调用者可用；远程调用收到显式 availability error。**重建 chunks 不会解除这项独立限制。** 远程搜索省略可选的 code-graph 扩展，普通授权文本检索在索引重建后照常可用。有本地访问条件时用可信本地 CLI，**不要为此放宽远程 token 权限**。

无新增定时任务或宿主配置要求。`gbrain doctor` 若报出独立的配置问题，按其**原文修复指引**执行。


<!-- source: backend/gbrain/embed-max-batch-tokens-cjk.md#L25-L37 一、PR 概况 -->
## 一、PR 概况

| 项 | 值 |
|---|---|
| 标题 | fix(llama-server): max_batch_tokens CJK-conservative chars_per_token embeddings |
| 作者 | G0-0000（Contributor） |
| 状态 | **closed（未合并）** |
| 提交 | 1 个（6cb9545，分支 fix/llama-server-recipe-batch-tokens） |
| 行内 review | 无 |
| Label | `triage:needs-human`（2026-09-05，自动化 triage 打上） |

PR 主张：llama-server recipe 只声明 `max_batch_items: 32` 而漏 `max_batch_tokens`，gateway 走 fast path 整批不切；主张补 `max_batch_tokens: 4096` + `chars_per_token: 1`（默认 4 系 tiktoken 英文标定，对 CJK 低估约 4 倍；voyage/perplexity/zeroentropyai 同密度，dashscope 用 2）。鉴别测试：回退 merge-base 8c70f6255 后 8 过 1 败，恢复后全过。


<!-- source: backend/gbrain/embed-max-batch-tokens-cjk.md#L47-L54 三、维护者驳回的三条理由 -->
## 三、维护者驳回的三条理由

先致谢并承认：「the density gap … is real and worth documenting.」随后逐条驳回：

1. **前提不成立**：llama-server 已按 `max_batch_items: 32` 每请求预切 32 条（recipe 字段 + `gateway.ts` 的 `capBatchItems`，均来自 #1281），今天不存在「整批不切」的路径。
2. **会静默废掉运维旋钮**：recipe 声明的 `max_batch_tokens` 永远压过 `GBRAIN_EMBED_MAX_BATCH_TOKENS` 环境变量（`gateway.ts` embed 路径为 `embedding?.max_batch_tokens ?? envCap`），等于禁用 v0.46.35.0（#4650，采纳 #3622）落地的运维旋钮；且 `chars_per_token: 1` 会让英文默认吞吐掉约 16 倍（~400 token 块被算成 ~1600「tokens」，撞 4096×0.8≈3276 预算）。
3. **没切中真正限制**：CJK 密集输入在 llama-server 上真正撞的是 llama.cpp 每输入 `-ub`（n_ubatch）上限；`splitByTokenBudget` 从不拆分单条文本，per-request 预算结构上约束不了超长单输入。


<!-- source: backend/gbrain/gateway-embed-local-patches.md#L24-L34 补丁 ①：GBRAIN_EMBED_MAX_CHARS（gateway.ts L105） -->
## 补丁 ①：GBRAIN_EMBED_MAX_CHARS（gateway.ts L105）

```diff
-const MAX_CHARS = 8000;
+const MAX_CHARS = parseInt(process.env.GBRAIN_EMBED_MAX_CHARS ?? '8000', 10) || 8000;
```

**调用路径**：`MAX_CHARS` 唯二使用点——L105 定义，L1926 `embed()` 内 `truncateUtf8(t ?? '', MAX_CHARS)`。`embed()`（L1915）是全库统一嵌入入口，`embedOne`、`embedQuery`、`embedSubBatch` 全走它，**ingest 文档侧与查询侧一概生效**：超长文本在进 provider 前按 UTF-8 截断到该字符数。

**动机与运维记录**：修复 qwen3-embedding-4b 超时。本地 llama-server（嵌入端点，端口与主机已脱敏）嵌入长文本（默认上限 8000 字符）会超时；补丁把硬编码 8000 改为 env 可调。实证：2026-08-01 全量补嵌 wiki（17106 chunks）以 `GBRAIN_EMBED_MAX_CHARS=2000` 降上限解决超时。历次升级（v0.42.71.0 → v0.48.5.0）均验证**上游未吸收**，stash pop / git apply 回贴无冲突（仅 v0.46.3 SPLIT-DEFAULT 注释一次手动合并）。


<!-- source: backend/gbrain/gateway-embed-local-patches.md#L107-L110 附：git 提交侧核查 -->
## 附：git 提交侧核查

`git log --oneline -5 -- src/core/ai/gateway.ts` 仅见上游版本列车提交（v0.48.5.0 / v0.48.4.0 / v0.48.2.0 / v0.47.6.0 / v0.46.35.0），**无本地提交**；三处补丁 + llama-server.ts 一处共 4 处，全部以未提交工作区改动形态存在，升级时靠 stash / git apply 回贴（SOP：`手册/gbrain-升级SOP.md`，本地补丁清单 4 处，截至 v0.48.5.0 上游均未吸收）。

