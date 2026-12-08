# ps02（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T023642Z",
  "queryId": "ps02",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 15424,
      "completionTokens": 385,
      "totalTokens": 15809
    },
    "block": {
      "promptTokens": 1913,
      "completionTokens": 71,
      "totalTokens": 1984
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B002",
      "S01B003",
      "S01B045",
      "S01B046",
      "S01B047",
      "S01B048",
      "S01B049",
      "S01B050",
      "S02B001",
      "S03B001",
      "S03B002",
      "S03B003",
      "S04B009",
      "S04B010",
      "S04B011"
    ],
    "count": 16,
    "sha256": "b9c92de05d1985d827388f282460985dc0d5c0bfd048cc16a2f31c983177f17a",
    "preambleCount": 7,
    "fineContainedCount": 9,
    "perSource": [
      {
        "source": "agent/pi-subagents/pi-subagent-child-env.md",
        "count": 9
      },
      {
        "source": "agent/pi-subagents/session-start-no-refire.md",
        "count": 1
      },
      {
        "source": "agent/pi-subagents/subagent-child-env-scope.md",
        "count": 3
      },
      {
        "source": "agent/pi-subagents/web-tools-abort-after-restart.md",
        "count": 3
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
        "sha256": "15f57731fba57de1d0726209e661dafa3a24e701c55f62ab079b4015dc5a9cc5",
        "bytes": 2367,
        "tokens": 682,
        "error": null
      },
      "headers": {
        "sha256": "84676854574b8807abe6e6b22b3111c3adaff73eb74e74889f545de8ef36f48a",
        "bytes": 186,
        "tokens": 111,
        "error": null
      },
      "full": {
        "sha256": "c8a1efe4b88b85c858fe28e4dcceeb1fa46c92440098f5467decb87a9608d5ac",
        "bytes": 2554,
        "tokens": 740,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "7a39569a6719083fe2137d626acb0b89372c6f601f28c587c5f1a724fa999f48",
        "bytes": 839,
        "tokens": 282,
        "error": null
      },
      "headers": {
        "sha256": "1b2190d018f7965ac46247d59463c0a23308ba0bc5703a91abe6d23e60705a67",
        "bytes": 436,
        "tokens": 210,
        "error": null
      },
      "full": {
        "sha256": "a1ca47e2e6dea759e46274d746adfd1dd32f4464416ad97ccc26a8671a2e4d8e",
        "bytes": 1274,
        "tokens": 439,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 4,
    "ids": [
      "S03B047",
      "S04B005",
      "S04B006",
      "S04B011"
    ],
    "accessible": {
      "ids": [
        "S04B011"
      ],
      "count": 1,
      "denominator": 4,
      "fraction": 0.25
    },
    "hits": {
      "ids": [
        "S04B011"
      ],
      "count": 1,
      "denominator": 4,
      "fraction": 0.25
    },
    "accessibleRecall": 1
  },
  "selectedBlockOrder": [
    "S01B047",
    "S04B009",
    "S04B010",
    "S04B011"
  ],
  "groupedBlockOrder": [
    "S01B047",
    "S04B009",
    "S04B010",
    "S04B011"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
