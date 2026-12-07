# Supa CMS: historical headless feature audit

> Historical design inventory. Several gaps below have since shipped, including SDK packaging, release readiness, preview adapters, the dock and Astro example. Use [current capabilities](docs/CAPABILITIES.md) and the [launch plan](docs/LAUNCH.md) for present release decisions.

Audited September 9, 2026. Scope: the current core source, API contract, migrations, SDK/MCP, tests, operational scripts, and integration documentation. This is a source-level product audit, not a fresh hosted load test or external security assessment. No live content or deployment was changed. `npm run check` passed TypeScript and all 193 tests.

## Assessment

**Current scope, updated after discussion:** Keep the next phase simple. Prioritize predictable API behavior and easy preview integration, then build the better example application and frontend preview tool. Defer intelligence features: automatic conflict repair, translation intelligence, smart suggestions, and agent benchmarking. Existing SDK/MCP access remains an integration surface, not a reason to build an intelligence layer. The broader opportunities below are an audit inventory, not an implementation commitment; this scope and the revised sequence take precedence.

**API phase implemented:** Preview-bound SDK reads, target discovery, context inspection, server cookie entry/exit, bounded watched-entry invalidation with retry/abort, consistent preview errors and response metadata, compact MCP preview operations, read-only release readiness, transactional public versioning, and separate delivery/preview/management rate budgets. OpenAPI and SDK types were regenerated; TypeScript and all 203 tests pass, including runtime-role publication and counter access. See [PREVIEW-API.md](PREVIEW-API.md) for integration and migration 008 instructions. This records source implementation and local verification; the running deployment was not migrated or restarted. The example app and frontend preview tool remain the next phase.

The next step is to make the existing headless workflow easier to adopt, more predictable to operate, and more effective for agents. The core already includes immutable revisions, atomic changesets and releases, previews, schedules and expiration, independent approval, references and redirects, structured queries, rich text, localization, JWT mapping, model/field/ownership permissions, asset workflows, signed webhooks, SDK/MCP, and schema-derived contracts. These should not be proposed again as missing features.

Priority means recommended implementation order, not a claim of a production incident. All proposed endpoint names below are illustrative.

## 1. Release readiness and impact analysis — first product priority

Deployment follow-up: the user subsequently authorized restart. Migration 008 and grants are now applied to the real local Supabase stack, the upgraded services are running, and the private hosted website was reconnected and verified. See `DOGFOOD.md` for the operational record and [PREVIEW-TOOL-PLAN.md](PREVIEW-TOOL-PLAN.md) for the proposed frontend phase.

**Current:** Changeset review checks draft schemas, reference validity, and revision preconditions. Publication separately checks approvals, publication pointers, and publication dependencies. Trusted hooks run on save; proposal validation does not execute them. Release previews freeze a baseline, but unrelated publications can change before the release goes live.

**Gap:** There is no consolidated answer to “Can this exact release go live, what blocks it, and what else will change?” A valid proposal is not a publication-readiness result.

**Build:** A read-only release review API returning all current blockers, selected revision diffs against live content, missing public dependencies, affected routes, approval status, timing constraints, and baseline drift. Add a hook-aware draft preparation/review path so the reviewed output matches normalization at commit. Start with existing deterministic checks; make optional content-quality rules separate warnings or explicit publication policy.

**Done when:** An agent can diagnose a blocked linked release without attempting publication; normalization is visible before acceptance; permission filtering applies to the report; publication still rechecks every precondition atomically. A passing report is evidence at a point in time, never a bypass token.

Evidence: `src/agent-workflows.ts`, `src/workflows.ts`, `src/hooks.ts`, `src/structure.ts`.

## 2. Installable SDK, CLI, and complete agent workflows — first adoption priority

**Current:** The typed client and stdio MCP server work from this repository. The package is private and has no distribution configuration. The compact editorial MCP catalog includes publishing but omits approval and scheduling endpoints. Model contracts are discovered at startup; the editorial profile excludes generated model creation tools. The agent context remains a useful discovery route.

**Build:** Versioned distributable SDK/MCP packages and a small CLI for init, schema pull/push/diff, type generation, proposal review, release readiness, and status. Complete the compact MCP workflow with appropriately scoped approval/scheduling/status capabilities and schema refresh. Provide a minimal framework-neutral server preview adapter and a tested example consumer.

**Done when:** A developer can connect a clean project without copying source; an authorized agent can complete an approval-required or scheduled release through the documented tool profile. Keep publication an explicit action.

Evidence: `package.json`, `src/sdk.ts`, `src/mcp.ts`, `scripts/mcp.ts`, `src/model-contracts.ts`.

## 3. Delivery scaling and isolation — first engineering priority

**Current:** Conditional GETs compute ETags after executing the request. The publication fingerprint reads and hashes every published pointer. Polling defaults to every two seconds. All `/v1/` requests share one PostgreSQL-backed rate bucket, defaulting to 600/minute. Queries always compute total count and expand references through repeated reads.

**Gap:** Existing query limits constrain request complexity, but do not establish throughput at realistic content volumes. Twenty clients polling every two seconds alone generate approximately 600 requests/minute, consuming the default project budget before content fetches or editing.

**Build:** A transactionally updated publication version, separate delivery/management budgets, appropriate per-client protection, batched expansion, optional totals, and representative query/load benchmarks. Introduce cacheable delivery queries or persisted query identifiers with publication-aware invalidation. Preserve preview isolation and define expiration behavior explicitly before increasing cache lifetimes.

**Done when:** Agreed throughput and p95 targets pass on real PostgreSQL with representative datasets; delivery traffic does not exhaust editorial capacity; version checks avoid scanning all published entries; publication/expiration freshness is measured.

Evidence: `src/app.ts`, `src/operations.ts`, `src/query.ts`, `src/sdk.ts`. These are code-derived scaling risks, not measured production failures.

## 4. Schema evolution and environment promotion — next platform capability

**Current:** Immutable schema versions and migration proposals exist. Migration proposals patch at most 50 explicit revisions. Environment bundles contain at most 50 current drafts and resolved schemas; imports reject schema differences. They omit asset bytes, locale assignments, histories, schedules, and publication state.

**Build:** Schema compatibility reports showing affected entries; resumable migration jobs with dry runs and receipts; dependency-aware promotion plans covering models, components, content, locale relationships, and assets. Start with two separately deployed environments and explicit source/destination configuration. Add checksums and source revision provenance. Do not copy credentials or active schedules by default.

**Done when:** A linked, localized, asset-backed feature can move from staging to production with a reviewable diff, deterministic conflict handling, and a separate release. Interrupted large migrations resume without duplicate writes.

Evidence: `src/lifecycle.ts`, `src/portability.ts`, `API-EXPANSION.md`.

## 5. Conflict repair and release rollback proposals — next agent differentiator

**Current:** Optimistic revision checks prevent overwrites. Conflicts tell clients to refetch and propose again. Array diffs replace the whole array, although patches support stable keyed items. Historical revisions and restoration exist.

**Build:** Three-way comparison of original, proposed, and current data; field/key-level conflict reports; a new proposal for non-overlapping edits; and compensating release proposals that restore previous publication pointers safely. Preserve immutable proposals and approvals rather than silently rebasing them.

**Done when:** Two independent edits can be reconciled without losing either; overlapping edits require an explicit decision; rollback refuses to overwrite intervening publications and still respects references and approval policy.

Evidence: `src/workflows.ts`, `src/patch.ts`, `src/content.ts`.

## 6. Rich-content and translation completeness — next editorial capability

**Current:** Rich text supports text blocks, spans, marks, and links. Reusable structured components already work elsewhere in model schemas. Rich text does not support arbitrary embedded or inline objects. Translation groups and fallback exist, but internal links stay tied to explicit entry IDs.

**Build:** Validated embedded image, code, callout, and reusable-content blocks with asset/reference tracking and renderer contracts. Add translation coverage, source-revision provenance, stale-translation reports, and an explicit locale-aware link-resolution option.

**Done when:** Rich documents remain structured, portable, patchable, and reference-safe; an agent can identify translations made stale by a source edit; locale-link behavior is predictable in public and frozen preview reads.

Evidence: `src/richtext.ts`, `src/structure.ts`, `src/query.ts`, `src/lifecycle.ts`.

## 7. Headless review collaboration — when multiple editors need it

**Current:** Independent release approval is implemented, but there is no general review-request, assignment, discussion, rejection-reason, or multi-stage workflow model. Release listing currently requires admin.

**Build:** Minimal review request/status APIs, comments attached to exact revisions or stable field paths, reviewer assignments, rejection reasons, and scoped release discovery. Add configurable approval stages only after the simpler workflow is exercised.

**Done when:** An agent can submit work for review and resume after a decision without external knowledge of release IDs or administrative access. Comments alone must never grant publication authority.

Evidence: `src/access.ts`, `src/platform-routes.ts`, `src/lifecycle.ts`.

## 8. Operational lifecycle and measured agent reliability — release gate

**Current:** Durable workers, retryable webhooks, request IDs, credential expiration, maintenance endpoints, and basic counters exist. The dogfood documentation describes a real local Supabase stack behind a temporary gateway tunnel. A hosted verification script exercises eight concurrent writes and twenty reads. The agent task set has five scenarios, but no model evaluation runner or reported model results.

**Build:** Stable API/worker hosting; dependency readiness and worker heartbeats; aggregated latency/error/queue-age metrics; webhook subscription editing and signing-secret rotation; explicit retention execution; database-plus-Storage restore drills. Expand staging coverage to real Auth, Storage, webhook receivers, worker interruption, and concurrent publication. Add a repeatable agent evaluation runner covering interruptions, schema drift, approval, prompt injection in content, and scope boundaries.

**Done when:** A disposable environment can be restored and verified; failed or stalled jobs are detectable; representative agents have measured completion, tool-call, and unintended-publication results. Local protocol tests remain distinct from hosted verification and actual model benchmarks.

Evidence: `src/operations.ts`, `src/webhooks.ts`, `scripts/verify-hosted.ts`, `scripts/verify-dogfood.ts`, `DOGFOOD.md`, `evals/agent-tasks.json`.

## Preview API ergonomics — first-phase priority added September 9

Product direction: strengthen the headless API first, then build a better example application and a simple frontend preview tool. Its interface is intentionally undecided. The API should support that exploration without requiring a particular framework, visual editor, or layout.

Existing primitives already include live root-draft previews, frozen release snapshots, one-use launch-code exchange, scoped query/route/asset reads, expiration and revocation. The missing work is to make these primitives feel like one coherent integration.

### A. One preview context throughout the consumer

Provide a preview-bound SDK client with the same get/query/resolve/asset methods as public delivery. Bind perspective once on the application server instead of selecting preview endpoints and passing credentials at each call. Never silently fall back to published content on preview failure. Add context inspection returning the root, release, mode, expiry, locale where applicable, and an opaque state/version identifier, without exposing inaccessible manifest entries.

Acceptance: the same rendering data loader works for public content and previews; related content, routes and asset access consistently use the selected perspective. The server retains credentials and passes only appropriate content and display metadata to the browser.

### B. Straightforward target discovery and launch

Add permitted target discovery, target maintenance, and a launch response that includes enough information to reach the intended page after exchange. Resolve the destination route through the preview perspective, including a draft-only route. Keep target origins registered; accept only validated application-relative destinations. Define an explicit fallback for entries without routes.

Current launch codes expire in 60 seconds and can be consumed once. Preserve that exchange boundary, but add authorized reissue/reopen behavior so a consumed or expired launch can be recovered without guessing what happened. Reissuing a launch must not silently replace an existing viewer's credential or change a frozen snapshot. Longer-lived share links, if needed later, require their own explicit capability and recipient semantics; they are not simply longer-lived exchange codes.

Acceptance: an agent can discover a target and return a useful launch link; the app can exchange, redirect, reopen through an authorized flow, and exit preview without custom CMS knowledge scattered throughout it.

### C. Explicit content selection and coherent live reads

Today live preview overlays one root draft on published content; a release supplies a frozen multi-entry selection. Add a bounded explicit multi-entry draft selection for previewing related unpublished work without first publishing it. Report missing dependencies and offer a proposed selection; never automatically reveal all project drafts.

Define an inexpensive way to capture a live selection as a short-lived immutable read view so one page's multiple requests see consistent revisions. Freeze for review should produce a new snapshot with a new identity and leave the original live session intact. Do not suggest that a snapshot pins frontend code or external data.

Acceptance: a draft page and draft author can be previewed together with explicit scope; parallel reads render a consistent view; later edits do not change a frozen review snapshot.

### D. Preview-specific invalidation

Add a scoped preview version endpoint and SDK subscription helper that notices visible draft changes. The current public content-version subscription only tracks published pointers and cannot drive live draft refresh. Start with efficient polling and reconnect/backoff; leave a streaming transport as an interchangeable future option. Do not hash the entire project on each poll or notify viewers about inaccessible changes. Snapshot content stays stable; expiration and revocation still terminate access.

Acceptance: saving a selected draft prompts a live consumer to refetch, unrelated private drafts do not cause observable invalidations, and frozen review content remains unchanged.

### E. Consistent diagnostics and content provenance

Standardize preview metadata across single-entry, query, resolved-route and included-reference responses. Expose permitted entry/revision identifiers and field source paths so a future frontend can identify what content it rendered. Do not couple this to DOM attributes or require an overlay library. Return actionable session states for an authorized viewer, while keeping invalid anonymous capabilities and inaccessible entries opaque.

Acceptance: the eventual tool can show live/frozen status, highlight available source information, explain a missing dependency, and handle an expired session without receiving management credentials.

### Implementation order and example-app handoff

1. Preview context inspection, public/preview SDK parity, target discovery, and complete compact MCP preview reads (query, resolve, assets, status/revocation as authorized).
2. Scoped draft invalidation, explicit related-draft selections, coherent read views, and freeze-for-review.
3. Launch recovery, consistent diagnostics/provenance, and a framework-neutral server exchange/session adapter.
4. Build the improved example application against those public contracts. Use it to explore the small frontend preview tool rather than deciding its interface in the API design.

Test boundaries: draft route resolution, nested reference and asset visibility, grant restrictions, one-use exchange, concurrent viewers, reconnect, expiry/revocation, no public fallback, coherent multi-request reads, and frozen stability. These belong in API/SDK integration tests before frontend polish.

Evidence: `src/app.ts` preview routes, `src/api-next.ts`, `src/platform-routes.ts`, `src/sdk.ts`, `src/mcp.ts`, `src/contract.ts`.

## Recommended sequence

1. Tighten the existing API contracts and ship the minimum preview integration: preview-bound SDK reads, context/status, target discovery, consistent route/query/asset behavior, and a small server exchange/session adapter. Correct documentation alongside these changes.
2. Add efficient live-preview invalidation and clear expiration/revocation handling. Keep existing root-draft and release-snapshot modes initially; add multi-entry convenience, new read-view machinery, and launch recovery only when the example app demonstrates a need. Release readiness starts as a deterministic report of existing checks, without suggestions or scoring.
3. Fix polling/budget isolation and verify the API/SDK integration boundaries. Build the improved example application, then explore a small frontend preview tool against the same public contracts.
4. Revisit the broader audit backlog after the example application has exercised the API. Defer intelligence, automatic merging, translation analysis, model benchmarking, elaborate workflow engines, and a broad CLI/platform expansion.

Keep graphical editing, page builders, website ingestion, and presentation rendering outside this headless core. GraphQL, semantic search, multi-tenancy, and private audience delivery are possible later investments, but this audit did not find a demonstrated requirement that puts them ahead of the work above. The existing REST query API and public delivery boundary should remain clear.

## Documentation drift to correct

README sections still say JWT integration, a restricted runtime role, idempotency cleanup, and route/locale work are missing; later sections and code show these exist. The recorded test count is 191; the fresh run passed 193. README describes the showcase as a build-time snapshot, while DOGFOOD documents request-time API reads. Distinguish historical setup instructions from the current deployment path. A capability matrix generated or checked against the API contract would prevent agents and users from planning already-built features.

## External reference points

These are design references, not claims that Supa CMS needs every competitor feature. Sanity documents release preview and validation as part of release readiness: [Content Releases](https://www.sanity.io/docs/user-guides/content-releases). Contentful documents isolated environments and alias-based promotion: [Deploying changes with environment aliases](https://www.contentful.com/developers/docs/tutorials/general/deploying-changes-with-environment-aliases/). The priorities above are inferred from Supa CMS's own implementation and intended headless agent workflow.
