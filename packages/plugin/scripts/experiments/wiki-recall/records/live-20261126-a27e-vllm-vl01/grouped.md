<!-- source: backend/vllm/design/prefix_caching.md | heading: Automatic Prefix Caching -->

<!-- S01B001#L3-L3 -->
Prefix caching kv-cache blocks is a popular optimization in LLM inference to avoid redundant prompt computations. The core idea is simple – we cache the kv-cache blocks of processed requests, and reuse these blocks when a new request comes in with the same prefix as previous requests. Since prefix caching is almost a free lunch and won’t change model outputs, it has been widely used by many public endpoints (e.g., OpenAI, Anthropic, etc.) and most open source LLM inference frameworks (e.g., SGLang).

<!-- S01B002#L5-L5 -->
While there are many ways to implement prefix caching, vLLM chooses a hash-based approach. Specifically, we hash each kv-cache block by the tokens in the block and the tokens in the prefix before the block:

<!-- S01B003#L7-L13 -->
```text
                    Block 1                  Block 2                  Block 3
         [A gentle breeze stirred] [the leaves as children] [laughed in the distance]
Block 1: |<--- block tokens ---->|
Block 2: |<------- prefix ------>| |<--- block tokens --->|
Block 3: |<------------------ prefix -------------------->| |<--- block tokens ---->|
```

<!-- S01B004#L15-L15 -->
In the example above, the KV cache in the first block can be uniquely identified with the token “A gentle breeze stirred”. The third block can be uniquely identified with the tokens in the block “laughed in the distance”, along with the prefix tokens “A gentle breeze stirred the leaves as children”. Therefore, we can build the block hash of `hash(tuple[components])`, where components are:

<!-- S01B005#L17-L17 -->
* Parent hash value: The hash value of the parent hash block.

<!-- S01B006#L18-L18 -->
* Block tokens: A tuple of tokens in this block. The reason to include the exact tokens is to reduce potential hash value collision.

<!-- S01B007#L19-L19 -->
* Extra hashes: Other values required to make this block unique, such as LoRA IDs, multi-modality input hashes (see the example below), and cache salts to isolate caches in multi-tenant environments.

<!-- S01B008#L21-L22 -->
!!! note "Note 1"
    We only cache full blocks.

<!-- S01B009#L24-L25 -->
!!! note "Note 2"
    In previous versions, the hash key was not guaranteed to be collision-free. As of v0.11, the default hashing algorithm is `sha256`, which addresses collision risks.

<!-- S01B010#L27-L27 -->
    For `vllm serve`, you can control the hashing algorithm via `--prefix-caching-hash-algo`:

<!-- S01B011#L28-L28 -->
    - `sha256` (default): Uses Python's `pickle` for serialization. Hashes may not be reproducible across different Python or vLLM versions.

<!-- S01B012#L29-L29 -->
    - `sha256_cbor`: Uses `cbor2` for serialization, providing a reproducible, cross-language compatible hash. This is recommended for deterministic caching across environments.

<!-- S01B013#L30-L30 -->
    - `xxhash`: Uses Pickle serialization with xxHash (128-bit) for faster, non-cryptographic hashing. Requires the optional `xxhash` package. IMPORTANT: Use of a hashing algorithm that is not considered cryptographically secure theoretically increases the risk of hash collisions, which can cause undefined behavior or even leak private information in multi-tenant environments. Even if collisions are still very unlikely, it is important to consider your security risk tolerance against the performance benefits before turning this on.

<!-- S01B014#L31-L31 -->
    - `xxhash_cbor` combines canonical CBOR serialization with xxHash for reproducible hashing. Requires the optional `xxhash` package.    

<!-- S01B022#L86-L87 -->
**Cache Isolation for Security**
To improve privacy in shared environments, vLLM supports isolating prefix cache reuse through optional per-request salting. By including a `cache_salt` in the request, this value is injected into the hash of the first block, ensuring that only requests with the same salt can reuse cached KV blocks. This prevents timing-based attacks where an adversary could infer cached content by observing latency differences. This offers protection without compromising performance.

<!-- S01B024#L100-L100 -->
With this setup, cache sharing is limited to users or requests that explicitly agree on a common salt, enabling cache reuse within a trust group while isolating others.

<!-- source: backend/vllm/features/automatic_prefix_caching.md | heading: Automatic Prefix Caching > Limits -->

<!-- S02B008#L25-L25 -->
APC in general does not reduce the performance of vLLM. With that being said, APC only reduces the time of processing the queries (the prefilling phase) and does not reduce the time of generating new tokens (the decoding phase). So APC does not bring performance gain when vLLM spends most of the time generating answers to the queries (e.g. when the length of the answer is long), or new queries do not share the same prefix with any of existing queries (so that the computation cannot be reused).

<!-- source: backend/vllm/features/kv_offloading_usage.md | heading: KV Offloading Usage Guide -->

<!-- S04B001#L3-L3 -->
This guide covers configuration of the [`OffloadingConnector`](disagg_prefill.md), which extends the prefix cache by offloading completed KV blocks to slower but larger tiers (CPU host memory, plus optional secondary tiers) as they are produced. Hits in the offload tiers are promoted back to GPU on demand. Transfers between GPU and CPU use DMA (`cudaMemcpyAsync`) and run asynchronously alongside model computation, so offloading adds minimal CPU- and GPU-core overhead.

<!-- source: backend/vllm/features/kv_offloading_usage.md | heading: KV Offloading Usage Guide > Overview -->

<!-- S04B003#L10-L10 -->
Two specs are available, selected by the `spec_name` key in `kv_connector_extra_config`:

<!-- S04B004#L12-L12 -->
- `CPUOffloadingSpec` (default): single CPU tier. Completed GPU blocks are copied into pinned host memory.

<!-- S04B005#L13-L13 -->
- `TieringOffloadingSpec`: multi-tier. A CPU primary tier plus one or more secondary tiers.

<!-- S04B006#L15-L15 -->
Only the CPU primary tier has direct GPU access. Secondary tiers cannot read from or write to GPU memory; all GPU↔secondary transfers are staged through the CPU primary tier.

<!-- S04B007#L17-L23 -->
```mermaid
flowchart LR
    GPU <--> CPU["CPU primary tier"]
    CPU <--> S0["Secondary tier 0"]
    CPU <--> S1["Secondary tier 1"]
    CPU <--> SN["..."]
```

<!-- source: backend/vllm/features/kv_offloading_usage.md | heading: KV Offloading Usage Guide > Multi-Tier Setup -->

<!-- S04B009#L41-L41 -->
Set `spec_name` to `"TieringOffloadingSpec"` and supply a `secondary_tiers` list. Each entry is a dict with a required `type` key plus tier-specific fields. The list is ordered: tier 0 is consulted before tier 1, and so on. See [Secondary Tiers](#secondary-tiers) for tier-specific keys.

<!-- S04B010#L43-L63 -->
```bash
vllm serve <model> \
  --kv-transfer-config '{
    "kv_connector": "OffloadingConnector",
    "kv_role": "kv_both",
    "kv_connector_extra_config": {
      "spec_name": "TieringOffloadingSpec",
      "cpu_bytes_to_use": 10737418240,
      "block_size": 16,
      "eviction_policy": "lru",
      "secondary_tiers": [
        {
          "type": "fs",
          "root_dir": "/mnt/kv_cache",
          "n_read_threads": 32,
          "n_write_threads": 16
        }
      ]
    }
  }'
```

<!-- source: backend/vllm/features/kv_offloading_usage.md | heading: KV Offloading Usage Guide > Secondary Tiers > Filesystem (FS) -->

<!-- S04B022#L122-L122 -->
The filesystem tier (`type: "fs"`) writes blocks to a filesystem directory.

<!-- S04B023#L124-L131 -->
| Key | Required | Default | Notes |
| --- | --- | --- | --- |
| `type` | yes | — | Must be `fs`. |
| `root_dir` | yes | — | Base directory; vLLM creates subdirectories beneath it (see [On-Disk Layout](#on-disk-layout)). |
| `n_read_threads` | no | `16` | Read-priority I/O threads (load path). |
| `n_write_threads` | no | `16` | Write-priority I/O threads (store path). |
| `enable_kv_events` | no | `false` | Publish `BlockStored` KV events (medium `FS`) for successfully stored blocks. Requires KV cache events to be enabled globally. |
| `locality` | no | unspecified | `LOCAL` or `REMOTE` relative to the publishing vLLM instance. Included in the tier's KV events only when explicitly configured. |

<!-- S04B024#L133-L133 -->
Each thread group prefers its own queue but pulls from the other when its primary queue is empty, so a write-heavy or read-heavy burst won't leave the off-priority queue waiting. Size the totals to your storage's effective concurrency.

<!-- source: backend/vllm/features/kv_offloading_usage.md | heading: KV Offloading Usage Guide > Secondary Tiers > Filesystem (FS) > On-Disk Layout -->

<!-- S04B025#L137-L137 -->
Under `root_dir`, vLLM creates a subdirectory `<model>_<digest>`, where `<model>` is the model name with `/` replaced by `_` (so HuggingFace IDs like `meta-llama/Llama-3-8B` don't nest), and `<digest>` is a short SHA256 prefix derived from the run configuration (model, block size, parallelism, dtype, etc.). Runs with the same configuration share the same subdirectory; runs with different configurations live side-by-side under the same `root_dir` without colliding.

<!-- S04B026#L139-L139 -->
Inside that subdirectory, blocks are sharded across hash-prefix subdirectories to limit directory fan-out:

<!-- S04B027#L141-L149 -->
```text
<root_dir>/
  <model>_<digest>/
    config.json
  <model>_<digest>_r<rank>/
    <hhh>/                    # first 3 hex chars of the block hash
      <hh>_g<group_idx>/      # next 2 hex chars + KV cache group index
        <hash_hex>.bin        # full block hash (in hex)
```

<!-- S04B028#L151-L151 -->
`config.json` records the run (block size, number of KV groups, etc.) and is written on first start. Each rank writes blocks under its own `_r<rank>` sibling directory, so multiple ranks can safely share the same `root_dir`.

<!-- source: backend/vllm/features/kv_offloading_usage.md | heading: KV Offloading Usage Guide > Secondary Tiers > Filesystem (FS) > Cross-Process Sharing -->

<!-- S04B029#L155-L155 -->
To enable KV cache sharing between multiple vLLM instances using the same `root_dir` (e.g., via a shared PVC), the `PYTHONHASHSEED` environment variable must be set to the same fixed value (e.g., `"0"`) on every instance. Without this, each process initializes `NONE_HASH` (the chain-hash seed for block content hashes) with random bytes, producing different block filenames for identical token content.

<!-- S04B030#L157-L159 -->
```bash
PYTHONHASHSEED=0 vllm serve ...
```
