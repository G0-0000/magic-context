# q01（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "gbrain-q01-first-live",
  "queryId": "q01",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 47786,
      "completionTokens": 1643,
      "totalTokens": 49429
    },
    "block": {
      "promptTokens": 8361,
      "completionTokens": 87,
      "totalTokens": 8448
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B002",
      "S01B003",
      "S02B001",
      "S02B002",
      "S02B003",
      "S02B004",
      "S02B005",
      "S02B006",
      "S02B013",
      "S02B014",
      "S02B015",
      "S02B016",
      "S03B001",
      "S03B002",
      "S03B003",
      "S03B004",
      "S03B005",
      "S03B006",
      "S03B022",
      "S04B001",
      "S04B002",
      "S04B003",
      "S04B004",
      "S06B001",
      "S06B002",
      "S07B001",
      "S07B002",
      "S08B001",
      "S08B002",
      "S09B001",
      "S10B001",
      "S10B002",
      "S10B003",
      "S10B027",
      "S10B028",
      "S10B029",
      "S10B030",
      "S10B031",
      "S10B032",
      "S10B033",
      "S10B034",
      "S10B035",
      "S10B036",
      "S10B037",
      "S10B038",
      "S10B049",
      "S10B050",
      "S10B051",
      "S10B052",
      "S10B053",
      "S10B054",
      "S10B055",
      "S10B056",
      "S10B057",
      "S10B058",
      "S10B059",
      "S10B060",
      "S11B001",
      "S12B001",
      "S12B002",
      "S13B001",
      "S13B002",
      "S13B003",
      "S13B004"
    ],
    "count": 65,
    "sha256": "b0248330a0d8da676533fdd3e7a8eca0969df9ec0394cb91cf6c17ef2a392741",
    "preambleCount": 30,
    "fineContainedCount": 35,
    "perSource": [
      {
        "source": "backend/gbrain/cjk-chunk-overlap-pr-prep.md",
        "count": 3
      },
      {
        "source": "backend/gbrain/embed-max-batch-tokens-cjk.md",
        "count": 10
      },
      {
        "source": "backend/gbrain/gateway-embed-local-patches.md",
        "count": 7
      },
      {
        "source": "backend/gbrain/gateway-local-patches.md",
        "count": 4
      },
      {
        "source": "backend/gbrain/gateway-patch-pr-feasibility.md",
        "count": 0
      },
      {
        "source": "backend/gbrain/gbrain-cjk-chunker-pr-patch.md",
        "count": 2
      },
      {
        "source": "backend/gbrain/gbrain-cjk-chunker-pr-submit.md",
        "count": 2
      },
      {
        "source": "backend/gbrain/gbrain-sweep-issue-4873-submit.md",
        "count": 2
      },
      {
        "source": "backend/gbrain/health-score-指标溯源.md",
        "count": 1
      },
      {
        "source": "backend/gbrain/v0-48-3-0-upstream-migration.md",
        "count": 27
      },
      {
        "source": "backend/gbrain/v0-48-4-0-upstream-ranker-wave.md",
        "count": 1
      },
      {
        "source": "backend/gbrain/v0-49-v0-50-release-upgrade.md",
        "count": 2
      },
      {
        "source": "backend/gbrain/v0483-patch-conflict-check.md",
        "count": 4
      }
    ]
  },
  "tokenMeasurement": {
    "mode": "count",
    "model": "qwen3.8-flash-next-nvfp4",
    "endpoint": "http://127.0.0.1:8080/v1/messages/count_tokens",
    "note": "Adapter counts, not runner-exact counts. Off means null; body, headers and full are counted separately."
  },
  "manualAssessment": "pending",
  "evidenceStatus": "历史文献不等于当前部署状态；未检查 GitHub 或本机当前版本、配置和补丁。#4874 的 Open 与 2026-09-15 已关闭未合并为不同来源的历史记录，均须保留，不推断实时状态。",
  "retrieval": {
    "fine": {
      "body": {
        "sha256": "0d53592ee7f1c43428d621db54c58f8e13bd192858ca44f71e0b7c15d56ae4fd",
        "bytes": 9883,
        "tokens": 3056,
        "error": null
      },
      "headers": {
        "sha256": "ba3d2dde32c2d63fd97d66091cf451180d0374340a65bd683c510a893ce731a6",
        "bytes": 963,
        "tokens": 405,
        "error": null
      },
      "full": {
        "sha256": "78b8c0c12ca9f34e4c1f0d99356b7a5cedd4f7226894e5ddb37f24b2b65d5b91",
        "bytes": 10841,
        "tokens": 3408,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "40e51ba6135cb0d947be0ef641130beeb19ac4ec442d195ea7c618b950155c8b",
        "bytes": 2750,
        "tokens": 1055,
        "error": null
      },
      "headers": {
        "sha256": "85b5b6b4e60a9cef57ffb10c6a269994971cfcf8ec173cc07b0b2265a3dead10",
        "bytes": 968,
        "tokens": 409,
        "error": null
      },
      "full": {
        "sha256": "28a27a1228e8ac66e4cea989c3d83e009921ab832703b3b1d03667f11da61be5",
        "bytes": 3716,
        "tokens": 1411,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 5,
    "ids": [
      "S10B033",
      "S11B001",
      "S11B056",
      "S12B005",
      "S12B041"
    ],
    "accessible": {
      "ids": [
        "S10B033",
        "S11B001"
      ],
      "count": 2,
      "denominator": 5,
      "fraction": 0.4
    },
    "hits": {
      "ids": [
        "S11B001"
      ],
      "count": 1,
      "denominator": 5,
      "fraction": 0.2
    },
    "accessibleRecall": 0.5
  },
  "selectedBlockOrder": [
    "S10B001",
    "S11B001",
    "S02B004",
    "S03B006",
    "S10B059"
  ],
  "groupedBlockOrder": [
    "S10B001",
    "S11B001",
    "S02B004",
    "S03B006",
    "S10B059"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
