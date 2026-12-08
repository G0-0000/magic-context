# crw02（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T031249Z",
  "queryId": "crw02",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 18146,
      "completionTokens": 387,
      "totalTokens": 18533
    },
    "block": {
      "promptTokens": 3659,
      "completionTokens": 83,
      "totalTokens": 3742
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B002",
      "S01B003",
      "S01B004",
      "S01B006",
      "S01B007",
      "S01B008",
      "S01B009",
      "S01B010",
      "S01B011",
      "S01B012",
      "S01B013",
      "S01B014",
      "S02B001",
      "S02B002",
      "S02B003",
      "S02B004",
      "S02B005",
      "S02B006",
      "S02B007",
      "S02B011",
      "S02B012",
      "S03B001",
      "S03B002"
    ],
    "count": 24,
    "sha256": "465bab53d0bb70722523179dd2a5448ab84ff52048a41f50db311f9036ef23cd",
    "preambleCount": 13,
    "fineContainedCount": 11,
    "perSource": [
      {
        "source": "backend/fastcrw/vs-9router-compare.md",
        "count": 13
      },
      {
        "source": "exp/infra-crw-webfetch-concurrency.md",
        "count": 9
      },
      {
        "source": "infra/crw/chrome-renderer-deploy.md",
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
        "sha256": "1b149189841abf28ee8698e524e0b9b32687d55ea8af983e0f0c37a1e38ee0ac",
        "bytes": 3517,
        "tokens": 1348,
        "error": null
      },
      "headers": {
        "sha256": "2d17399b9216b98cc86ed4e9219b05dfeeecfdc1a4a5b777190c780a29f0a688",
        "bytes": 280,
        "tokens": 142,
        "error": null
      },
      "full": {
        "sha256": "d3d3a67e239231f8bd4c21835cabfdfe6996c0af0e5cbce76e2148556325a4b8",
        "bytes": 3798,
        "tokens": 1437,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "66673c6e78b0406ceba496d44e6aecb3b91d325c2df346b6d329bd33cc3edccd",
        "bytes": 1248,
        "tokens": 578,
        "error": null
      },
      "headers": {
        "sha256": "a3ba5a73e1a12b84f91db30351a5dea91b6467a02f2217bb847b1f08f74957ed",
        "bytes": 908,
        "tokens": 370,
        "error": null
      },
      "full": {
        "sha256": "2756282973738c4fe7391804a4afb4888d7b7c23943c51d0ffc925120a685e2b",
        "bytes": 2154,
        "tokens": 895,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 2,
    "ids": [
      "S01B006",
      "S02B011"
    ],
    "accessible": {
      "ids": [
        "S01B006",
        "S02B011"
      ],
      "count": 2,
      "denominator": 2,
      "fraction": 1
    },
    "hits": {
      "ids": [
        "S01B006",
        "S02B011"
      ],
      "count": 2,
      "denominator": 2,
      "fraction": 1
    },
    "accessibleRecall": 1
  },
  "selectedBlockOrder": [
    "S01B001",
    "S01B006",
    "S01B008",
    "S02B001",
    "S02B011"
  ],
  "groupedBlockOrder": [
    "S01B001",
    "S01B006",
    "S01B008",
    "S02B001",
    "S02B011"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
