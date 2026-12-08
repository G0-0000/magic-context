<!-- source: concepts/models/qwen3.8-27b.md#L18-L41 模型概要 -->
## 模型概要

- Type: Causal Language Model with Vision Encoder
- Training Stage: Pre-training & Post-training
- 参数量：**27B（Dense，全参数参与计算，非 MoE）**
- Hidden Dimension: 5120
- Token Embedding: 248,320 (Padded)
- 层数：64
- Hidden Layout: 16 × (3 × (Gated DeltaNet → FFN) → 1 × (Gated Attention → FFN))
- Gated DeltaNet（**48 层**，线性注意力 O(n) 状态，不存 KV cache）：
  - Linear Attention Heads: 48 (V) / 16 (QK)
  - Head Dimension: 128
- Gated Attention（**16 层**，门控全注意力）：
  - Attention Heads: 24 (Q) / 4 (KV)
  - Head Dimension: 256
  - Rotary Position Embedding Dimension: 64
- Feed Forward Network Intermediate Dimension: 17,408
- LM Output: 248,320 (Padded)
- **MTP（Multi-Token Prediction）**：多步训练，内置 draft head
- **Context Length: 262,144（262K）原生，YaRN 可扩至 1,000,000（1M）tokens**
- KV cache 规模约为同尺寸全注意力模型的 1/4（DeltaNet 大幅降低）

> 与本项目其他页面关联：[Qwen3.8-27B INT4 候选全集 × SM70 kernel 路径矩阵](decision/qwen3.8-27b-int4-candidates-sm70)、[AWQ 适配评估](decision/qwen3.8-27b-awq-1cat-v100)、[V100 decode 实测与 50-60 tok/s 说辨析](bench/qwen3.8-27b-v100-decode-claims)、[MTP 草稿显存压缩配方](backend/vllm/mtp-32gb-draft-memory)。


<!-- source: concepts/models/qwen3.8-27b-gptq-int4.md#L40-L56 4×V100 16GB 显存账本 -->
### 4×V100 16GB 显存账本

| 项目 | 单卡占用 |
|---|---|
| 模型权重（4 卡切分） | ~4.6 GB |
| 激活计算 | ~1.5 GB |
| vLLM runtime | ~2.5 GB |
| CUDA context | ~1.5 GB |
| **可给 KV cache** | **~5 GB/卡** |

上下文容量（单请求）：
| 上下文长度 | 可并行请求数 |
|---|---|
| 128K | 5 个 |
| 256K | 2-3 个 |
| 512K | 1 个 |


<!-- source: models/qwen3.8-27b-gptq-int4-ark.md#L9-L13 Timeline -->
## Timeline
- 2026-08-18 — 前身 AWQ 版上线（[AWQ 上 1cat 决策](decision/qwen3.8-27b-awq-1cat-v100)）：102400 上下文、MTP K=2、util 0.95 调定
- 2026-08-19 — 切换至 Ark GPTQ Int4 版（[GPTQ over AWQ 决策](decision/gptq-int4-sym-over-awq)、[Int4 候选评估](decision/qwen3.8-27b-int4-candidates-sm70)），试炼期满转正
- 2026-08-19 — think 支持实测通过；采样参数改官方推荐值

