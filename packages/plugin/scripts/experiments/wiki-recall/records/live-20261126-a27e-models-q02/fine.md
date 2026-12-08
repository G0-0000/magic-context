<!-- source: concepts/models/qwen3.8-27b.md#L99-L107 API 用法要点 -->
### API 用法要点

- 默认思考模式（输出前置 `\n...\n\n` 思考块）；`reasoning_effort` 支持 `xhigh`（默认）/`medium`/`low`
- `preserve_thinking` 默认开启（保留全部历史思考块，利于 Agent 决策一致性与 KV cache 复用）；传 `chat_template_kwargs={"enable_thinking": False}` 关思考；Qwen Cloud API 侧用 `"enable_thinking": false` / `"preserve_thinking": false` 平级参数
- 推荐采样：Thinking `temperature=1.0, top_p=0.95, top_k=20, presence_penalty=0.0`；Instruct 模式 `temperature=0.7, top_p=0.80, presence_penalty=1.5`；默认 `repetition_penalty=1.0`
- 输出预算建议：Reasoning 262,144 tokens / Final 131,072（1M 内）
- 超长文本：超过 262K 用 YaRN（`rope_parameters`: `mrope_interleaved=true, mrope_section=[11,11,10], rope_type=yarn, rope_theta=10000000, partial_rotary_factor=0.25, factor=4.0, original_max_position_embeddings=262144`），静态 YaRN 短文本有性能代价，按需启用；vLLM 侧 `VLLM_ALLOW_LONG_MAX_MODEL_LEN=1 ... --max-model-len 1000000`
- 长视频：`video_preprocessor_config.json` 建议 `longest_edge=469762048`（224k 视频 token）


<!-- source: models/qwen3.8-27b-gptq-int4-ark.md#L9-L13 Timeline -->
## Timeline
- 2026-08-18 — 前身 AWQ 版上线（[AWQ 上 1cat 决策](decision/qwen3.8-27b-awq-1cat-v100)）：102400 上下文、MTP K=2、util 0.95 调定
- 2026-08-19 — 切换至 Ark GPTQ Int4 版（[GPTQ over AWQ 决策](decision/gptq-int4-sym-over-awq)、[Int4 候选评估](decision/qwen3.8-27b-int4-candidates-sm70)），试炼期满转正
- 2026-08-19 — think 支持实测通过；采样参数改官方推荐值

