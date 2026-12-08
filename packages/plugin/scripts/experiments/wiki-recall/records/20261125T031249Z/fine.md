<!-- source: backend/fastcrw/vs-9router-compare.md#L36-L63 第二部分·同题对比（与基线完全同题，curl -w time_total） -->
## 第二部分·同题对比（与基线完全同题，curl -w time_total）

### scrape 3 个 GitHub 项目网页（POST /v1/scrape，formats=["markdown"]）

| # | URL | HTTP | 耗时(s) | 正文字数 | 标题数 | 代码块 | MD链接数 | 截断？ |
|---|-----|------|---------|---------|--------|--------|----------|--------|
| 1 | github.com/us/crw | 200 | 1.568 | 8629 | 12 | 0 | 36 | 否（完整到页尾 contributors/license） |
| 2 | github.com/decolua/9router | 200 | 0.963 | 58685 | 74 | 42 | 118 | 否（完整到 License/页脚） |
| 3 | github.com/earendil-works/pi | 200 | 0.726 | 8054 | 9 | 0 | 26 | 否（完整到 License/页脚） |

- 三题全部 `success: true`、HTTP 200。
- **无 5000 字硬截断**：9router/Jina 基线两题顶格 5000 截断，[fastCRW](backend/fastcrw) 正文完整（9router 页近 5.9 万字符全量返回）。
- 结构保留：标题层级、MD 链接、图片链接均在；9router 仓库页 42 个代码围栏完整（基线同题 10 个，属截断所致）。us/crw 与 pi 页代码块计 0 是页面本身如此（README 以表格/链接为主），非丢失。
- 平均耗时 1.086s，略慢于 9router（0.683s），但无截断、信息量大一个量级。

### search 4 题（POST /v1/search，limit 5）

| # | 查询 | HTTP | 耗时(s) | 返回条数 | snippet 有实内容？ | 前 2 条（标题 / 站点） |
|---|------|------|---------|---------|--------------------|------------------------|
| 1 | 9router vs litellm LLM gateway 对比 | 200 | 1.053 | 5 | ✅ 0 空 | ① 9Router - Free AI Router… / 9router.com ② GitHub - decolua/9router |
| 2 | pi coding agent subagents 配置 | 200 | 0.302 | 5 | ✅ 0 空 | ① Pi 中文文档 / pi-doc.com ② 圆周率（数学词汇）_百度百科 |
| 3 | gbrain pgvector 知识库 | 200 | 0.300 | 5 | ✅ 0 空 | ① GitHub - garrytan/gbrain ② GBrain 项目详解 / cnblogs.com |
| 4 | firecrawl self-hosted docker | 200 | 0.300 | 5 | ✅ 0 空 | ① Firecrawl / firecrawl.dev ② Firecrawl 平台 / firecrawl.org.cn |

- **snippet/description 全部有实内容**（20/20，基线 Exa 为 20/20 空串）——9router 最大短板被 fastCRW 补齐。
- 速度：fastCRW 平均 0.489s（后三题均 ~0.30s），明显快于 9router（平均 1.393s）。
- 相关度短板（Bing 引擎所限）：题 2「pi coding agent subagents」后 4 条全是数学 π 噪声（百度百科/数学站），基线 Exa 同题前 2 条直接命中官方包页。题 1/3/4 前 2 条均切题但与基线不同源（Bing 中文权重高，知乎/中文站占比大）。


<!-- source: exp/infra-crw-webfetch-concurrency.md#L41-L53 实现要点（websearch.ts，取证时点；已被 §8/§9 的改造覆盖） -->
### 实现要点（websearch.ts，取证时点；已被 §8/§9 的改造覆盖）

| 行 | 内容 |
|---|---|
| 5 | `CRW_URL` 指向本机回环 crw 服务（服务端口 3002） |
| 7 | `FETCH_TIMEOUT_MS = 30000` |
| 100-163 | `pi.registerTool({ name: "web_fetch", ... })` |
| 115-120 | POST `/v1/scrape`，body `{ url, formats: ["markdown"] }`，`AbortSignal.timeout(FETCH_TIMEOUT_MS)` → **30s 硬超时** |
| 128-132 | 取 `data.data.markdown`，本地默认截断 5000 字符 |
| 151-161 | catch 后仅返回错误文本：**无重试、无排队、无并发控制、无序列化**（改造后：见 §8、§9） |

- **web_search**（同文件 52-97 行）走 [9router](infra/9router/overview) 的 `/v1/search`（`model: "search-combo"`）。librarian 定义档里「web_fetch 抓具体页面（经 9router）」的注释**已过时**：web_fetch 实走 crw（后备才走 9router Exa），走 9router 的是 web_search。

