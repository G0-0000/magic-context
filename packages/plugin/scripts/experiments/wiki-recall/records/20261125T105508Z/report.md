# q01（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T105508Z",
  "queryId": "q01",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 31884,
      "completionTokens": 25,
      "totalTokens": 31909
    },
    "block": {
      "promptTokens": 5258,
      "completionTokens": 130,
      "totalTokens": 5388
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S01B008",
      "S01B009",
      "S01B010",
      "S01B011",
      "S02B001",
      "S02B018",
      "S03B001",
      "S03B002",
      "S03B007",
      "S03B008",
      "S03B009",
      "S03B010",
      "S03B011",
      "S03B012",
      "S04B001",
      "S04B002",
      "S04B003",
      "S05B001",
      "S05B002",
      "S05B003",
      "S05B004",
      "S05B005",
      "S05B006",
      "S05B007",
      "S05B008",
      "S06B001",
      "S07B001",
      "S07B002",
      "S08B001",
      "S08B002",
      "S08B003",
      "S09B001",
      "S09B002",
      "S10B001",
      "S10B002",
      "S10B003",
      "S10B004",
      "S10B005",
      "S11B001",
      "S11B002",
      "S11B003",
      "S11B004",
      "S12B001",
      "S12B002",
      "S13B001",
      "S13B002",
      "S14B001",
      "S15B001",
      "S15B002",
      "S16B001",
      "S16B002",
      "S16B006",
      "S16B007",
      "S16B008",
      "S16B009",
      "S16B010",
      "S17B001",
      "S17B002",
      "S18B001",
      "S18B002",
      "S19B001",
      "S19B002",
      "S20B001",
      "S20B002",
      "S21B001",
      "S21B002",
      "S22B001",
      "S22B002",
      "S23B001",
      "S23B002",
      "S24B001",
      "S24B002",
      "S25B001",
      "S26B001",
      "S26B002",
      "S27B001",
      "S28B001",
      "S28B002",
      "S28B003",
      "S29B001",
      "S29B002",
      "S30B001",
      "S30B002"
    ],
    "count": 84,
    "sha256": "e06d0f6ca2675b3b46f85e7f16cb653696cd5e8d25d2a6ac4f115e5a3f72977a",
    "preambleCount": 65,
    "fineContainedCount": 19,
    "perSource": [
      {
        "source": "agent/kimi/00-kimi-code-overview.md",
        "count": 5
      },
      {
        "source": "agent/kimi/01-cli-getting-started.md",
        "count": 2
      },
      {
        "source": "agent/kimi/02-cli-migration.md",
        "count": 8
      },
      {
        "source": "agent/kimi/03-cli-ides.md",
        "count": 3
      },
      {
        "source": "agent/kimi/04-cli-sessions.md",
        "count": 8
      },
      {
        "source": "agent/kimi/05-cli-interaction.md",
        "count": 1
      },
      {
        "source": "agent/kimi/06-cli-providers.md",
        "count": 2
      },
      {
        "source": "agent/kimi/07-cli-config-files.md",
        "count": 3
      },
      {
        "source": "agent/kimi/08-cli-env-vars.md",
        "count": 2
      },
      {
        "source": "agent/kimi/09-cli-overrides.md",
        "count": 5
      },
      {
        "source": "agent/kimi/10-cli-data-locations.md",
        "count": 4
      },
      {
        "source": "agent/kimi/11-cli-kimi-command.md",
        "count": 2
      },
      {
        "source": "agent/kimi/12-cli-slash-commands.md",
        "count": 2
      },
      {
        "source": "agent/kimi/13-cli-keyboard.md",
        "count": 1
      },
      {
        "source": "agent/kimi/14-cli-tools.md",
        "count": 2
      },
      {
        "source": "agent/kimi/15-cli-mcp.md",
        "count": 7
      },
      {
        "source": "agent/kimi/16-cli-skills.md",
        "count": 2
      },
      {
        "source": "agent/kimi/17-cli-agents.md",
        "count": 2
      },
      {
        "source": "agent/kimi/18-cli-hooks.md",
        "count": 2
      },
      {
        "source": "agent/kimi/19-cli-plugins.md",
        "count": 2
      },
      {
        "source": "agent/kimi/20-cli-use-cases.md",
        "count": 2
      },
      {
        "source": "agent/kimi/21-cli-goals.md",
        "count": 2
      },
      {
        "source": "agent/kimi/22-cli-themes.md",
        "count": 2
      },
      {
        "source": "agent/kimi/23-cli-kimi-acp.md",
        "count": 2
      },
      {
        "source": "agent/kimi/24-kimi-code-models.md",
        "count": 1
      },
      {
        "source": "agent/kimi/25-kimi-code-membership.md",
        "count": 2
      },
      {
        "source": "agent/kimi/26-kimi-code-faq.md",
        "count": 1
      },
      {
        "source": "agent/kimi/27-kimi-code-error-reference.md",
        "count": 3
      },
      {
        "source": "agent/kimi/28-third-party-claude-code.md",
        "count": 2
      },
      {
        "source": "agent/kimi/29-vscode-getting-started.md",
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
        "sha256": "dcf43298b2fcc846bae7d0f93d1220e695290861244f0b9ca67a0f91d479f664",
        "bytes": 4077,
        "tokens": 1247,
        "error": null
      },
      "headers": {
        "sha256": "1c460e55d80683fb801a538823803458c4d39038259d92e33d8750d9fd4a6830",
        "bytes": 520,
        "tokens": 235,
        "error": null
      },
      "full": {
        "sha256": "774714a1d2c5adf7f97371658d72d5991b9b96074920d42886835c68811c9ae9",
        "bytes": 4593,
        "tokens": 1429,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "2c895cedb44615ee7082f44042ead9aa6ad15af807eedde3373bf5b3e7944cd4",
        "bytes": 1257,
        "tokens": 394,
        "error": null
      },
      "headers": {
        "sha256": "b999fdcd78699e0acc0138033425a7272c8e28dc0cdf80ee5d8d518ab7ef1f68",
        "bytes": 601,
        "tokens": 309,
        "error": null
      },
      "full": {
        "sha256": "1299980d9b5023f6cfc2b686483722fb66c9f9cecb911285c0ad9444cc588d4b",
        "bytes": 1852,
        "tokens": 650,
        "error": null
      }
    }
  },
  "gold": {
    "denominator": 9,
    "ids": [
      "S03B002",
      "S03B007",
      "S03B008",
      "S03B009",
      "S03B010",
      "S03B011",
      "S03B012",
      "S05B002",
      "S16B006"
    ],
    "accessible": {
      "ids": [
        "S03B002",
        "S03B007",
        "S03B008",
        "S03B009",
        "S03B010",
        "S03B011",
        "S03B012",
        "S05B002",
        "S16B006"
      ],
      "count": 9,
      "denominator": 9,
      "fraction": 1
    },
    "hits": {
      "ids": [
        "S03B007",
        "S03B008",
        "S03B009",
        "S03B010",
        "S03B011",
        "S03B012",
        "S05B002",
        "S16B006"
      ],
      "count": 8,
      "denominator": 9,
      "fraction": 0.8888888888888888
    },
    "accessibleRecall": 0.8888888888888888
  },
  "selectedBlockOrder": [
    "S03B007",
    "S03B008",
    "S03B009",
    "S03B010",
    "S03B011",
    "S03B012",
    "S05B002",
    "S05B003",
    "S16B006"
  ],
  "groupedBlockOrder": [
    "S03B007",
    "S03B008",
    "S03B009",
    "S03B010",
    "S03B011",
    "S03B012",
    "S05B002",
    "S05B003",
    "S16B006"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
