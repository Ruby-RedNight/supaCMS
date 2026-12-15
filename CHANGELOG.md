# Changelog

## 1.1.1 — Self-hosted developer preview

- Run `npm run preview` from a fresh checkout to install dependencies and edit a sample article with embedded PostgreSQL.
- Fieldnotes uses Astro 7.5.1, locally served fonts, illustrated articles and subject filters. The seed preserves existing stories. The auto-authenticated workshop remains local only.
- Studio now builds against its linked SDK before CI checks the demo scripts. Release verification uses the same dependency setup as the walkthrough.
- Added contribution and private disclosure instructions. No database migration is required from 1.1.0. Hosted deployment validation remains separate.

## 1.1.0

- **Studio** adds a dashboard, command palette, collection views, a schema editor, bulk actions, release calendar, translations, discussions, media cropping and revision comparisons.
- **Site editing** supports contextual field controls, Portable Text, reusable sections, constrained block lists and responsive layouts. Multiple editors can work together through the Node server.
- **Harness review** exposes editable structure and lets reviewers compare proposals and accept or reject individual edits on the page.
- **Website SDK** adds navigation, linked destinations, forms, carousels, FAQs and calls to action. Published entries get readable paths by default. Existing custom routes take precedence.
- **Examples** include Ridgeline in Studio and Astro Fieldnotes using the same SDK. The release includes API types, OpenAPI, MCP and agent recipes.
- **Upgrade** Apply migrations 002 and 003 and refresh the runtime role grants. Back up first. The Node collaboration transport needs WebSocket upgrades and a single process per entry. Edge deployments can continue to use HTTP editing. Older published revisions without a route need a new routed revision before the page picker can offer them.

## 1.0.1

- Block overdue publication even when the expiration worker runs first. Release review and publication now enforce the same deadline.
- Stage Fieldnotes experiments independently and protect stories and translations from experiment actions.
- Refresh workshop publication status without overwriting unsaved edits.
- Expand the preview lab with live diffs, singleton settings and unpublishing. Add Fieldnotes examples for authenticated delivery and remote MCP.

## 1.0.0

- **Licensing:** MIT (`Copyright (c) 2026 RedNight LLC`) across the root, `@supacms/client` and `@supacms/mcp`.
- **Content API:**
  - per-model delivery policies (`public`, `authenticated` via Supabase Auth JWTs, `private`);
  - singleton models;
  - idiomatic `PATCH`/`DELETE` routes and Studio listing APIs;
  - a stateless Streamable HTTP `/mcp` endpoint.
- **Runs inside Supabase:**
  - a Supabase Edge Function entrypoint;
  - a Vault-backed `pg_cron` tick (`POST /v1/internal/tick`);
  - optional Realtime delivery-version broadcasts;
  - idempotent `npm run supabase:init`.
- **Zero-config local Supabase development:**
  - `npm run dev:supabase` starts the Node API, scheduler and webhooks against a running `supabase start` stack.
  - `npm run supabase:init -- --local` (with `--workdir <dir>`) prepares the stack for `supabase functions serve`. The function then derives a `supacms_runtime` connection from the CLI-injected `SUPABASE_DB_URL`.
  - Neither needs keys or `.env` files.
  - These defaults apply only under the CLI gateway (`SUPABASE_URL=http://kong:8000`); hosted projects still require `DATABASE_URL`.
- **Auth:**
  - Under `supabase functions serve`, signature-verified JWTs from local Supabase Auth (`http://127.0.0.1|localhost|kong:<port>/auth/v1`) are accepted.
  - The new optional `SUPACMS_AUTH_ISSUER` pins one exact issuer.
  - Hosted issuers must still equal `SUPABASE_URL/auth/v1`.

## 0.1.0 — unreleased developer preview

Initial single-project, self-hosted content API: immutable revisions, schema contracts, atomic changesets and releases, independent approvals, publication scheduling and expiration, queries, references, routes, localization, Supabase Auth mapping and Storage, signed webhooks, SDK and MCP integration.

The release includes framework preview adapters, a browser preview dock, an Astro reference application, and portable modeling, editing, and integration skills. The SDK is supplied as a local npm archive pending registry publication.

Release preparation adds complete source/agent archives and checksums, a clean-install smoke check, portable Node container configuration, database readiness, and an optional environment-configured showcase bridge. The showcase bridge defaults to disabled workspace creation and needs a separate API or worker for scheduled jobs.

Known boundaries: single-project deployment; public published delivery; local-only Astro workshop; polling previews; no inline dock editing; no hosted availability commitment. Production acceptance, licensing, and public release are tracked in [docs/LAUNCH.md](docs/LAUNCH.md).
