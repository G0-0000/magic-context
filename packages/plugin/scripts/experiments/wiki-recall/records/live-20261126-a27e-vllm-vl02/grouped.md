<!-- source: backend/vllm/features/disagg_prefill.md | heading: Disaggregated Prefilling (experimental) > Why disaggregated prefilling? -->

<!-- S03B006#L15-L16 -->
!!! note
    Disaggregated prefill DOES NOT improve throughput.

<!-- source: backend/vllm/features/nixl_connector_compatibility.md | heading: NixlConnector Compatibility Matrix -->

<!-- S05B010#L19-L26 -->
    [Chunked Prefill](../configuration/optimization.md#chunked-prefill) |
    [APC (Prefix Caching)](automatic_prefix_caching.md) |
    [Data Parallel](../serving/data_parallel_deployment.md) |
    CUDA graph |
    Logprobs |
    Prompt Logprobs |
    [Prompt Embeds](prompt_embeds.md) |
    Multiple NIXL backends (UCX, GDS, LIBFABRIC, etc.)

<!-- source: backend/vllm/features/nixl_connector_compatibility.md | heading: NixlConnector Compatibility Matrix > Configuration Notes > What must match between P and D -->

<!-- S05B021#L76-L76 -->
By default, a **compatibility hash** is checked during handshake. P and D instances must agree on:

<!-- S05B022#L78-L78 -->
- vLLM version and NIXL connector version

<!-- S05B023#L79-L79 -->
- Model (architecture, dtype, number of KV heads, head size, number of hidden layers)

<!-- S05B024#L80-L80 -->
- Attention backend

<!-- S05B025#L81-L81 -->
- KV cache dtype (`cache_dtype`)

<!-- source: backend/vllm/features/nixl_connector_usage.md | heading: NixlConnector Usage Guide > Bidirectional KV Transfer (Multi-turn) -->

<!-- S06B042#L137-L137 -->
In standard disaggregated prefilling, KV cache flows in one direction: Prefill (P) computes the KV cache and Decode (D) reads from P. For multi-turn conversations this is wasteful — D already holds the KV cache corresponding to the generated tokens from prior turns, yet P must recompute it from scratch on every new turn. Bidirectional KV transfer lets P **pull** existing KV blocks from D via RDMA before computing only the new tokens, significantly reducing Time-To-First-Token (TTFT) for long-prefill such as **multi-turn heavy scenarios**.

<!-- source: backend/vllm/features/nixl_connector_usage.md | heading: NixlConnector Usage Guide > Bidirectional KV Transfer (Multi-turn) > How it works -->

<!-- S06B043#L141-L141 -->
The feature relies on a **stateful proxy** that sits between the client and the P/D instances. The proxy tracks `kv_transfer_params` returned by D at the end of each turn, and attaches them to the next turn's request so P knows which blocks to pull from D.

<!-- source: backend/vllm/features/nixl_connector_usage.md | heading: NixlConnector Usage Guide > Bidirectional KV Transfer (Multi-turn) > Configuration -->

<!-- S06B058#L208-L208 -->
Enable bidirectional KV transfer by setting `bidirectional_kv_xfer` in `kv_connector_extra_config` on **both** P and D instances:

<!-- S06B059#L210-L230 -->
```bash
# Prefill instance
vllm serve <MODEL> \
  --kv-transfer-config '{
    "kv_connector": "NixlConnector",
    "kv_role": "kv_producer",
    "kv_connector_extra_config": {
      "bidirectional_kv_xfer": true
    }
  }'

# Decode instance
vllm serve <MODEL> \
  --kv-transfer-config '{
    "kv_connector": "NixlConnector",
    "kv_role": "kv_consumer",
    "kv_connector_extra_config": {
      "bidirectional_kv_xfer": true
    }
  }'
```

<!-- source: backend/vllm/features/nixl_connector_usage.md | heading: NixlConnector Usage Guide > Bidirectional KV Transfer (Multi-turn) > Multi-turn proxy setup -->

<!-- S06B062#L242-L242 -->
Use the provided multi-turn proxy to manage `kv_transfer_params` caching across conversation turns:

<!-- source: backend/vllm/features/nixl_connector_usage.md | heading: NixlConnector Usage Guide > Bidirectional KV Transfer (Multi-turn) > Client usage -->

<!-- S06B066#L262-L262 -->
Include a `conversation_id` field in the request body to enable cross-turn KV reuse. Without it, the proxy cannot link turns and falls back to full recomputation.

<!-- source: backend/vllm/features/nixl_connector_usage.md | heading: NixlConnector Usage Guide > Bidirectional KV Transfer (Multi-turn) > Limitations -->

<!-- S06B072#L310-L310 -->
- Requires a stateful proxy (or equivalent router) to track and forward `kv_transfer_params` between turns.

<!-- S06B073#L311-L311 -->
- Currently supported on CUDA with device-buffer KV cache. Host-buffer support (e.g., for Intel XPU) is planned for future work.

<!-- source: backend/vllm/serving/data_parallel_deployment.md | heading: Data Parallel Deployment -->

<!-- S07B008#L17-L17 -->
In all cases, it is beneficial to load-balance requests between DP ranks. For online deployments, this balancing can be optimized by taking into account the state of each DP engine - in particular its currently scheduled and waiting (queued) requests, and KV cache state. Each DP engine has an independent KV cache, and the benefit of prefix caching can be maximized by directing prompts intelligently.

<!-- source: backend/vllm/serving/data_parallel_deployment.md | heading: Data Parallel Deployment > Internal Load Balancing -->

<!-- S07B028#L75-L75 -->
Currently, the internal DP load balancing is done within the API server process(es) and is based on the running and waiting queues in each of the engines. This could be made more sophisticated in future by incorporating KV cache aware logic.
