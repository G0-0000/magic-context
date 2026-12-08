<!-- source: backend/llama.cpp/docs/speculative.md | heading: Speculative Decoding -->

<!-- S08B002#L5-L5 -->
[Speculative decoding](https://en.wikipedia.org/wiki/Transformer_(deep_learning)#Speculative_decoding) leverages the fact that computing n tokens in a batch (as in prompt processing) is more efficient than computing n sequentially (as in response generation). By generating draft tokens quickly and then verifying them with the target model in a single batch, this approach can achieve substantial speedups when the draft predictions are frequently correct.

<!-- source: backend/llama.cpp/docs/multi-gpu.md | heading: Using multiple GPUs with llama.cpp > Recipes > 4. Tensor parallelism (experimental) -->

<!-- S06B018#L86-L86 -->
- `--flash-attn off` or (`--flash-attn auto` resolving to `off` when it isn't supported) is a hard error.

<!-- S06B019#L87-L87 -->
- KV cache types must be non-quantized: `f32`, `f16`, or `bf16`. Support for quantized KV cache is not implemented and trying to use it will result in an error.

<!-- source: backend/llama.cpp/docs/speculative.md | heading: Speculative Decoding > Command-Line Options > Backend Sampling -->

<!-- S08B075#L209-L209 -->
Unsupported samplers and device layouts fall back to CPU sampling. Tensor split mode does not support backend sampling. A fixed seed produces repeatable random draws, but stochastic CPU and backend sampling can still select different tokens because floating-point operations can differ between implementations and devices. Use greedy sampling when exact output matching is required.
