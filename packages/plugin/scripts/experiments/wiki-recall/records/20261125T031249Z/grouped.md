<!-- source: backend/fastcrw/vs-9router-compare.md | heading: fastCRW 复核与 9router 同题对比（只读核查） -->

<!-- S01B001#L20-L20 -->
- 日期：2026-09-10

<!-- source: backend/fastcrw/vs-9router-compare.md | heading: fastCRW 复核与 9router 同题对比（只读核查） > 第二部分·同题对比（与基线完全同题，curl -w time_total） > scrape 3 个 GitHub 项目网页（POST /v1/scrape，formats=["markdown"]） -->

<!-- S01B006#L40-L44 -->
| # | URL | HTTP | 耗时(s) | 正文字数 | 标题数 | 代码块 | MD链接数 | 截断？ |
|---|-----|------|---------|---------|--------|--------|----------|--------|
| 1 | github.com/us/crw | 200 | 1.568 | 8629 | 12 | 0 | 36 | 否（完整到页尾 contributors/license） |
| 2 | github.com/decolua/9router | 200 | 0.963 | 58685 | 74 | 42 | 118 | 否（完整到 License/页脚） |
| 3 | github.com/earendil-works/pi | 200 | 0.726 | 8054 | 9 | 0 | 26 | 否（完整到 License/页脚） |

<!-- S01B008#L47-L47 -->
- **无 5000 字硬截断**：9router/Jina 基线两题顶格 5000 截断，[fastCRW](backend/fastcrw) 正文完整（9router 页近 5.9 万字符全量返回）。

<!-- source: exp/infra-crw-webfetch-concurrency.md | heading: web_fetch 并发失败取证：crw 渲染层与 30s 超时 -->

<!-- S02B001#L26-L26 -->
- 日期：2026-09-25

<!-- source: exp/infra-crw-webfetch-concurrency.md | heading: web_fetch 并发失败取证：crw 渲染层与 30s 超时 > 1. web_fetch 的接入方式（定论） > 实现要点（websearch.ts，取证时点；已被 §8/§9 的改造覆盖） -->

<!-- S02B011#L43-L50 -->
| 行 | 内容 |
|---|---|
| 5 | `CRW_URL` 指向本机回环 crw 服务（服务端口 3002） |
| 7 | `FETCH_TIMEOUT_MS = 30000` |
| 100-163 | `pi.registerTool({ name: "web_fetch", ... })` |
| 115-120 | POST `/v1/scrape`，body `{ url, formats: ["markdown"] }`，`AbortSignal.timeout(FETCH_TIMEOUT_MS)` → **30s 硬超时** |
| 128-132 | 取 `data.data.markdown`，本地默认截断 5000 字符 |
| 151-161 | catch 后仅返回错误文本：**无重试、无排队、无并发控制、无序列化**（改造后：见 §8、§9） |
