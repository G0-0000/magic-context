<!-- source: exp/infra-crw-webfetch-concurrency.md | heading: web_fetch 并发失败取证：crw 渲染层与 30s 超时 -->

<!-- S02B001#L26-L26 -->
- 日期：2026-09-25

<!-- S02B004#L29-L29 -->
- **后续已根治（当晚，见 §7）**：chrome 容器经 `--profile heavy` 启用后 `CDP discovery failed` 归零、JS 页热态渲染成功；同时并发压测实测**否证**了「30s 剪刀差」假设——真因只有一个：JS 渲染层结构性残废。

<!-- source: exp/infra-crw-webfetch-concurrency.md | heading: web_fetch 并发失败取证：crw 渲染层与 30s 超时 > 7. 后续实测与根治（2026-09-25 当晚，补记） > 7.1 并发压测：假设 ② 被否证，假设 ① 被坐实 -->

<!-- S02B038#L149-L154 -->
| 判定 | 结果 |
|---|---|
| ②「30s 超时 vs crw 92.5s deadline 剪刀差」 | **未获支持**：4/8 并发**零超时**（curl exit 28 = 0），全部请求 ≤4.9s，crw 未逼近 deadline；8 并发墙钟 4.83s ≈ 单请求最慢值，**几乎无排队增量** |
| ①「JS 渲染层结构性不可用，单发亦失败」 | **获支持**：npmjs 单点完整复现失败链 `HTTP 403 → 升级 JS → lightpanda CouldntConnect + chrome CDP discovery failed → 回落 HTTP shell → 500` |
| ③「per-host eTLD+1 限流在并发下显现」 | **未显现**：同域 4 并发 4/4 成功、0×429 |
| ④「chrome 池 4 槽是并发瓶颈」 | 不适用——chrome 层根本未部署 |

<!-- S02B040#L158-L158 -->
**故「多并发易失败」的正确定性 = JS 渲染层结构性残废（并发只是放大了踩中概率），不是超时、不是排队、不是限流。**

<!-- source: infra/crw/chrome-renderer-deploy.md | heading: crw（us/crw，Firecrawl 兼容，Rust）启用 chrome 渲染器官方正法与本机落地 > 七、本机落地实录（2026-09-25） > 7.2 代理接法：用 `--proxy-server` flag，不走 `crawler.proxy` -->

<!-- S03B046#L158-L158 -->
官方文档只给了 `crawler.proxy` 一条路，但那条路会令 **LightPanda fail-closed 被跳过**。本机实测采用的第三条路（官方未背书、实测可行）：

<!-- S03B047#L160-L160 -->
- **crw 侧不改**（沿用容器级 `HTTP_PROXY/HTTPS_PROXY` env），LP 层保留；

<!-- S03B048#L161-L161 -->
- **chrome 侧以启动参数注入代理**：在本机 compose override 中新增 `chrome:` 块，只设 `command`：

<!-- S03B049#L163-L171 -->
```yaml
chrome:
  command:
    - "--remote-allow-origins=*"
    - "--ignore-certificate-errors"
    - "--disable-http2"
    - "--disable-blink-features=AutomationControlled"
    - "--proxy-server=http://<出网代理主机>:<端口>"
```

<!-- S03B051#L175-L175 -->
1. **为何用 flag 而不用 env**：chrome（Chromium）**不读** `HTTP_PROXY` 环境变量，只认 `--proxy-server`；librarian 调研时猜测的「容器级 env 代理」方案① 在本镜像上不成立。

<!-- S03B052#L176-L176 -->
2. **override 的 `command` 是整体替换**，不是追加——故官方原 4 个 flag 必须**全列**，否则静默丢失（如丢 `--remote-allow-origins=*` 会让 crw 以服务名连 CDP 失败）。
