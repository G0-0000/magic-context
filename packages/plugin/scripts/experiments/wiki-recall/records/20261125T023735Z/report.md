# ll01（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T023735Z",
  "queryId": "ll01",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 26188,
      "completionTokens": 570,
      "totalTokens": 26758
    },
    "block": {
      "promptTokens": 5163,
      "completionTokens": 72,
      "totalTokens": 5235
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B002",
      "S01B003",
      "S01B004",
      "S01B005",
      "S01B006",
      "S02B001",
      "S02B002",
      "S02B003",
      "S02B004",
      "S02B005",
      "S02B006",
      "S02B007",
      "S02B008",
      "S02B009",
      "S02B010",
      "S04B009",
      "S04B010",
      "S04B011",
      "S04B012",
      "S05B001",
      "S05B002",
      "S05B003",
      "S05B004",
      "S05B005",
      "S05B006",
      "S05B007",
      "S05B008",
      "S05B009",
      "S05B010",
      "S05B011",
      "S05B012",
      "S06B001",
      "S06B002",
      "S06B006",
      "S06B007",
      "S06B008",
      "S08B001",
      "S08B002"
    ],
    "count": 39,
    "sha256": "cc1048c86f2d7d96a3787581cc6ff768652ec1bfbc945ca33975f49eaf61464c",
    "preambleCount": 32,
    "fineContainedCount": 7,
    "perSource": [
      {
        "source": "backend/llama.cpp/README.md",
        "count": 6
      },
      {
        "source": "backend/llama.cpp/docs/backend/cann.md",
        "count": 10
      },
      {
        "source": "backend/llama.cpp/docs/backend/snapdragon/README.md",
        "count": 0
      },
      {
        "source": "backend/llama.cpp/docs/backend/snapdragon/developer.md",
        "count": 4
      },
      {
        "source": "backend/llama.cpp/docs/models.md",
        "count": 12
      },
      {
        "source": "backend/llama.cpp/docs/multi-gpu.md",
        "count": 5
      },
      {
        "source": "backend/llama.cpp/docs/preset.md",
        "count": 0
      },
      {
        "source": "backend/llama.cpp/docs/speculative.md",
        "count": 2
      }
    ]
  },
  "inventoryOnly": [],
  "tokenMeasurement": {
    "mode": "count",
    "model": "qwen3.8-flash-next-nvfp4",
    "endpoint": "http://127.0.0.1:8080/v1/messages/count_tokens",
    "note": "Adapter counts, not runner-exact counts. Off means null; body, headers and full are counted separately."
  },
  "manualAssessment": "pending",
  "evidenceStatus": "文档快照不等于当前运行状态；未核验上游或当前版本。",
  "retrieval": {
    "fine": {
      "body": {
        "sha256": "5ebb08701290eac03478f21ff9b53c4afaabddeb4ce3a20181f6e74c3986c918",
        "bytes": 6707,
        "tokens": 2274,
        "error": null
      },
      "headers": {
        "sha256": "7025217fab47614cc5f88a61617d9cfcb9f8f06216d78e00d9c0ff273ebf8d3f",
        "bytes": 179,
        "tokens": 108,
        "error": null
      },
      "full": {
        "sha256": "02529639f36ef0716be42588be3b3776874240e27bb374ce23fab1b8baa0e952",
        "bytes": 6887,
        "tokens": 2329,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "a0776de7a2b6a70f77cfda7d7ddadb0271e35ad1ae0099d6f2bc6ead794a083f",
        "bytes": 2355,
        "tokens": 576,
        "error": null
      },
      "headers": {
        "sha256": "311e508ba25caba9a61503d2b79d76c7940ede53ff3bc8197f4678a8c975e4c7",
        "bytes": 361,
        "tokens": 180,
        "error": null
      },
      "full": {
        "sha256": "78871e1a522ea4680f887348f500253173d2c90729c890e601a27a32744bbb0b",
        "bytes": 2715,
        "tokens": 703,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 3,
    "ids": [
      "S04B009",
      "S04B010",
      "S06B007"
    ],
    "accessible": {
      "ids": [
        "S04B009",
        "S04B010",
        "S06B007"
      ],
      "count": 3,
      "denominator": 3,
      "fraction": 1
    },
    "hits": {
      "ids": [
        "S04B009",
        "S04B010",
        "S06B007"
      ],
      "count": 3,
      "denominator": 3,
      "fraction": 1
    },
    "accessibleRecall": 1
  },
  "selectedBlockOrder": [
    "S06B007",
    "S06B008",
    "S04B009",
    "S04B010"
  ],
  "groupedBlockOrder": [
    "S06B007",
    "S06B008",
    "S04B009",
    "S04B010"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
