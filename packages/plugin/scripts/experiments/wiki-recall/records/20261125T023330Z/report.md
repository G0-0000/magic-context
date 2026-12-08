# mc02（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T023330Z",
  "queryId": "mc02",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 31000,
      "completionTokens": 633,
      "totalTokens": 31633
    },
    "block": {
      "promptTokens": 4045,
      "completionTokens": 48,
      "totalTokens": 4093
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B002",
      "S01B003",
      "S01B004",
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
    "count": 38,
    "sha256": "4c9b2891d258b2aff2a29fc0061bad4c81d85040d8d63b0b7edac94e97f1ab26",
    "preambleCount": 20,
    "fineContainedCount": 18,
    "perSource": [
      {
        "source": "agent/magic-context/classify-memories-status.md",
        "count": 4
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
        "sha256": "ba498e360f8cb0e843af51c512ed68dbdf06d8a405e54ef5bc51c2b631c586f0",
        "bytes": 4387,
        "tokens": 1450,
        "error": null
      },
      "headers": {
        "sha256": "cb1d7ffb02a450ccaf80f5b878ac1f11b4a68fba8611af2dfca22d08ce6033ef",
        "bytes": 220,
        "tokens": 116,
        "error": null
      },
      "full": {
        "sha256": "1495d917cc5888741340f1eaa5c9ee92b6fac33ab2a6161851f1ace40dcc12ab",
        "bytes": 4608,
        "tokens": 1513,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "3e594b3a061207a552dd2de4a35dda7201598795965065ed5325aaaffa229584",
        "bytes": 1777,
        "tokens": 659,
        "error": null
      },
      "headers": {
        "sha256": "355bdcc84d4e02a9e1612dda9dd51b5059b3b121491f466e3ae1225d65a5cd90",
        "bytes": 425,
        "tokens": 179,
        "error": null
      },
      "full": {
        "sha256": "4f0f66361680fbecf2ff63ff130d09d5aa855978604472570ed4c2bbe4122695",
        "bytes": 2203,
        "tokens": 785,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 2,
    "ids": [
      "S02B061",
      "S07B001"
    ],
    "accessible": {
      "ids": [
        "S02B061",
        "S07B001"
      ],
      "count": 2,
      "denominator": 2,
      "fraction": 1
    },
    "hits": {
      "ids": [
        "S02B061",
        "S07B001"
      ],
      "count": 2,
      "denominator": 2,
      "fraction": 1
    },
    "accessibleRecall": 1
  },
  "selectedBlockOrder": [
    "S02B061",
    "S07B001"
  ],
  "groupedBlockOrder": [
    "S02B061",
    "S07B001"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
