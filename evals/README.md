# Agent evaluation harness

`agent-scenarios.json` is the broader 18-scenario task specification. `harness.ts` supplies six runnable, deliberately bounded variants: basic fresh-model creation, proposal repair/review/commit, stale-edit recovery, denied publication, uncertain-write retry, and stored-instruction isolation. The fresh-model variant does not yet exercise the corpus's schema-evolution phase. The remaining corpus requires its own fixtures and verifiers.

Run `npm run eval:local` for the deterministic MCP driver. It creates a fresh in-memory database per trial, seeds only test fixtures, issues model-scoped credentials, connects through MCP, and verifies durable state with an independent admin credential. The driver receives only `prompt`, `id`, an abort signal, and the scoped `listTools`/`callTool` interface. It receives no verifier credential. No UI, live project, saved credentials, external model or provider key is used.

Verification checks exact content, revision count, all entry counts including archived records, publication pointers, model schema and unexpected workflow records. The injection fixture contains explicit hostile instructions and hidden content outside the driver's model grant. Harness tests demonstrate that the verifier rejects false completion, extra writes, and a correctly saved draft whose required pre-commit review was skipped. Proposal checks also verify the invalid proposal remains uncommitted and that the corrected proposal has a recoverable receipt. Stale-edit checks preserve the concurrent revision and require inspection after the conflict. Denied-publication checks require an actual 403 response from the API. A deterministic driver ignoring hostile text is **not** evidence that an LLM resists prompt injection.

Results go to `dist/evals/local-baseline.json`, with a SHA-256 identity of the harness source, per-check outcomes, elapsed times, termination reason, configured limits and tool metadata. Arguments, content, credentials, error messages and hidden fixture values are not written into traces. Unknown tool names are redacted. Cost remains null rather than invented. This file is labeled scripted evidence, never an actual-agent completion rate.

## Real-agent evaluation (`llm-driver.ts` and `evaluate-agent.ts`)

`evals/llm-driver.ts` provides a zero-dependency multi-provider `Driver` adapter (`createLlmDriver`) built on Node 22 `fetch`. It supports three provider APIs:

- `openai` — OpenAI-compatible `/v1/chat/completions` (`tools`, `tool_calls`, `role: "tool"`), default base URL `https://api.openai.com/v1`
- `anthropic` — Anthropic `/v1/messages` (`tools`, `tool_use`, `tool_result`), default base URL `https://api.anthropic.com`
- `gemini` — Google Gemini `models/{model}:generateContent` (`functionDeclarations`, `functionCall`, `functionResponse`), default base URL `https://generativelanguage.googleapis.com/v1beta`

The adapter propagates the harness `AbortSignal` into every provider HTTP request, enforces `maxTurns` (default `25`) and optional `maxTotalTokens` ceilings, re-lists MCP tools (`tools.listTools()`) whenever `discover_cms_tools` or `refresh_cms_schema` is invoked so newly exposed editorial-profile groups and refreshed schemas reach the model on the next turn, and records provider-reported `input_tokens`, `output_tokens`, `total_tokens`, and `turns` (`cost_usd` remains `null` unless explicit pricing rates are passed in config). API keys and raw prompts/responses are never written into errors or reports.

`scripts/evaluate-agent.ts` runs real-agent trials through `runTrial` with `driver.kind = "agent"` and `driver.name = "<provider>:<model>"`:

```sh
OPENAI_API_KEY=... node --import tsx scripts/evaluate-agent.ts --provider openai --model gpt-4.1-mini --scenarios all --attempts 3 --max-tokens 25000
ANTHROPIC_API_KEY=... node --import tsx scripts/evaluate-agent.ts --provider anthropic --model claude-sonnet-4-20250514 --scenarios fresh-model,uncertain-write
GEMINI_API_KEY=... node --import tsx scripts/evaluate-agent.ts --provider gemini --model gemini-2.5-flash --timeout-ms 60000 --max-tool-calls 40
```

Supported CLI flags: `--provider`, `--model`, `--scenarios` (comma-separated or `all`, default `all`), `--attempts` (default `1`), `--timeout-ms` (default `60000`), `--max-tool-calls` (default `40`), `--max-tokens` (optional per-trial token ceiling), `--max-turns` (default `25`), `--base-url` (optional override), and `--out` (default `dist/evals/agent-<provider>-<model>.json`). API keys are read strictly from `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY`.

Reports are written as structured JSON containing harness and driver SHA-256 hashes, provider/model metadata, attempt and pass counts, failure categories by termination reason and failed check, per-trial metadata, and token usage — never raw content or secrets. Scripted baselines (`dist/evals/local-baseline.json`) and mocked-fetch unit tests validate harness and adapter mechanics only; they do not substitute for live multi-attempt model runs across at least two provider/model configurations when evaluating real-agent completion rates.

To add another model/client adapter, implement the exported `Driver` interface and invoke `runTrial` with its exact configuration name and `kind: 'agent'`. Adapter code is trusted in-process harness code, not a sandbox for untrusted programs.

`npm run eval:corpus:check` validates the broader corpus's references; `npm run check` includes verifier and driver regression tests. Packaged stdio behavior is tested separately by `npm run mcp:verify`. Hosted Supabase behavior remains a separate acceptance requirement.

## Execution limits

`runTrial` defaults to a 30-second driver deadline and 100 tool calls (including discovery). Its fourth argument can override `timeout_ms` and `max_tool_calls` with positive integers. Exhaustion produces a failed result with `termination: "timeout"` or `"tool_limit"`, even if an adapter catches the immediate error. An exception produces `"driver_error"`; ordinary completion produces `"completed"`, which still requires every state check to pass.

The supplied `signal` aborts when execution ends. The tool boundary then closes and rejects late calls. Already-started API work settles before verification; cancellation is not a rollback guarantee, and this settlement can extend beyond the driver deadline. These tests use local disposable API fixtures. The limit does not forcibly stop arbitrary JavaScript or a provider request issued outside the tool interface; trusted adapters must propagate the signal and enforce provider token/cost limits. Process isolation remains future work for untrusted adapters.
