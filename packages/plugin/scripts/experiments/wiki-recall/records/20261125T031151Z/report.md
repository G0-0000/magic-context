# crw01（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T031151Z",
  "queryId": "crw01",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 18125,
      "completionTokens": 368,
      "totalTokens": 18493
    },
    "block": {
      "promptTokens": 3368,
      "completionTokens": 138,
      "totalTokens": 3506
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B002",
      "S01B003",
      "S01B004",
      "S02B001",
      "S02B002",
      "S02B003",
      "S02B004",
      "S02B005",
      "S02B006",
      "S02B007",
      "S02B037",
      "S02B038",
      "S02B039",
      "S02B040",
      "S03B001",
      "S03B002",
      "S03B046",
      "S03B047",
      "S03B048",
      "S03B049",
      "S03B050",
      "S03B051",
      "S03B052",
      "S03B053"
    ],
    "count": 25,
    "sha256": "3b004c26db157abdbe37d481819128dec14e4e1963c6c6c77ebfc1c5844fad0e",
    "preambleCount": 13,
    "fineContainedCount": 12,
    "perSource": [
      {
        "source": "backend/fastcrw/vs-9router-compare.md",
        "count": 4
      },
      {
        "source": "exp/infra-crw-webfetch-concurrency.md",
        "count": 11
      },
      {
        "source": "infra/crw/chrome-renderer-deploy.md",
        "count": 10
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
        "sha256": "06c399dc7faee5d16f7fa0adb5e2ec9fc40d2a78fe8405162d239e941180d537",
        "bytes": 2590,
        "tokens": 847,
        "error": null
      },
      "headers": {
        "sha256": "3d92c3af5b19026cadf760de7649e96d9c163cf4b3fb194a8ddc85f85dc9b896",
        "bytes": 261,
        "tokens": 149,
        "error": null
      },
      "full": {
        "sha256": "b35057df736fcd81bb4c1a5071b02ec1891ccda832d13905d4c23e858d49955c",
        "bytes": 2852,
        "tokens": 943,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "d2562c3dc1b7edfabdbdf4511d88d8ba2916dfbfc05bbea45302bf9342719126",
        "bytes": 2213,
        "tokens": 729,
        "error": null
      },
      "headers": {
        "sha256": "45fa267de9e81172ccdc66713cd7a0cd364f971a1e3aec2d868ef80734f457df",
        "bytes": 922,
        "tokens": 452,
        "error": null
      },
      "full": {
        "sha256": "51fa2f1bb0be898b95d2afe69f0860d13b7a57da29d877981157a880a73dc7a1",
        "bytes": 3128,
        "tokens": 1128,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 6,
    "ids": [
      "S02B037",
      "S02B038",
      "S03B046",
      "S03B047",
      "S03B049",
      "S03B052"
    ],
    "accessible": {
      "ids": [
        "S02B037",
        "S02B038",
        "S03B046",
        "S03B047",
        "S03B049",
        "S03B052"
      ],
      "count": 6,
      "denominator": 6,
      "fraction": 1
    },
    "hits": {
      "ids": [
        "S02B038",
        "S03B046",
        "S03B047",
        "S03B049",
        "S03B052"
      ],
      "count": 5,
      "denominator": 6,
      "fraction": 0.8333333333333334
    },
    "accessibleRecall": 0.8333333333333334
  },
  "selectedBlockOrder": [
    "S02B001",
    "S02B004",
    "S02B038",
    "S02B040",
    "S03B046",
    "S03B047",
    "S03B048",
    "S03B049",
    "S03B051",
    "S03B052"
  ],
  "groupedBlockOrder": [
    "S02B001",
    "S02B004",
    "S02B038",
    "S02B040",
    "S03B046",
    "S03B047",
    "S03B048",
    "S03B049",
    "S03B051",
    "S03B052"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
