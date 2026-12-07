# Developer-preview capability map

This map supersedes future-work claims in historical audits. The deployed OpenAPI contract and current grants govern exact operations. Source implementation does not prove hosted verification.

The [agent-first Supabase CMS roadmap](AGENT-FIRST-ROADMAP.md) records planned milestones and acceptance gates. Planned features are not current capabilities.

| Area | Current implementation | Remaining boundary |
| --- | --- | --- |
| Editorial API | Immutable revisions, keyed patches, changesets, releases, readiness, approvals, schedule/expiration | No full review-assignment or discussion system |
| Content modeling | Versioned JSON Schema, pinned components, references, links, localization, rich text | Schema changes do not migrate existing data automatically |
| Delivery | Published queries, routes, ETags, transactional version counter, separate rate budgets | Realistic hosted load and cache behavior need measurement |
| Preview | Live/frozen views, targets, cookie adapters, scoped invalidation, dock and version hooks | No inline dock writes; frontend code is not snapshot-pinned |
| Access | Scoped credentials, expiry/revocation, JWT mapping, model/ownership/field grants | Published delivery is public; separate deployment per project |
| Assets and jobs | Private Storage workflow, signed URLs, durable schedules/webhooks, observability and retention API | Hosted transports, backup restore, cleanup execution, and worker monitoring need operator verification |
| Client | Packaged SDK with Next, Astro, TanStack and preview exports; framework-neutral typed delivery, rich-text rendering and cache dependencies; request-bound Astro live collections | npm publication pending; model-type generation exists but consumer integration needs expansion; shared HTML cache invalidation is not wired |
| Agents | Installable stdio MCP; full/compact profiles, operation groups and live model refresh; portable skills, scripted evaluation harness and multi-provider LLM evaluation driver (`evals/llm-driver.ts`, `npm run eval:agent`) | Clean local install verified; remote connection remains and actual-agent trials are operator-run |
| Examples | Showcase plus trusted local Astro workshop | Workshop has no public visitor login; production showcase bridge needs configuration and staging tests |
| Releases | Source/SDK/MCP/agent archives, checksum manifest, portable container and clean-install check | License, release destination, hosted acceptance and public launch pending |

Use [Quickstart](QUICKSTART.md), [Deployment](DEPLOYMENT.md), and [Launch plan](LAUNCH.md) for current instructions. `HEADLESS-AUDIT-2026-09-09.md` and planning files are historical design context.

See the [agent baseline](AGENT-BASELINE.md), [generated operation inventory](OPERATION-COVERAGE.md) and [18-scenario corpus](../evals/agent-scenarios.json) for coverage and evidence boundaries.
