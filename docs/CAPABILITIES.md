# supaCMS 1.1 capability map

This map supersedes future-work claims in historical audits. The deployed OpenAPI contract and current grants govern exact operations. Source implementation does not prove hosted verification.

The [agent-first Supabase CMS roadmap](AGENT-FIRST-ROADMAP.md) records planned milestones and acceptance gates. Planned features are not current capabilities.

| Area | Current implementation | Remaining boundary |
| --- | --- | --- |
| Editorial API | Immutable revisions, keyed patches, changesets, releases, readiness, approvals, schedule/expiration | Field and revision discussions support replies, assignment and resolution. Studio polls for presence and comments every three seconds. Shared Yjs rooms run in a single Node process. |
| Content modeling | Versioned JSON Schema, registered blocks, nested keyed containers, collections and singletons, mutable model metadata (`title`, `description`, `delivery`, `ui`/`x-cms-ui`), pinned components, references, links, localization, rich text | Schema changes do not migrate existing data automatically |
| Delivery | Per-model `public`/`authenticated`/`private` delivery, singleton routes, published queries, routes, ETags (anonymous public reads only), transactional version counter, separate rate budgets, optional Realtime `delivery_version` broadcast | Realistic hosted load and cache behavior need measurement |
| Preview | Live/frozen views, targets, cookie adapters, scoped invalidation, dock and version hooks | Plain text edits need an authorized save callback. Frontend code is not snapshot-pinned |
| Access | Scoped credentials, expiry/revocation, JWT mapping, model/ownership/field grants, Supabase Auth JWTs for authenticated delivery | Separate deployment per project |
| [Studio](STUDIO.md) | Schema and navigation editors, visual composition, rich text, discussions, bulk releases, media, localization and on-page proposal review | Site templates and save adapters belong to the host application |
| [Collaboration](COLLABORATION.md) | Shared Yjs sessions through the Node API, presence and revision-checked saves | No Edge WebSocket rooms or durable unsaved state |
| [Site blocks](DEMO-PORTABILITY.md) | Portable renderer, links, menus, forms, carousel, FAQ, grids and shared sections | Supply the submission handler, catalog and site routes |
| Studio API | Idiomatic `PATCH`/`DELETE` routes, changeset/release/credential/preview-session listings, entry diff, bulk unpublish, archive and restore, model version history, asset families | [Studio](../packages/studio/README.md) supports dashboard search, saved views, versioned media, languages, optional autosave, conflict resolution, schema creation and field additions, inline Studio previews, history, bulk actions, proposal review, release scheduling and expiration. Search covers loaded rows |
| Assets and jobs | Private Storage workflow, signed URLs, durable schedules/webhooks, observability and retention API; `POST /v1/internal/tick` for `pg_cron` + `pg_net` | Hosted transports, backup restore, cleanup execution, and worker monitoring need operator verification |
| Supabase-native runtime | Edge Function entrypoint (`supabase/functions/supacms`), Vault-backed `pg_cron` tick (`ops/pg-cron-tick.sql`), idempotent `npm run supabase:init` (migration, runtime role, private bucket, Auth admin mapping, bootstrap token, readiness), zero-config local development (`supabase:init --local`, `npm run dev:supabase`) | Verified locally with `supabase start` + `supabase functions serve`, including local Supabase Auth JWTs inside the function; not yet deployed to a hosted project |
| Client | Packaged SDK with Next, Astro, TanStack and preview exports; framework-neutral typed delivery, rich-text rendering and cache dependencies; request-bound Astro live collections | npm publication pending; model-type generation exists but consumer integration needs expansion; shared HTML cache invalidation is not wired |
| Agents | Draft structure discovery via `GET /v1/entries/{id}/structure` and `get_entry_structure`. Installable stdio MCP and remote stateless Streamable HTTP `/mcp` (management token or Supabase Auth JWT); semantic tool names, optional idempotency keys, full/compact profiles, operation groups and live model refresh; portable skills, scripted evaluation harness and multi-provider LLM evaluation driver (`evals/llm-driver.ts`, `npm run eval:agent`) | Clean local install verified; actual-agent trials are operator-run |
| Examples | Showcase plus trusted local Astro workshop | Workshop has no public visitor login; production showcase bridge needs configuration and staging tests |
| Releases | Source/SDK/MCP/agent archives, checksum manifest, portable container and clean-install check | MIT licensed; release destination, hosted acceptance and public launch pending |

Use [Quickstart](QUICKSTART.md), [Deployment](DEPLOYMENT.md), and [Launch plan](LAUNCH.md) for current instructions. `HEADLESS-AUDIT-2026-09-09.md` and planning files are historical design context.

See the [agent baseline](AGENT-BASELINE.md), [generated operation inventory](OPERATION-COVERAGE.md) and [18-scenario corpus](../evals/agent-scenarios.json) for coverage and evidence boundaries.
