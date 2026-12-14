# supaCMS developer-preview launch plan

> Historical planning and verification notes. For 1.1.0, see the [current capabilities](CAPABILITIES.md), [release notes](../CHANGELOG.md) and [Studio walkthrough](STUDIO.md).

Prepared September 14, 2026. Target: a self-hosted developer preview plus a durable showcase. This is not a multi-tenant hosted CMS service. Provider, repository, domain, and public-audience choices remain owner decisions (MIT license selected for RedNight LLC). No production deployment is implied by preparation.

The September 18 [agent-first roadmap](AGENT-FIRST-ROADMAP.md) defines the broader product direction and implementation sequence. This document remains the operational checklist for the smaller developer-preview release; its deferred-scope list does not defer agent evaluations or capabilities required by later roadmap milestones. Regenerate and verify release artifacts after subsequent implementation changes before distribution.

## Release shape

Ship version 0.1.0 as a documented developer preview: complete source archive, SDK and MCP npm archives, agent-kit archive, OpenAPI, SHA-256 checksums, and release notes. Publish the source to the chosen repository if licensed for distribution. npm registry publication is optional for this first release; SDK documentation must continue to describe archive installation until it exists in the registry.

The showcase stays on its existing Sites project. Host the Node API, durable worker, and optional showcase bridge alongside managed Supabase. Keep the trusted Astro workshop local. Public interactive playground access requires its own staging acceptance and retained-content policy; an always-on read-only showcase can launch first if its interactive links clearly indicate unavailability.

## Stage 1 — reproducible candidate (local preparation)

- [x] Choose the source/SDK license and exact copyright holder. MIT License (`Copyright (c) 2026 RedNight LLC`) selected; `LICENSE`, `LICENSE-NOTICE.md`, and package metadata are in place across the root repo, `@supacms/client`, and `@supacms/mcp`.
- [x] Run `npm run release:prepare` to regenerate the contract, run core/SDK checks, and assemble archives under `dist/release`.
- [x] Run `npm run release:verify` to verify archive hashes, install into a temporary clean directory, migrate an empty DB, exercise draft/public behavior, and install the SDK into a separate consumer.
- [x] Review the source inventory for unintended local files; check the artifact version and migration 008, preview helpers, SDK, skills and example inclusion.
- [ ] Build/test the portable image on the target architecture. Record its digest. Add CI using the chosen repository's system; no repository provider is assumed by this checkout.

Exit: another developer can reproduce the supported quickstart from the exact candidate. Write measured outcomes to `VERIFICATION.md`; do not infer hosted verification from local tests.

## Stage 2 — staging deployment

- [ ] Select API hosting provider, repository URL, managed Supabase project and region, and CMS/bridge domains. Set a cost budget and service owner before provisioning paid resources.
- [ ] Follow [DEPLOYMENT.md](DEPLOYMENT.md): owner migrations, restricted role/grants, runtime secrets, private Storage, scoped identities, API/worker and optional bridge.
- [ ] Inventory and move the reviewed showcase content with its models, references and assets. Exclude local test credentials and unreviewed schedules/webhook destinations. Confirm every required site route has published content.
- [ ] Register actual HTTPS preview targets and Auth redirect settings for the chosen consumer.
- [ ] Finish the staging matrix below, storing timestamps, release/image version, environment and redacted evidence.

Exit: API, worker and showcase work after this development machine and its tunnel are offline.

## Hosted acceptance matrix

| Check | Required evidence | Status |
| --- | --- | --- |
| Readiness/grants | `/ready` succeeds with runtime role and becomes unavailable during DB outage | Pending hosted target |
| Concurrency | `scripts/verify-hosted.ts`: exactly one of eight conflicting writes wins; public reads correct | Pending hosted target |
| Auth | Real login and JWT mapping, expired/revoked/unauthorized identity rejected | Pending hosted target |
| Storage | Upload/finalize/read; draft asset inaccessible publicly; immutable replacement; private bucket | Pending hosted target |
| Preview | One-use exchange, secure cookie, draft route, related content, frozen stability, expiry/revocation and exit | Pending hosted consumer |
| Release policy | Author cannot self-approve; exact linked revisions publish atomically; stale revisions rejected | Pending hosted target |
| Worker recovery | Schedule and expiration execute; restart mid-job and recover without duplicate publication | Pending hosted target |
| Webhooks | Real allowed receiver verifies signature; retries and worker interruption preserve delivery | Pending receiver/key |
| Showcase isolation | Cross-workspace reads/writes denied; gateway key absent from browser; issue quota and disabled state work | Pending hosted showcase |
| Load | Representative dataset/read traffic; record request rate, p95/error rate, polling freshness and editorial availability | Targets to agree |
| Restore | Isolated database + Storage + encryption-key restore; references and published assets verified | Pending backup target |
| Public access | Homepage/docs/downloads/agent text work without owner session; workshop remains inaccessible | Pending audience change |

`CMS_VERIFY_STAGING=true` explicitly opts the existing hosted check into retained test writes. Use a disposable staging project, never the production admin token. The twenty-read timing sample is a smoke check, not a load certification.

## Stage 3 — public release

- [ ] Resolve the repository and publish the immutable candidate (MIT / RedNight LLC) with checksums/release notes. Define a support contact or issue tracker without putting secrets in public reports.
- [ ] Replace the website's stale source download with the verified archive; add SDK and agent-kit downloads plus checksums. Do this in a release-specific Sites update, after the license decision.
- [ ] Update published CMS guides from current Quickstart/Deployment/Capabilities. Correct older source-only SDK and preview claims. Verify both human docs and `/llms.txt`, `/llms-full.txt`, and `/docs-text/*`.
- [ ] Configure the website's new `CMS_URL` and secret gateway key through Sites. Build/save/deploy the exact website revision using its existing project. Keep owner-private access for staging.
- [ ] After hosted checks pass, apply the requested public audience and verify from a signed-out session. Public audience is an explicit launch step, not an incidental effect of uploading new files.
- [ ] Monitor first use and document limitations. Retain the last verified site/API image and backup for rollback. Stop depending on the local tunnel only after the replacement is verified.

Exit: a signed-out visitor can understand the project, download the current licensed release, install it, and connect an agent without this machine being online.

## Scope after the preview

Do not delay this release for GraphQL, multi-tenancy, visual editing, automatic conflict repair, a broad CLI, or model benchmarks. Prioritize failures encountered by first adopters. Local MCP packaging and compact tool groups are now implemented. Candidate follow-ups include remote MCP connection, easier setup automation, worker heartbeat/queue-age metrics, automated hosted smoke tests and actual-agent evaluations.
