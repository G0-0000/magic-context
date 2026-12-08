<!-- source: exp/infra-crw-webfetch-concurrency.md#L145-L159 7.1 并发压测：假设 ② 被否证，假设 ① 被坐实 -->
### 7.1 并发压测：假设 ② 被否证，假设 ① 被坐实

对 crw `/v1/scrape` 做 18 请求阶梯（SPA 单发 / 静态基线 / 4 并发 / 8 并发 / 同域 4 并发）：

| 判定 | 结果 |
|---|---|
| ②「30s 超时 vs crw 92.5s deadline 剪刀差」 | **未获支持**：4/8 并发**零超时**（curl exit 28 = 0），全部请求 ≤4.9s，crw 未逼近 deadline；8 并发墙钟 4.83s ≈ 单请求最慢值，**几乎无排队增量** |
| ①「JS 渲染层结构性不可用，单发亦失败」 | **获支持**：npmjs 单点完整复现失败链 `HTTP 403 → 升级 JS → lightpanda CouldntConnect + chrome CDP discovery failed → 回落 HTTP shell → 500` |
| ③「per-host eTLD+1 限流在并发下显现」 | **未显现**：同域 4 并发 4/4 成功、0×429 |
| ④「chrome 池 4 槽是并发瓶颈」 | 不适用——chrome 层根本未部署 |

另更正一处字段口径：`statusCode` / `renderedWith` / `elapsedMs` **不在响应顶层**，而在 `data.metadata.*`；失败响应形如 `{"success":false,"error":"...","errorCode":"renderer_error"}`。

**故「多并发易失败」的正确定性 = JS 渲染层结构性残废（并发只是放大了踩中概率），不是超时、不是排队、不是限流。**


<!-- source: infra/crw/chrome-renderer-deploy.md#L156-L179 7.2 代理接法：用 `--proxy-server` flag，不走 `crawler.proxy` -->
### 7.2 代理接法：用 `--proxy-server` flag，不走 `crawler.proxy`

官方文档只给了 `crawler.proxy` 一条路，但那条路会令 **LightPanda fail-closed 被跳过**。本机实测采用的第三条路（官方未背书、实测可行）：

- **crw 侧不改**（沿用容器级 `HTTP_PROXY/HTTPS_PROXY` env），LP 层保留；
- **chrome 侧以启动参数注入代理**：在本机 compose override 中新增 `chrome:` 块，只设 `command`：

```yaml
chrome:
  command:
    - "--remote-allow-origins=*"
    - "--ignore-certificate-errors"
    - "--disable-http2"
    - "--disable-blink-features=AutomationControlled"
    - "--proxy-server=http://<出网代理主机>:<端口>"
```

两个关键点：

1. **为何用 flag 而不用 env**：chrome（Chromium）**不读** `HTTP_PROXY` 环境变量，只认 `--proxy-server`；librarian 调研时猜测的「容器级 env 代理」方案① 在本镜像上不成立。
2. **override 的 `command` 是整体替换**，不是追加——故官方原 4 个 flag 必须**全列**，否则静默丢失（如丢 `--remote-allow-origins=*` 会让 crw 以服务名连 CDP 失败）。

备份惯例：改动前 `cp docker-compose.override.yml docker-compose.override.yml.bak.20260925-chrome`，用 `diff` 自证只新增了 chrome 块、其余服务定义零改。


<!-- source: infra/crw/chrome-renderer-deploy.md#L196-L202 7.5 遗留坑（本机实测，务必知悉） -->
### 7.5 遗留坑（本机实测，务必知悉）

1. **冷启动首发 12s nav budget 耗尽**：chrome 首个请求在 `Loading placeholder detected` 后耗尽 `budget_ms=12000`，仅得 39 bytes 部分快照（status_code=502）→ crw 返 **504** 并短暂 `breaker open`；同一 URL 后续经 chrome 成功（热态恢复）。**上游调用方若无重试（本机 `websearch.ts` 扩展即无），首发失败会直接上报**，症状酷似「并发失败」。
2. **headless-shell 无 stealth**：CF Turnstile 强保护站仍 403。chrome 能把 npm 真实落地页渲染出来，但上游返 403、crw antibot 判 `generic_block` → `success=false`。要打 bot 检测须上 `chrome-stealth`（SSPL-3.0，对外服务需法律审查）。
3. **WebRTC/STUN 噪声**：chrome 日志 `Failed to resolve address for stun.l.google.com / stun.cloudflare.com` DNS 失败若干条（容器 UDP/DNS 直连不可达），**不影响 HTTP(S) 渲染**；在意可加 `--disable-webrtc` 类 flag（属配置改动）。
4. **靶站自身失效**不等于渲染失败：如某 Vercel 部署返 402 `DEPLOYMENT_DISABLED`，判失败时先核靶站本身。

