<!-- source: backend/gbrain/gateway-embed-local-patches.md#L24-L34 补丁 ①：GBRAIN_EMBED_MAX_CHARS（gateway.ts L105） -->
## 补丁 ①：GBRAIN_EMBED_MAX_CHARS（gateway.ts L105）

```diff
-const MAX_CHARS = 8000;
+const MAX_CHARS = parseInt(process.env.GBRAIN_EMBED_MAX_CHARS ?? '8000', 10) || 8000;
```

**调用路径**：`MAX_CHARS` 唯二使用点——L105 定义，L1926 `embed()` 内 `truncateUtf8(t ?? '', MAX_CHARS)`。`embed()`（L1915）是全库统一嵌入入口，`embedOne`、`embedQuery`、`embedSubBatch` 全走它，**ingest 文档侧与查询侧一概生效**：超长文本在进 provider 前按 UTF-8 截断到该字符数。

**动机与运维记录**：修复 qwen3-embedding-4b 超时。本地 llama-server（嵌入端点，端口与主机已脱敏）嵌入长文本（默认上限 8000 字符）会超时；补丁把硬编码 8000 改为 env 可调。实证：2026-08-01 全量补嵌 wiki（17106 chunks）以 `GBRAIN_EMBED_MAX_CHARS=2000` 降上限解决超时。历次升级（v0.42.71.0 → v0.48.5.0）均验证**上游未吸收**，stash pop / git apply 回贴无冲突（仅 v0.46.3 SPLIT-DEFAULT 注释一次手动合并）。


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


<!-- source: backend/gbrain/gateway-patch-pr-feasibility.md#L42-L55 1. 补丁 A：`GBRAIN_EMBED_MAX_CHARS`（embed 输入字符上限） -->
### 1. 补丁 A：`GBRAIN_EMBED_MAX_CHARS`（embed 输入字符上限）

5. **无同名 issue/PR。** GitHub 搜 `GBRAIN_EMBED_MAX_CHARS` / `EMBED_MAX_CHARS` 无直接命中（#583 是假阳性，讲的是整包 `GBRAIN_EMBED_*`）。本地 wiki 记该常量本机为 8000，且 v0.48.x 仍「未合入、须回贴」。参见 [v0.48.3 补丁冲突核查](backend/gbrain/v0483-patch-conflict-check)、[v0.48.4.0 上游 ranker wave](backend/gbrain/v0-48-4-0-upstream-ranker-wave)。

6. **上游已有硬编码 `MAX_CHARS` 截断，不是「没有上限」。** [#4529](https://github.com/garrytan/gbrain/pull/4529)（Closed，内容合入 v0.46.29.0 / #4567）把 gateway 里 `texts.map(t => (t ?? '').slice(0, MAX_CHARS))` 改成 `truncateUtf8(..., MAX_CHARS)`，防 UTF-16 截半。这证明：**上限常量存在且是正式契约**；他们修的是截断正确性，不是把上限做成可配。本机补丁是「把常量改成 env、默认 8000」。

7. **通用性：中等偏低。** 云端 OpenAI/Voyage 上下文远大于 8k 字符；8k 默认是 **本地小上下文嵌入模型**（llama.cpp / 量化 Qwen）的防护。全局默认改 8000 会静默截长 chunk，对托管模型是行为变化。与 #3622 同类的可接受形状是：**默认 = 现有常量（unset 零行为变化）+ env 覆盖**，或更好：**llama-server/ollama recipe 的 `max_input_chars`**，让托管 recipe 不背这个 cap。

8. **接受可能：中等（仅当默认不变）。** 证据链对齐 #3622：操作员硬件/模型上下文相关、invalid 忽略、recipe cap 优先。风险：gateway 体积；须 discrimination test（unset 保持旧上限；set 后截断；UTF-8 安全沿用 `truncateUtf8`）；KEY_FILES 文档。**不建议**把「默认 8000」当成全球默认。

9. **更上游化表达：** recipe 字段（如 `max_input_chars`）> `GBRAIN_EMBED_MAX_CHARS` env（默认 = 现行常量）> 改硬编码默认。可与仍 open 的 #4874 同一叙事：「llama-server 是用户自托管，须保守默认」。

---

