<!-- source: concepts/models/qwen3.8-27b.md | heading: Qwen3.8-27B 官方基座模型卡 > 模型概要 -->

<!-- S02B020#L37-L37 -->
- **Context Length: 262,144（262K）原生，YaRN 可扩至 1,000,000（1M）tokens**

<!-- source: concepts/models/qwen3.8-27b-gptq-int4.md | heading: Qwen3.8-27B-GPTQ-Int4（ArkStudioTree）模型卡 > 硬件兼容性（核心卖点：能在 V100 老卡上跑） > 4×V100 16GB 显存账本 -->

<!-- S01B013#L51-L55 -->
| 上下文长度 | 可并行请求数 |
|---|---|
| 128K | 5 个 |
| 256K | 2-3 个 |
| 512K | 1 个 |

<!-- source: models/qwen3.8-27b-gptq-int4-ark.md | heading: Qwen3.8-27B GPTQ Int4 Ark（在役主力模型） -->

<!-- S03B001#L7-L7 -->
ArkStudioTree/Qwen3.8-27B-GPTQ-Int4，[1cat-vllm](software/1cat-vllm) 当前正式在役模型。运行参数：max-model-len 102400、util 0.95、MTP 投机解码 K=2、采样为 Qwen3.8 思考模式官方推荐值（temperature 1.0 / top_p 0.95 / top_k 20 / presence_penalty 0 / repetition_penalty 1.0）；think 默认关、逐请求 `chat_template_kwargs.enable_thinking=true` 开启。
