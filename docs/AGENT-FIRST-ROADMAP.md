# Agent-first Supabase CMS roadmap

> Historical planning and verification notes. For 1.1.0, see the [current capabilities](CAPABILITIES.md), [release notes](../CHANGELOG.md) and [Studio walkthrough](STUDIO.md).

Created September 18, 2026. Status: first local implementation slice completed; see [baseline and evidence](AGENT-BASELINE.md). Broader milestone gates remain open.

## Product objective

Make supaCMS the leading agent-first, headless CMS for Supabase: an agent can connect to a project, discover its capabilities, model and manage content, inspect impact, preview exact revisions, obtain authorized approval, publish, and verify the outcome through supported interfaces.

The future UI is another client of those interfaces. No CMS workflow may depend on clicking a dashboard, reading undocumented source, or running ad hoc SQL. Infrastructure setup may require an authorized operator or provider authentication, but must have a documented, automatable path. Agents receive the authority of their credentials; creating another agent does not satisfy independent approval requirements.

“Leading” is an objective, not a current claim. We will support it with measured agent outcomes, production evidence, and adoption. This roadmap extends the existing implementation rather than replacing the revision, changeset, release, and preview foundations.

## Scope and decisions

Working defaults for implementation:

- One independently deployed CMS per Supabase project initially. Add multiple sites/content spaces only with explicit requirements and isolation tests; shared multi-tenant hosting is a separate product decision.
- Keep the CMS framework-neutral. Astro, Next, other clients, and the future UI use the same contracts and authorization rules.
- Keep immutable revisions, explicit draft/public separation, exact-revision publication, optimistic concurrency, idempotency, and independent release approvals.
- Keep internal CMS tables private. Add authorized delivery and application-data relationships through explicit interfaces. Do not expose raw revision tables through PostgREST or reinterpret a service-role connection as end-user RLS.
- Preserve public delivery for intentionally public collections. Private or member-only delivery requires a separate, explicit policy and migration design.
- Use Supabase Auth, Storage, PostgreSQL, and Realtime where they fit. Reuse existing durable workers/outboxes before selecting additional infrastructure.
- An agent can perform every authorized CMS operation, including approval when its principal has the independent authority required by policy. Human consent or provider login can establish that authority; no tool may silently elevate it.
- No forced UI, proprietary agent runtime, mandatory model vendor, or mandatory semantic-search service.
- Make additions backward compatible where feasible. Publish migration and SDK compatibility notes for any contract change.

Product work proceeds locally without waiting for branding, hosting, or UI decisions. License/copyright, public repository and distribution destinations, hosted project/region, costs, domains, and external OAuth registration must be resolved before the corresponding public or paid action. See [Launch plan](LAUNCH.md).

## Baseline: preserve and extend

| Area | Implemented foundation | Work to complete or extend |
| --- | --- | --- |
| Modeling | Versioned JSON Schema, pinned components, references, keyed arrays, model contracts and TypeScript generation | Client-specific type integration, schema refresh, migration impact and richer content structures |
| Editing | Immutable revisions, precise patches, transactional changesets, validation, diffs, conflict checks | Long-running operations, reusable agent workflows, alternative working versions |
| Publication | Exact-revision releases, independent approvals, readiness, scheduling and expiration | Richer impact reports, controlled reversal, environment promotion |
| Preview | Scoped live/frozen views, release manifests, one-use launch, cookies, revocation, dock and source inspection | Wider client verification, reliable notifications, workflow discoverability |
| Delivery | Queries, routes, redirects, localization, references, ETags, publication version counter | Identity-aware published reads, cache invalidation, subscriptions, realistic performance measurements |
| Supabase | PostgreSQL, verified Auth identity mapping, private Storage and runtime grants | Repeatable project onboarding, application-data relationships, Realtime and branch workflows |
| Agents | OpenAPI-derived MCP, full/editorial profiles, context/review endpoints, portable skills | Packaged and remote connection, complete compact workflows, dynamic discovery, actual agent evaluations |
| Clients | SDK; Astro, Next and TanStack adapters; framework-neutral delivery layer | Generated model typing in consumers, contract versioning and compatibility matrix |
| Operations | Durable jobs for schedules/webhooks, audit, rate limits, observability, release verification | Hosted concurrency/load/recovery evidence, upgrade drills and operational objectives |

Evidence from the September 18 local session: 208 core tests and 12 SDK tests passed; Astro check reported zero errors/warnings; the production-build integration test verified live refresh, frozen snapshots, publication without rebuilding, revocation and field inspection in Chrome. These results are local evidence, not hosted certification or an LLM task-completion benchmark. Existing release archives must be regenerated before distribution after these changes.

## Milestones and dependency order

| Milestone | User-visible outcome | Depends on | Gate |
| --- | --- | --- | --- |
| M0 — Baseline and contracts | A precise capability inventory and executable agent task specification | Existing implementation | Every target workflow mapped to operations, permissions, current gaps and tests |
| M1 — Complete agent operation | A newly connected agent can finish the full editorial lifecycle | M0 | Packaged/remote connection, dynamic discovery, workflow coverage and measured agent trials |
| M2 — Native Supabase experience | An existing project gains CMS capabilities with explicit access boundaries | M0; M1 for end-to-end evaluation | Repeatable onboarding, private delivery and Auth/Storage isolation on hosted Supabase |
| M3 — Scaled content operations | Agents can safely migrate, promote and reverse substantial content changes | M1; M2 for hosted acceptance | Resumable jobs, promotion conflicts, release impact and conditional reversal demonstrated |
| M4 — Rich content and delivery | Teams can use the CMS for varied applications and publishing needs | M1–M2; M3 jobs where needed | Rich content, localization, generated types, notification and cache correctness |
| M5 — Release and adoption | Another team can install, operate, recover and upgrade the system | M1–M4 for the full target; subset for a labeled preview | Published compatibility matrix, hosted evidence and successful external onboarding |

Operational verification starts during M0 and continues through every milestone. M2 preparation can proceed alongside M1 after shared identity/contracts are agreed. M4 type integration can begin before M3; bulk asset processing and translation jobs reuse the M3 operation framework. This is a dependency plan, not a request to launch parallel agents.

Ship bounded developer previews when their documented gates pass. Do not wait for every roadmap feature to get real usage, and do not describe an early preview as satisfying the complete target.

## M0 — Establish the executable specification

- [x] **B01: Capability coverage matrix.** Inventory every supported workflow: setup, model lifecycle, content editing, references, assets, localization, permissions, previews, approvals, release lifecycle, schedules, imports/exports, maintenance and recovery. Map HTTP, SDK, MCP, required authority, validation and tests. Classify each as implemented, partial, missing or unverified. Distinguish discovery from authorization.
- [ ] **B02: Agent task corpus.** Write at least 12 representative scenarios, including a fresh project and a populated project. Define expected durable state and prohibited side effects independently of agent narration.
- [ ] **B03: Contract and migration rules.** Define compatibility/version policy, error categories, operation receipts, schema fingerprints and redaction rules. Preserve explicit preconditions on all new writes.
- [ ] **B04: Hosted evidence plan.** Select fixture sizes, hardware/region, concurrency profiles and service objectives before interpreting benchmark results. Define which tests need hosted PostgreSQL, Storage, Auth and multiple worker processes.

Starting points: `src/routes/workflows.ts`, `src/mcp.ts`, `src/contract.ts`, `src/routes/models.ts`, `tests/agent-workflows.test.ts`, `tests/recipes.test.ts`, `docs/CAPABILITIES.md`, `docs/LAUNCH.md`.

**Exit:** each requested capability has a named work item or existing implementation, and a reproducible scenario can identify success without a UI or hidden database edits. Report baseline failures honestly before changing tool design.

## M1 — Make the full CMS operable through agents

- [ ] **A01: Installable connection.** Package the MCP launcher so clients do not need a source checkout, absolute script path or `tsx` setup. Retain stdio and add authenticated Streamable HTTP. Supply tested client connection examples.
- [ ] **A02: Remote identity.** Start with scoped, revocable credentials for remote acceptance, then add an interoperable OAuth connection flow backed by trusted identities and explicit grants. Select the authorization-server approach in a design record; do not assume Supabase JWT verification alone provides MCP OAuth consent/discovery. Recheck permissions on every call.
- [ ] **A03: Live discovery.** Refresh model contracts/types and available capabilities without restarting MCP. Emit supported tool-list change notifications and provide explicit refresh for clients that need it. Handle revoked grants and stale schema fingerprints safely.
- [ ] **A04: Task-oriented tools.** Offer a compact discover → inspect → propose → review → commit → stage → preview → approve → publish → verify path. Keep access to modeling, assets, scheduling, expiration and maintenance discoverable. Avoid requiring an agent to load the entire raw API catalog to perform an ordinary task. Use the same domain operations and grants as HTTP; no second business-logic implementation.
- [ ] **A05: Execution and recovery contract.** Return durable resource IDs, receipts, preconditions, structured field errors and suggested next actions. Make an uncertain timeout recoverable through inspection or an identical idempotent retry. Carry correlation IDs across API calls and worker work. Define task status for multi-step flows before implementing long-running jobs in M3.
- [ ] **A06: Agent evaluations.** Execute B02 through at least two selected agent/client configurations. Record exact versions, prompts, tool traces, costs where available, retries, latency and final state. Include malicious instructions inside stored content and attempted privilege escalation.

**Exit:** a fresh agent can model content, upload an asset, produce a validated proposal, preview it, have a separately authorized principal approve it, schedule/publicize exact revisions, and verify delivery. It can also diagnose and recover from schema errors, stale revisions and uncertain responses. No required operation depends on the UI. Scope denials are expected successful enforcement outcomes, not task defects to bypass.

Suggested initial evaluation gate: at least 90% task success across the agreed corpus with five attempts per scenario/configuration. Report counts and failure categories, not only a percentage. Zero observed unauthorized writes, unintended publications or draft disclosures is mandatory in the tested scenarios; this is a finite test result, not proof of universal safety. Tune the performance/cost budgets after recording the baseline, without weakening authority requirements.

## M2 — Make Supabase integration a first-class capability

- [ ] **S01: Plan/apply/verify onboarding.** An agent can inspect a fresh or populated Supabase project, produce an installation plan, apply approved migrations with the correct operator identity, configure the runtime role and Storage, and verify readiness. Re-running is safe. Unrelated schemas, data and policies remain intact. Provide local and hosted paths and a resumable failure receipt.
- [ ] **S02: Identity and private delivery.** Define public/member-only/explicitly authorized content policies and how Supabase users map to them. Separate caller identity from CMS authorization. Apply the policy consistently to entries, queries, search, references, assets, previews and subscriptions. Keep existing public behavior explicit and backward compatible.
- [ ] **S03: Application-data relationships.** Introduce allowlisted relationships to existing application entities with clear ownership and validation rules. Start with read/reference integration; any external writes require a separate contract. Specify live versus frozen behavior: a CMS snapshot must not claim to freeze mutable external data it has not captured.
- [ ] **S04: Storage completion.** Make upload, finalization, inspection, usage, immutable replacement and failed-upload recovery easy for an agent. Preserve draft-asset access restrictions and reference integrity. Avoid arbitrary URL ingestion until network restrictions and size/type limits are explicit.
- [ ] **S05: Environment integration.** Verify CMS installation and upgrades on Supabase branches and staging projects. Document what is schema, seed content, environment configuration and secret material. Define content promotion separately from database-branch mechanics; never assume a branch contains production content.

**Exit:** the same agent onboarding flow works against an empty and a pre-existing disposable hosted project. Different users cannot cross read/write boundaries through alternate endpoints. Existing application data remains intact. Auth revocation, Storage access, migration retries and upgrade compatibility are verified against real services.

## M3 — Scale content change and preserve control

- [ ] **O01: Impact reports.** Before publishing, moving routes, changing schemas or unpublishing, enumerate affected CMS references, routes, assets and configured consumers. Distinguish known impact from external consumers the CMS cannot discover. Return structured blockers and warnings for agents.
- [ ] **O02: Durable operation framework.** Extend existing workers with checkpointed, bounded jobs for bulk operations. Define leases, retry classification, cancellation boundaries, progress, per-item outcomes and retained receipts. Recheck executing authority. Do not claim an entire multi-batch job is one transaction.
- [ ] **O03: Resumable import/migration.** Add dry-run planning and restartable execution above current batch limits. Begin with structured JSON bundles and an explicit mapping contract, followed by a documented CSV path. Add further source adapters based on demand. Preserve stable IDs and resolve references across batches. Failed records remain inspectable and retryable.
- [ ] **O04: Promotion and merge.** Promote models, selected content, reference closure and assets between environments with source provenance and destination revision preconditions. Report conflict classes. Design three-way merge for non-overlapping field changes; require an explicit resolution proposal for ambiguous text, arrays, routes and deleted references.
- [ ] **O05: Release reversal.** Propose a compensating release that checks the current publication pointers before restoring earlier ones. Preserve history. Re-run policy and dependency checks so reversal cannot silently overwrite an intervening release.
- [ ] **O06: Alternative working versions.** Design named candidate versions/campaign workspaces with explicit comparison, preview and merge semantics. Keep this separate from infrastructure branching and existing immutable release snapshots. Implement after promotion/conflict semantics are established.

**Exit:** a declared 20,000-entry reference workload can be planned and processed in bounded jobs, interrupted, resumed and inspected without duplicate effects. Promotion detects deliberate destination edits. Cancellation stops future work at documented boundaries. A stale reversal is blocked with actionable information. Publication remains atomic within each supported release; larger jobs never imply a larger atomicity guarantee.

## M4 — Complete rich content and application delivery

- [ ] **C01: Extensible content blocks.** Version custom embedded blocks and inline objects with schemas, references, validation and migrations. Supply safe rendering contracts and source metadata. Preserve unknown blocks during round trips; render an explicit supported fallback rather than executing arbitrary content.
- [ ] **C02: Asset workflows.** Add metadata/alt-text/crop or focal-point conventions and derived variants linked to immutable originals. Track processing state, provenance and failures through O02. Defer video transcoding infrastructure until a supported service and use case are chosen.
- [ ] **C03: Translation lifecycle.** Track source revision, translation freshness, requested locales and review state. Agents can propose translations with explicit fallback and publication behavior. Evaluate field-level localization against document-level localization; record a decision and migration strategy before supporting both. Changing a source should mark translations stale, not silently rewrite or publish them.
- [ ] **C04: Model-to-client types.** Extend existing `/v1/models/types` output into model-keyed SDK reads/writes and validation artifacts where supported. Add schema fingerprints, regeneration commands and clear failures for incompatible drift. Keep consumer schemas able to describe the fields a renderer needs.
- [ ] **C05: Reliable notifications.** Add authorized Supabase Realtime invalidation using minimal dependency/version events, not raw draft broadcasts. Retain durable version checks and polling fallback. Reconnects must resynchronize missed changes. Frozen previews stay pinned, and expired/revoked authorization terminates access.
- [ ] **C06: Cache correctness.** Connect neutral dependency tags to publication, unpublication, route and reference changes. Partition authorized views correctly and bypass shared caches for previews. Set positive cache lifetimes only after invalidation tests pass; measure cache behavior under the selected workload.
- [ ] **C07: Installable content recipes.** Provide agent-readable, versioned recipes for navigation, taxonomies, SEO, site settings and page composition. Installation proposes reviewable schema/content changes, detects existing models and supports upgrades. These are optional conventions, not hardcoded website requirements.

**Exit:** an agent creates a localized site with reusable blocks and assets, handles a source update and stale translations, regenerates consumer types, and verifies public/private delivery across two framework clients. Realtime disconnects, stale caches, unpublished references and expired preview sessions have tested behavior.

## Production and release work across all milestones

- [ ] **P01: Continuous verification.** Add CI once the repository host is selected. Run core/protocol/SDK checks, relevant consumer checks and contract compatibility on changes; run hosted and actual-agent suites on an appropriate controlled cadence. Until then, keep an executable local release gate.
- [ ] **P02: Hosted concurrency.** Use real PostgreSQL connections for conflicting writes, publication races, duplicate jobs and worker restarts. PGlite tests remain valuable but are not a substitute.
- [ ] **P03: Operational objectives.** Measure p50/p95/p99, error rate, throughput, job lag, publication-to-visible delay and query plans against versioned datasets. Publish the environment and limits. Freeze target objectives before declaring the gate passed.
- [ ] **P04: Recovery.** Restore a disposable environment from documented database, Storage and key backups. Verify references, signed assets, publication pointers and worker behavior after restore. Exercise supported upgrade and migration recovery paths.
- [ ] **P05: Observability.** Expose authorization-filtered operation status, worker heartbeat, queue age and failed-job recovery. Redact credentials and sensitive content; retain audit provenance for the initiating and executing principals.
- [ ] **P06: Distribution.** Resolve the license and repository, regenerate current source/SDK/agent artifacts, verify clean installation, publish supported versions and operating requirements, and document the security/support contact. No workstation tunnel dependency.
- [ ] **P07: External adoption.** Have another team use only published instructions and supported agent tools for installation and the lifecycle scenario. Record friction and fix failures before making broad capability claims.

M5 is passed when the chosen release scope has completed its milestone gates, hosted evidence and external onboarding. A UI can arrive independently; it must consume the same APIs and must not become the only place to configure a capability.

## Common definition of done

Every work item includes:

1. A concrete agent-facing use case and observable final state.
2. The HTTP/domain contract, authorization and error behavior; SDK/MCP exposure or a documented operator-only automation path.
3. Compatibility/migration handling and updated machine-readable discovery.
4. Focused tests for success, permission failures, conflicts, retry and recovery where applicable.
5. A runnable example and updated capability status separating implemented from hosted-verified.
6. A link to evidence with commit/artifact identity, environment and test configuration. Test counts alone do not satisfy a workflow gate.

## First implementation slice

Start with M0 and the local portion of M1. This is a bounded next task, not authorization to provision infrastructure or publish packages.

1. Produce B01's operation-to-workflow matrix from the deployed OpenAPI contract and MCP catalog. Explicitly include model changes, asset upload, approvals, scheduling and maintenance.
2. Define B02's 12+ state-verified scenarios and record which current protocol tests cover them. Include the existing Astro public/live/frozen scenario.
3. Add A03 schema refresh and test an agent creating a model then using its new contract in the same MCP connection. Test revoked access and stale contracts.
4. Close compact-profile workflow gaps with discoverable tools, preserving permission checks and existing raw API access.
5. Package the stdio launcher and prove connection from a clean consumer directory.
6. Run the first actual-agent baseline; use its failures to refine A04 before implementing remote OAuth.

Deliverables: capability matrix, scenario fixtures/verifiers, refresh implementation, profile/connection improvements, clean-install evidence, and an honest baseline report. Run existing `npm run check`, `npm run sdk:check`, `npm run eval:protocol`, `npm run test:recipes`, and `npm run test:astro` as applicable to the changes; add targeted tests rather than duplicating every implementation detail.

## First-slice progress — September 18

- B01 complete for the current surface: generated 97-operation HTTP/SDK/MCP inventory, grouped workflow status, permissions and evidence links.
- B02 partial: 16 scenario specifications and checked references to deterministic state-verifying tests. Standalone agent fixtures/verifiers and actual-agent trials remain.
- A03 partial: same-session model refresh, fingerprints, tool-list notifications, permission changes and failure recovery implemented. API contract upgrades still require restart; no continuous external-change subscription.
- A04 partial: every operation is reachable by loading a compact tool group, with the base editorial path retained. Actual-agent evaluation must establish usability before declaring the milestone complete.
- A01 packaging, B03 broader compatibility rules, B04 hosted evidence planning and A06 actual-agent trials remain open. No hosted resources or public packages were created.

See [the baseline](AGENT-BASELINE.md) for exact behavior, regression evidence and next work.

## Packaging and evaluation progress — September 19

- A01 local stdio packaging complete: a Node 22+ executable archive installs without source/tsx; a disposable clean-consumer test verifies real stdio, draft isolation and grant enforcement. Remote Streamable HTTP and additional platform acceptance remain open.
- B02/A06 foundation advanced: 17 scenario specifications, three runnable bounded variants, independent durable-state checks, redacted tool metadata and negative verifier tests. All three scripted trials pass. They are not actual-agent evaluations; client adapters, execution/cost budgets, remaining fixtures and two-configuration trials remain.
- Core typecheck and 217 tests pass. Operation inventory and corpus checks pass. The local release builder now includes the MCP artifact and harness; public distribution and hosted acceptance remain gated separately.

## Deferred scope and planning checkpoints

GraphQL, semantic/vector search, a broad plugin marketplace, arbitrary user-code execution, CRDT coauthoring and shared multi-tenant SaaS are not prerequisites for this plan. Reconsider them when real agent/customer tasks demonstrate an unmet need. WordPress-specific import can follow the resumable mapping framework when migration demand justifies it.

Resolve private-delivery policy semantics before S02; external-data snapshot semantics before S03; merge/reversal rules before O04–O06; localization design before C03; and recovery/latency objectives before their acceptance tests. These decisions should be recorded with examples and tests, not guessed during implementation.

Calendar estimates will follow the M0 inventory and first actual-agent baseline. Remote auth, private delivery and environment merging are substantial workstreams; documentation updates and broader tool exposure are smaller. Do not treat this roadmap as one oversized release or claim a delivery date without allocating engineering and hosted-test capacity.

## Related plans and research

- [Current capabilities](CAPABILITIES.md): implementation status; update as evidence lands.
- [Developer-preview launch](LAUNCH.md): current packaging, hosted and publication gates. Its deferred-scope list applies to that small release; this roadmap governs the broader agent-first product direction.
- [Deployment](DEPLOYMENT.md), [Quickstart](QUICKSTART.md), [SDK](../packages/client/README.md), [Agent kit](../agent-kit/README.md).
- Primary reference points reviewed September 18, 2026: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization), [Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [branching](https://supabase.com/docs/guides/deployment/branching), [EmDash MCP](https://docs.emdashcms.com/reference/mcp-server/), [Sanity releases](https://www.sanity.io/docs/user-guides/content-releases), and [Payload localization](https://payloadcms.com/docs/configuration/localization). These inform requirements; this plan does not claim feature or production parity.

## Evaluation expansion — September 19

B02/A06 now have 18 specifications and six runnable bounded variants, including proposal repair, stale-edit recovery and denied publication. All six scripted trials pass 51 state/trace checks; core typecheck and 223 tests pass. Skipping the requested pre-commit review fails verification even when the draft exists. Actual model/client trials, remaining fixtures and execution/cost budgets remain open. Current workspace evaluation changes postdate the last clean-release archive; rebuild before distribution.

The six-variant harness additionally enforces configurable time/tool-call limits and records source identity and termination reasons. Provider-specific cancellation/token budgets and real-agent measurements remain open.
