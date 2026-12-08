# mc01（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T023213Z",
  "queryId": "mc01",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 31016,
      "completionTokens": 967,
      "totalTokens": 31983
    },
    "block": {
      "promptTokens": 6752,
      "completionTokens": 136,
      "totalTokens": 6888
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B002",
      "S01B003",
      "S01B004",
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
      "S01B024",
      "S01B025",
      "S01B026",
      "S01B027",
      "S01B028",
      "S01B029",
      "S01B030",
      "S01B031",
      "S01B032",
      "S01B033",
      "S02B001",
      "S02B060",
      "S02B061",
      "S02B062",
      "S02B063",
      "S02B064",
      "S02B065",
      "S02B066",
      "S02B067",
      "S02B068",
      "S02B069",
      "S02B070",
      "S02B071",
      "S02B072",
      "S02B073",
      "S02B074",
      "S03B001",
      "S04B001",
      "S05B001",
      "S05B002",
      "S06B001",
      "S06B002",
      "S06B003",
      "S07B001",
      "S07B002",
      "S07B003",
      "S08B001",
      "S08B002",
      "S08B003",
      "S08B004",
      "S09B001",
      "S09B002",
      "S09B003",
      "S09B004"
    ],
    "count": 62,
    "sha256": "8d130c94b23e8de9d002b97e24e38b8e78c9526dbf547926beca429b5ffa4a0d",
    "preambleCount": 20,
    "fineContainedCount": 42,
    "perSource": [
      {
        "source": "agent/magic-context/classify-memories-status.md",
        "count": 28
      },
      {
        "source": "backend/magic-context/upstream-contribution-process.md",
        "count": 16
      },
      {
        "source": "infra/magic-context/concepts/dreamer.md",
        "count": 1
      },
      {
        "source": "infra/magic-context/concepts/memory.md",
        "count": 1
      },
      {
        "source": "infra/magic-context/reference/tools.md",
        "count": 2
      },
      {
        "source": "plugin/magic-context/context-db-archive-onboarding-verify.md",
        "count": 3
      },
      {
        "source": "plugin/magic-context/ctx-memory-update-category-upstream.md",
        "count": 3
      },
      {
        "source": "plugin/magic-context/memory-mess-diagnosis.md",
        "count": 4
      },
      {
        "source": "plugin/magic-context/six-category-prompt-locations.md",
        "count": 4
      }
    ]
  },
  "inventoryOnly": [
    "backend/magic-context/mc-两issue投递.md",
    "infra/magic-context/concepts/cache-architecture.md",
    "infra/magic-context/concepts/context-reduction.md",
    "infra/magic-context/concepts/historian.md",
    "infra/magic-context/concepts/mural.md",
    "infra/magic-context/concepts/overview.md",
    "infra/magic-context/concepts/session-modes.md",
    "infra/magic-context/getting-started/first-session.md",
    "infra/magic-context/getting-started/installation.md",
    "infra/magic-context/getting-started/introduction.md",
    "infra/magic-context/getting-started/migrating-between-harnesses.md",
    "infra/magic-context/help/compatibility.md",
    "infra/magic-context/help/faq.md",
    "infra/magic-context/help/troubleshooting.md",
    "infra/magic-context/index.md",
    "infra/magic-context/index.mdx",
    "infra/magic-context/reference/commands.md",
    "infra/magic-context/reference/configuration.md",
    "infra/magic-context/reference/dashboard.md",
    "infra/magic-context/reference/tui-sidebar.md",
    "infra/magic-context/rerank.md",
    "plugin/magic-context/created-at-schema-units.md",
    "plugin/magic-context/subagent-inject-review.md"
  ],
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
        "sha256": "9e7a27da77545f21e1191318de98d68fed255d9f6c364ad5e4ede83db19d5da0",
        "bytes": 8203,
        "tokens": 3012,
        "error": null
      },
      "headers": {
        "sha256": "0265718c4c6048f1950b801839ac01b9e0c4b161ff70a1445e0100fabdbe23c5",
        "bytes": 649,
        "tokens": 257,
        "error": null
      },
      "full": {
        "sha256": "1e39551eefd2ec9b3d4a4069dcbafa3ae1c5594550d66d4fce232c7d87d0876c",
        "bytes": 8850,
        "tokens": 3216,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "46cbf65c05a74f977dee5baceb9cc616890756c021e4709da717fed9f86ed826",
        "bytes": 3091,
        "tokens": 1116,
        "error": null
      },
      "headers": {
        "sha256": "e7b62f288c91c4fb55c87fba56434c07d6431fc0bd8994803eb732819e621aa7",
        "bytes": 1611,
        "tokens": 579,
        "error": null
      },
      "full": {
        "sha256": "282090c9c580e6c287d95c4b5d9e7f67939ad7a59b5ef7c7efb6012d3fc69bff",
        "bytes": 4695,
        "tokens": 1642,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 2,
    "ids": [
      "S06B007",
      "S08B006"
    ],
    "accessible": {
      "ids": [],
      "count": 0,
      "denominator": 2,
      "fraction": 0
    },
    "hits": {
      "ids": [],
      "count": 0,
      "denominator": 2,
      "fraction": 0
    },
    "accessibleRecall": null
  },
  "selectedBlockOrder": [
    "S01B001",
    "S01B010",
    "S01B014",
    "S01B015",
    "S01B016",
    "S01B023",
    "S02B061",
    "S07B001",
    "S08B001",
    "S08B002"
  ],
  "groupedBlockOrder": [
    "S01B001",
    "S01B010",
    "S01B014",
    "S01B015",
    "S01B016",
    "S01B023",
    "S02B061",
    "S07B001",
    "S08B001",
    "S08B002"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
