# q01（人工待审）

```json
{
  "schemaVersion": 1,
  "runId": "20261125T022038Z",
  "queryId": "q01",
  "status": "resolved",
  "error": null,
  "generationUsage": {
    "fine": {
      "promptTokens": 30187,
      "completionTokens": 1704,
      "totalTokens": 31891
    },
    "block": {
      "promptTokens": 4809,
      "completionTokens": 141,
      "totalTokens": 4950
    }
  },
  "candidateSummary": {
    "ids": [
      "S01B001",
      "S02B001",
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
      "S12B001",
      "S12B002",
      "S12B010",
      "S12B011",
      "S12B012",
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
    "count": 81,
    "sha256": "c3c4493818b3c60399280d35eae3eb5c826d764f5de3f10722c86f9e3f453c70",
    "preambleCount": 65,
    "fineContainedCount": 16,
    "perSource": [
      {
        "source": "agent/kimi/00-kimi-code-overview.md",
        "count": 1
      },
      {
        "source": "agent/kimi/01-cli-getting-started.md",
        "count": 1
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
        "count": 3
      },
      {
        "source": "agent/kimi/11-cli-kimi-command.md",
        "count": 5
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
        "sha256": "f3e5afd0d5ba7d4815421bdf6b2d042a86de4b9f63887cf29b4316ab62ac7474",
        "bytes": 2707,
        "tokens": 874,
        "error": null
      },
      "headers": {
        "sha256": "31448064e8f53efde0af715afa59fd2574cce0a6de84061020a09b2d08c46bd6",
        "bytes": 363,
        "tokens": 187,
        "error": null
      },
      "full": {
        "sha256": "8cb2668fc09914d6ce5a3ac799f10e2ac4531da96bd970806a7d19d9adb42a82",
        "bytes": 3068,
        "tokens": 1008,
        "error": null
      }
    },
    "grouped": {
      "body": {
        "sha256": "71fc45ad72428c60260599ef42f2859ec878d8f6876708efb1911b76d3f26b70",
        "bytes": 1249,
        "tokens": 389,
        "error": null
      },
      "headers": {
        "sha256": "bc10e8cb9f319dab521dbed67bab5ded47ad319b37dad6bb050a3f67fc5120d9",
        "bytes": 815,
        "tokens": 383,
        "error": null
      },
      "full": {
        "sha256": "34776197ea0a7e8ba3ee6f2a18ee7e49a8ca6843e0008e6bc619471f06f0ae40",
        "bytes": 2057,
        "tokens": 719,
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
    "accessibleRecall": 1
  },
  "selectedBlockOrder": [
    "S03B002",
    "S03B007",
    "S03B008",
    "S03B009",
    "S03B010",
    "S03B011",
    "S03B012",
    "S05B002",
    "S16B006",
    "S12B010"
  ],
  "groupedBlockOrder": [
    "S03B002",
    "S03B007",
    "S03B008",
    "S03B009",
    "S03B010",
    "S03B011",
    "S03B012",
    "S05B002",
    "S16B006",
    "S12B010"
  ],
  "groupedBodyVerifiedAgainstSources": true,
  "bodyEncoding": "Source physical lines joined with LF; raw-byte spans and line-ending differences are checked separately in each stored slice."
}
```
