<!-- source: backend/gbrain/v0-48-3-0-upstream-migration.md | heading: gbrain v0.48.3.0 上游变更与迁移调研 -->

<!-- S10B001#L22-L27 -->
> 调研人：[librarian](agent/librarian) ｜ 日期：2026-09-06
> 上游：`github.com/garrytan/gbrain`（默认分支 `master`，MIT）
> 调研时本机现状：gbrain v0.48.1.0 时代
> 取档方式：GitHub REST API（releases / pulls / contents / issues comments）+ raw.githubusercontent.com 直取源文件。外网经代理。
>
> **后续结案（2026-09-08，本机已升 v0.48.5.0 / #4954）**：本页 §5.1「补丁⑤ CJK（#4871）撞车须重估 / 须回贴」已过时——**#4871 已被 community fix wave #4954 / v0.48.5.0 吸收**（release 署名 @G0-0000），本机**旧补丁⑤ 整项退役、不再回贴**，亦**不**bump `MARKDOWN_CHUNKER_VERSION`、**不**重切存量 CJK。§5.2「#4874 须回贴」**结论不变**（#4954 Declined: new surface，PR 仍 open）。详见 ttt `手册/运维记录/2026-09-08.md` 同日升级条与 `手册/gbrain-升级SOP.md`。本页余文系 v0.48.3.0 时态快照，照实存旧。

<!-- source: backend/gbrain/v0-48-4-0-upstream-ranker-wave.md | heading: gbrain v0.48.4.0 上游调研（ranker wave） -->

<!-- S11B001#L22-L26 -->
> 调研人：librarian ｜ 日期：2026-09-07
> 上游：`github.com/garrytan/gbrain` tag `v0.48.4.0`（commit `2efaaf8f8a817b5b82e023383618fdcdb1cc5f7d`，PR #4946）
> 对照：本机现役 v0.48.3.0；本地 wiki 无独立 0.48.4.0 页
>
> **后续结案（2026-09-08，本机已升 v0.48.5.0 / #4954）**：本页 §5、§8 之「#4871 仍 open、补丁⑤ 须保留」已过时——**#4871 CJK overlap 已被 community fix wave #4954 / v0.48.5.0 吸收并署名 @G0-0000**（release 明示存量 CJK 页保持现 chunks 直至 chunker version bump），本机**旧补丁⑤（`recursive.ts` cjk-chunk-overlap）已整项退役、不再回贴**；#4874 llama-server 嵌入批次**未被吸收**（#4954 Declined: new surface），继续回贴。详见 ttt `手册/运维记录/2026-09-08.md` 同日升级条与 `手册/gbrain-升级SOP.md`。本页余文系 v0.48.4.0 时态快照，照实存旧。

<!-- source: backend/gbrain/embed-max-batch-tokens-cjk.md | heading: gbrain PR #4874 —— llama-server CJK 批量 token 上限（已关闭） -->

<!-- S02B004#L23-L23 -->
- 结论一句话：**PR 被维护者 time-attack 关闭（未合并），但承认问题真实，点名邀请另开 docs-only PR 改 `docs/integrations/embedding-providers.md`。**

<!-- source: backend/gbrain/gateway-embed-local-patches.md | heading: gbrain gateway.ts 三处本地补丁只读核查 > 补丁 ①：GBRAIN_EMBED_MAX_CHARS（gateway.ts L105） -->

<!-- S03B006#L33-L33 -->
**动机与运维记录**：修复 qwen3-embedding-4b 超时。本地 llama-server（嵌入端点，端口与主机已脱敏）嵌入长文本（默认上限 8000 字符）会超时；补丁把硬编码 8000 改为 env 可调。实证：2026-08-01 全量补嵌 wiki（17106 chunks）以 `GBRAIN_EMBED_MAX_CHARS=2000` 降上限解决超时。历次升级（v0.42.71.0 → v0.48.5.0）均验证**上游未吸收**，stash pop / git apply 回贴无冲突（仅 v0.46.3 SPLIT-DEFAULT 注释一次手动合并）。

<!-- source: backend/gbrain/v0-48-3-0-upstream-migration.md | heading: gbrain v0.48.3.0 上游变更与迁移调研 > 5. 与本机补丁的相犯分析（重点） > 5.2 补丁② llama-server 配方（PR #4874）—— **上游仍未吸收，须回贴** -->

<!-- S10B059#L172-L172 -->
**无 `max_batch_tokens`、无 `chars_per_token`** —— 与 PR 描述完全吻合（`max_batch_tokens` 缺失 ⇒ 网关走快路径，整批不预切分）。故升级后**必须回贴**。
