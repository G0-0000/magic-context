# ps01（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T023541Z",
  "queryId": "ps01",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 15423,
      "completionTokens": 746,
      "totalTokens": 16169
    },
    "block": {
      "promptTokens": 5434,
      "completionTokens": 203,
      "totalTokens": 5637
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
      "S01B007",
      "S01B008",
      "S01B009",
      "S01B010",
      "S01B011",
      "S01B012",
      "S01B013",
      "S01B014",
      "S01B015",
      "S01B016",
      "S01B017",
      "S01B018",
      "S01B019",
      "S01B020",
      "S01B021",
      "S01B022",
      "S01B023",
      "S01B056",
      "S01B057",
      "S02B001",
      "S02B003",
      "S02B004",
      "S02B005",
      "S02B006",
      "S02B007",
      "S02B008",
      "S02B009",
      "S02B010",
      "S02B011",
      "S02B012",
      "S02B013",
      "S02B014",
      "S02B015",
      "S02B016",
      "S02B017",
      "S02B018",
      "S02B019",
      "S02B020",
      "S02B021",
      "S02B022",
      "S02B023",
      "S02B024",
      "S02B025",
      "S02B026",
      "S03B001",
      "S03B002",
      "S03B003"
    ],
    "count": 53,
    "sha256": "a6a8ca7aed6fb35882709a52b85527e80ca1bed5b23f43d98315edf7c4d03e18",
    "preambleCount": 7,
    "fineContainedCount": 46,
    "perSource": [
      {
        "source": "agent/pi-subagents/pi-subagent-child-env.md",
        "count": 25
      },
      {
        "source": "agent/pi-subagents/session-start-no-refire.md",
        "count": 25
      },
      {
        "source": "agent/pi-subagents/subagent-child-env-scope.md",
        "count": 3
      },
      {
        "source": "agent/pi-subagents/web-tools-abort-after-restart.md",
        "count": 0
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
        "sha256": "a6e0562f24a4c5d1a464dc3a905126f0b0109e903ab8a0c6467d156c5aa869e9",
        "bytes": 9151,
        "tokens": 2640,
        "error": null
      },
      "headers": {
        "sha256": "b5debafc0fa6c7242a7fab75accd1d0947fc0aa69e8e49a0d8bb75d3371ca2cd",
        "bytes": 589,
        "tokens": 232,
        "error": null
      },
      "full": {
        "sha256": "2aa57104ef7ac0f0dcffbb4dbc9f841efaf8c3d0e1709a03f6d4dd430425533e",
        "bytes": 9738,
        "tokens": 2819,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "ebf06d9c7afb983c7940a4b6cbcab51a98f256462ac00364f99227c942d5a01f",
        "bytes": 4252,
        "tokens": 1188,
        "error": null
      },
      "headers": {
        "sha256": "d0c286b9439314e4d6aee442de05450045f2ff6e367fd811dc08b7aebd443483",
        "bytes": 2549,
        "tokens": 867,
        "error": null
      },
      "full": {
        "sha256": "d6d99ab728f18f3b250c2ab2e40b2ce516fa81c23d3a26f8e63098b370f7f481",
        "bytes": 6788,
        "tokens": 2002,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 5,
    "ids": [
      "S01B056",
      "S01B057",
      "S02B002",
      "S03B016",
      "S03B021"
    ],
    "accessible": {
      "ids": [
        "S01B056",
        "S01B057"
      ],
      "count": 2,
      "denominator": 5,
      "fraction": 0.4
    },
    "hits": {
      "ids": [
        "S01B056",
        "S01B057"
      ],
      "count": 2,
      "denominator": 5,
      "fraction": 0.4
    },
    "accessibleRecall": 1
  },
  "selectedBlockOrder": [
    "S01B003",
    "S01B005",
    "S01B010",
    "S01B013",
    "S01B016",
    "S01B021",
    "S01B022",
    "S01B023",
    "S01B056",
    "S01B057",
    "S02B001",
    "S02B013",
    "S02B014",
    "S02B019",
    "S02B025",
    "S02B026"
  ],
  "groupedBlockOrder": [
    "S01B003",
    "S01B005",
    "S01B010",
    "S01B013",
    "S01B016",
    "S01B021",
    "S01B022",
    "S01B023",
    "S01B056",
    "S01B057",
    "S02B001",
    "S02B013",
    "S02B014",
    "S02B019",
    "S02B025",
    "S02B026"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
