export const CTX_SEARCH_TOOL_NAME = "ctx_search";
export const CTX_SEARCH_DESCRIPTION = `Ask the archive a question — everything recorded in this project (memories, compacted conversation, git commits, primers, notes) plus the cross-project wiki.

How to write \`query\` (required):
ALWAYS write ONE complete natural-language question in English — even when conversing in another language — that naturally includes 2–3 exact anchor terms you expect in the answer (paths, symbols, config keys, error strings, or domain terms). NEVER pass a bare keyword list — keyword stacks degrade answer synthesis, semantic search, and reranking, whereas a question with 2–3 exact terms gives full semantic and lexical recall.
- Good: "How are retry_backoff_ms and max_retries configured for the upload client?"
  Bad:  "upload client retry backoff config"
- Good: "Why did we choose SQLite over Postgres for local storage?"
  Bad:  "SQLite Postgres storage decision"
- Good: "Where is the invoice template stored in this project?"
  Bad:  "invoice template path"
- Exception: memory IDs alone (\`#7234\`, \`12, 34\`) resolve directly.

How results work:
- Default (omit \`sources\`, \`from\`, \`to\`): returns a synthesized answer grounded in project memories (citing \`#id\`, including memories already in \`<project-memory>\`) and recent non-memory hits, with automatic fallback to \`wiki\` when the project archive has no match. Use \`ctx_memory(action="get", ids=[...])\` for exact memory wording, or \`ctx_expand\` for full conversation turns.
- \`sources: ["memory"]\` (without \`from\`/\`to\`): answers from project memories only.
- Raw ranked excerpts (filters out memories already in \`<project-memory>\` and the live tail): exclude \`"memory"\` from \`sources\` (e.g. \`["message"]\`, \`["git_commit"]\`, \`["wiki"]\`), pass \`sources: []\`, or set \`from\`/\`to\`.

Sources (omit for default):
- memory — durable project rules, decisions, config, and constraints; cited as \`#id\`
- message — raw conversation behind compacted history; hits carry ordinals for \`ctx_expand(start=N-10, end=N+5)\`
- git_commit — commit history; pair with \`message\` for regression hunts
- primer — reusable project Q&A distilled from recurring questions
- note — parked follow-ups with their recorded text
- wiki — cross-project Markdown knowledge base (hybrid lexical + semantic search; automatic fallback on default calls when project sources miss, or queried directly with \`sources: ["wiki"]\`)
Use \`from\`/\`to\` (inclusive UTC \`YYYY-MM-DD\`) to restrict raw retrieval by date.`;
export const DEFAULT_CTX_SEARCH_LIMIT = 10;
