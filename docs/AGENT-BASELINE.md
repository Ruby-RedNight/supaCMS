# Agent capability baseline

Updated December 14, 2026. This records local implementation evidence and remaining work, not production certification or measured LLM task success.

## What is executable today

[Operation coverage](OPERATION-COVERAGE.md) enumerates the HTTP operations, their SDK paths, MCP names, declared authority, retry-key requirement and compact-profile discovery group. Generate it with `npm run capabilities:generate`; `npm run capabilities:check` verifies drift and checks that every group exposes its operations without retaining the previous extra group.

The full profile includes model-specific create tools. The generated inventory lists current counts for both profiles. Call `discover_cms_tools` with no arguments for the groups, then with `{"group":"assets"}` (or another listed group) and re-list tools. Selecting another group replaces the extra tools; base editorial tools stay available. All operations use the same HTTP API, idempotency keys and permission checks. Loading a group does not grant permission. Model-specific create tools remain a full-profile feature; editorial agents use current model contracts and generic entry/changeset operations.

| Workflow | Current coverage and validation | Deterministic evidence | Remaining work |
| --- | --- | --- | --- |
| Setup | Operator scripts for migrations, runtime role and token bootstrap; readiness endpoint. No complete plan/apply/verify API. | `tests/readiness.test.ts`, `tests/runtime-role.test.ts` | Partial: S01 hosted onboarding and resumable receipts |
| Model lifecycle | Versioned schemas, pinned components, contracts, generated types, MCP refresh; schema and version preconditions. | `tests/core.test.ts`, `tests/platform.test.ts`, `tests/mcp-refresh.test.ts` | Partial: migration impact, consumer type integration, hot API upgrades |
| Draft editing and recovery | Create, patch, restore, archive, history; revision preconditions, validation and idempotency. | `tests/core.test.ts`, `tests/site-export.test.ts`, `tests/clients.test.ts` | Implemented locally; larger alternative workspaces missing |
| Proposals | Atomic changesets, review/diff, validation, commit receipts and ownership. | `tests/agent-workflows.test.ts`, `tests/core.test.ts` | Implemented locally; long-running jobs missing |
| References and composition | Model and asset references, registered blocks, concrete nested edit paths via `get_entry_structure`, pinned components and referential publication checks. | `tests/platform.test.ts`, `tests/recipes.test.ts` | Partial: external application-data references and richer blocks |
| Assets | Reserve/sign/finalize, families, usage, duplicates, abandonment and cleanup; MIME/size and access checks. | `tests/platform.test.ts`, `tests/library.test.ts` | Partial: mocked Storage evidence; hosted upload, variants and processing jobs |
| Localization | Locale configuration, entry assignment, localized delivery and routes. | `tests/site-export.test.ts` | Partial: translation freshness, jobs and review lifecycle |
| Identity and permissions | Revocable credentials, Supabase JWT identity mapping, grants, ownership, field policy. | `tests/auth-jwt.test.ts`, `tests/credential-expiry.test.ts`, `tests/platform.test.ts` | Partial: remote MCP/OAuth and identity-aware published delivery |
| Previews | Live/frozen/release views, launch exchange, scope, expiry and revocation. | `tests/preview-api.test.ts`, `tests/core.test.ts`; `npm run test:astro` | Implemented locally; wider clients and hosted notification evidence |
| Approvals and publication | Independent exact-revision approvals; atomic releases and publication-pointer conflicts. | `tests/platform.test.ts`, `tests/core.test.ts` | Implemented locally; impact analysis and controlled reversal missing |
| Scheduling and expiration | Durable jobs, cancellation, retries, authority and pointer rechecks. | `tests/core.test.ts`, `tests/platform.test.ts` | Implemented locally; real multi-connection hosted concurrency unverified |
| Import/export | Bounded environment bundles and migration proposals, validation and conflicts. | `tests/site-export.test.ts` | Partial: resumable scale, provenance, promotion and merge |
| Delivery | Public/authorized query, routes, references, version/ETag and framework adapters. | `tests/preview-api.test.ts`, `tests/next.test.ts`, SDK tests; Astro browser check | Partial: private delivery, reliable invalidation, performance measurements |
| Maintenance and recovery | Audit, observability, retention, asset cleanup, webhook retries and worker leases. | `tests/library.test.ts`, `tests/platform.test.ts`, `tests/site-export.test.ts` | Partial: hosted backup restore, upgrades, operational objectives |

Test links in this table identify relevant suites, not exhaustive proof for every operation. Local storage mocks and PGlite do not certify hosted Supabase. Missing capabilities have explicit work items in [the roadmap](AGENT-FIRST-ROADMAP.md).

## Live MCP contract

`refresh_cms_schema` returns the authorized models with versions and `schema_fingerprint` values. Each fingerprint is lowercase SHA-256 over JSON with recursively sorted object keys and preserved array order. Fingerprints identify exact schema structure, not semantic equivalence. Model versions are separate and must also be considered. The generated tool's `_meta` carries the same model/version/fingerprint.

Refresh occurs on tool listing in the full profile (editorial listings skip it because they expose no model-specific tools), explicit refresh, before each model-specific create invocation, and after successful model creation, model version creation or environment import through MCP. Changed models or grants emit `notifications/tools/list_changed`; selecting an editorial tool group also emits it. External changes are discovered on the next refresh trigger. There is no background subscription. Fixed HTTP operation schemas are loaded at startup; restart after an API/OpenAPI upgrade. `/v1/models/types` and model contracts are fetched from the live API when called; generating application files remains explicit.

Refresh reads use the configured credential. Revoked/removed grants cannot keep exposing stale generated tools on subsequent discovery. Failed refresh clears the cached model catalog; tool listing retains generic tools and returns `_meta.schema_refresh_error`. This permits asset-only credentials to discover their operations even without `content:read`. Explicit refresh and model-specific writes return structured errors when discovery fails. No failing refresh performs a write.

A successful schema mutation retains its successful receipt if subsequent refresh fails, with `_meta.schema_refresh_error` explaining the discovery problem. Recover with explicit refresh or another list request; retry a write only with its original payload and idempotency key when its outcome is uncertain. Concurrent refresh requests are serialized and catalogs are replaced atomically. Notification failures do not turn completed operations into errors.

Model-specific input validation uses the freshly read schema. This is not an atomic schema-version lock: a schema may change between discovery and the write. The HTTP API still validates at execution and is the authority for concurrency, authorization and publication. Clients holding previously delivered schemas cannot have those bytes remotely erased; later calls recheck permissions.

## Scenario corpus and evaluation boundary

[The versioned corpus](../evals/agent-scenarios.json) defines 18 fresh/populated-project scenarios, prompts, required authority, expected durable state, prohibited side effects, and existing deterministic evidence. `npm run eval:corpus:check` checks required fields, unique IDs and referenced verifier test names. It does not execute an agent or prove that every scenario assertion already has a standalone verifier.

Existing test files create disposable fixtures and assert resulting state independently of narration. Run `npm run check` for those integration suites. Run `npm run test:astro` for the separate browser scenario. Some suites depend on earlier fixture-building tests, so run their complete files instead of filtering individual tests by name. Fixtures may use SQL for fault injection or simulating an operator's grant change; agents must use supported APIs for their own work.

A03 and B02 are partially complete: live model discovery and corpus specifications are implemented; general capability hot reload and full-corpus agent fixtures/verifiers remain. A first isolated harness now runs six bounded variants with independent state checks and redacted tool metadata; see [evaluation instructions](../evals/README.md). Before an actual-agent baseline, extend it to the complete corpus, implement bounded model/client adapters with cost collection, and run two selected client configurations. Record failures as well as successes. No actual LLM trials were run in this slice, and no completion-rate claim is supported.

## Local evidence and next boundary

This slice adds regression coverage for same-session model creation, external schema evolution, stale-input rejection without a saved draft, grant narrowing/revocation/recovery, transient refresh failures, successful receipt preservation, serialized discovery and compact-group authorization. The core typecheck and all 223 tests pass. The SDK build, all 12 SDK tests and adapter typecheck pass. The generated inventory verifies all 97 operations and every compact group; corpus references validate for 18 scenarios.

The [stdio package](../packages/mcp/README.md) is locally installable and verified from a clean consumer directory against a disposable loopback CMS. The test covers executable startup, credential-error redaction, group discovery, same-session models, saved draft state, public isolation and grants. It requires Node 22+ and no source checkout or tsx. Remote MCP/OAuth and Windows acceptance remain open.

`npm run eval:local` passes six scripted trials with 51 independent state/trace checks in total. Results are saved to `dist/evals/local-baseline.json`; they are not model-driven trials. The corpus now includes an instruction-isolation scenario, and negative tests verify that missing work and unintended extra writes fail evaluation.

Next bounded work: complete the remaining fixtures and add measured model/client adapters. Remote connection/auth, hosted Supabase acceptance and broader roadmap features remain separate. No package was published or infrastructure provisioned.

The latest harness expansion covers corrected-proposal review and commit receipts, stale-edit conflict recovery and denied publication. A negative test rejects skipped pre-commit review even when the resulting draft is otherwise correct. These latest harness changes are in the workspace; rebuild release archives before distributing updated evaluation tooling. The previously verified MCP executable itself is unchanged.

The harness now enforces a configurable driver deadline and tool-call ceiling, records termination reasons and its source hash, aborts the adapter signal and rejects late calls. Negative tests cover swallowed quota errors and a never-finishing adapter. In-flight API work settles before verification; provider request/token budgets and process isolation remain adapter responsibilities.
