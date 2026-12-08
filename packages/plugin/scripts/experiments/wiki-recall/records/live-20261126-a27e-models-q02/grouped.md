<!-- source: concepts/models/qwen3.8-27b.md | heading: Qwen3.8-27B 官方基座模型卡 > 部署（Quickstart） > API 用法要点 -->

<!-- S02B032#L101-L101 -->
- 默认思考模式（输出前置 `\n...\n\n` 思考块）；`reasoning_effort` 支持 `xhigh`（默认）/`medium`/`low`

<!-- S02B033#L102-L102 -->
- `preserve_thinking` 默认开启（保留全部历史思考块，利于 Agent 决策一致性与 KV cache 复用）；传 `chat_template_kwargs={"enable_thinking": False}` 关思考；Qwen Cloud API 侧用 `"enable_thinking": false` / `"preserve_thinking": false` 平级参数

<!-- source: models/qwen3.8-27b-gptq-int4-ark.md | heading: Qwen3.8-27B GPTQ Int4 Ark（在役主力模型） -->

<!-- S03B001#L7-L7 -->
ArkStudioTree/Qwen3.8-27B-GPTQ-Int4，[1cat-vllm](software/1cat-vllm) 当前正式在役模型。运行参数：max-model-len 102400、util 0.95、MTP 投机解码 K=2、采样为 Qwen3.8 思考模式官方推荐值（temperature 1.0 / top_p 0.95 / top_k 20 / presence_penalty 0 / repetition_penalty 1.0）；think 默认关、逐请求 `chat_template_kwargs.enable_thinking=true` 开启。
