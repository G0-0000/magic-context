# q02（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "gbrain-q02-first-live",
  "queryId": "q02",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 47783,
      "completionTokens": 1134,
      "totalTokens": 48917
    },
    "block": {
      "promptTokens": 5670,
      "completionTokens": 219,
      "totalTokens": 5889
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
      "S04B001",
      "S04B002",
      "S04B003",
      "S04B004",
      "S05B008",
      "S05B009",
      "S05B010",
      "S05B011",
      "S05B012",
      "S06B001",
      "S06B002",
      "S07B001",
      "S07B002",
      "S08B001",
      "S08B002",
      "S09B001",
      "S10B001",
      "S10B002",
      "S11B001",
      "S12B001",
      "S12B002",
      "S13B001",
      "S13B002",
      "S13B003",
      "S13B004"
    ],
    "count": 44,
    "sha256": "ad1dc383899837415a0d5019951f953197e5e404a7f2effd01673a4a581ddf1f",
    "preambleCount": 30,
    "fineContainedCount": 14,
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
        "count": 6
      },
      {
        "source": "backend/gbrain/gateway-local-patches.md",
        "count": 4
      },
      {
        "source": "backend/gbrain/gateway-patch-pr-feasibility.md",
        "count": 5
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
        "count": 2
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
        "sha256": "0f39372290b5c4c7fd7c4f9a08fffad2920810a1049975d66274ce6fb5c04736",
        "bytes": 4889,
        "tokens": 1639,
        "error": null
      },
      "headers": {
        "sha256": "f723aa0ebf69cbdea9b64854daa4db723e14aef17c683b8c29a97f1807d08c39",
        "bytes": 464,
        "tokens": 205,
        "error": null
      },
      "full": {
        "sha256": "c60bacf265bef414e486531b69967a371a5de5297e112303fbc78a897e91d829",
        "bytes": 5352,
        "tokens": 1791,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "a3d48378ae15449ef9a4c7337b3e1dc9d7eb76cd536320bcb19177927f41190a",
        "bytes": 6732,
        "tokens": 2345,
        "error": null
      },
      "headers": {
        "sha256": "ec46ffd9c5a2a7897657193ff089087bd951372077fb65db8146422f30e48b0a",
        "bytes": 1601,
        "tokens": 689,
        "error": null
      },
      "full": {
        "sha256": "cd417ce2c61b95b93c69abfbb509e0468bb7d170b8d3d617b9940ca37733b68f",
        "bytes": 8319,
        "tokens": 2981,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 10,
    "ids": [
      "S02B006",
      "S02B012",
      "S02B014",
      "S02B015",
      "S02B016",
      "S03B005",
      "S03B006",
      "S05B004",
      "S05B005",
      "S05B009"
    ],
    "accessible": {
      "ids": [
        "S02B006",
        "S02B014",
        "S02B015",
        "S02B016",
        "S03B005",
        "S03B006",
        "S05B009"
      ],
      "count": 7,
      "denominator": 10,
      "fraction": 0.7
    },
    "hits": {
      "ids": [
        "S02B006",
        "S02B014",
        "S02B015",
        "S02B016",
        "S03B005",
        "S03B006",
        "S05B009"
      ],
      "count": 7,
      "denominator": 10,
      "fraction": 0.7
    },
    "accessibleRecall": 1
  },
  "selectedBlockOrder": [
    "S02B004",
    "S02B005",
    "S02B006",
    "S02B013",
    "S02B014",
    "S02B015",
    "S02B016",
    "S03B004",
    "S03B005",
    "S03B006",
    "S05B008",
    "S05B009",
    "S05B010",
    "S05B011",
    "S05B012",
    "S10B001",
    "S11B001"
  ],
  "groupedBlockOrder": [
    "S02B004",
    "S02B005",
    "S02B006",
    "S02B013",
    "S02B014",
    "S02B015",
    "S02B016",
    "S03B004",
    "S03B005",
    "S03B006",
    "S05B008",
    "S05B009",
    "S05B010",
    "S05B011",
    "S05B012",
    "S10B001",
    "S11B001"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
