# supaCMS

[Website](https://supacms-production.up.railway.app/) · [Try the browser demo](https://supacms-production.up.railway.app/#try) · [Documentation](https://supacms-production.up.railway.app/docs) · [API reference](https://supacms-production.up.railway.app/reference)

## The editorial layer for Supabase

Give your team a place to draft, review and publish content in your Supabase project. Editors sign in with Supabase Auth. Developers keep the database, files and delivery API in their own infrastructure. supaCMS adds revision history, private previews, approval rules and scheduled releases.

### Connect Studio

In a current checkout with Node 22.23.4+ and npm, run

```sh
npm ci
npx supacms init
npx supacms studio
```

Choose a disposable demo, a local Supabase stack, an existing Supabase project or a new Free sandbox. The installer shows a plan before it changes Supabase. [Read the CLI guide](docs/CLI.md) for prerequisites and supported installation paths. The CLI is a source preview and has not been published on npm. Hosted validation is pending.

### Publish an Astro journal

[Fieldnotes](examples/fieldnotes/README.md) is a working reference application. Edit the cover, preview a private draft, approve a specific revision as a reviewer and watch the public journal change without a rebuild.

```sh
npm run fieldnotes:setup
npm run fieldnotes
```

Open the [editor’s desk](http://127.0.0.1:4321/desk). The disposable exercise runs on loopback and uses two scoped identities. The same example also supports [persistent local Supabase](examples/fieldnotes/README.md#run-with-persistent-local-supabase).

## Try the Ridgeline Studio demo

With Node.js 22.23.4+ (Node 24 recommended) and npm, open the cloned repository or the extracted source archive and run

```sh
npm run preview
```

This installs the locked dependencies, builds Studio and starts a disposable project on your computer. No Docker, API keys or Supabase account required. After the first setup, use `npm run studio` to start another session without reinstalling.

1. Open [A slower kind of travel](http://127.0.0.1:4312/#entry=story-1) when the server prints its address.
2. Change **Title** and select **Save draft**. Open **Changes** to compare it with the published page.
3. Select **Publish**, then open **Navigation → View published site** to see the result.

![Studio editing a Ridgeline article alongside its live preview](docs/studio.png)

Stop with Ctrl+C to discard your changes. The demo supplies an editor identity automatically. Keep it on loopback. If port 4312 is busy, set `STUDIO_PORT` to another free port and follow the printed link.

**Try Supabase Free** · [Create a dedicated hosted sandbox](docs/HOSTED.md) with `npm run supabase:free`. The setup includes Postgres, Auth integration, private Storage, Edge Functions, Realtime and optional scheduled publishing. Hosted validation is pending.

**Developer preview** · Intended for self-hosted evaluation. Hosted Supabase, restore procedures and sustained production traffic still need validation. Use [the persistent quickstart](docs/QUICKSTART.md) for your own project. Read [deployment requirements](docs/DEPLOYMENT.md) before connecting real data.

[Contribute](CONTRIBUTING.md) · [Report a security issue privately](SECURITY.md) · [Try Studio and build a page](docs/STUDIO.md) · [Connect an existing site](docs/DEMO-PORTABILITY.md) · [Release notes](CHANGELOG.md)

Releases can publish and unpublish at specified dates and times, with durable scheduling, cancellation, rescheduling, retries, and observable failures. The core also includes signed webhooks, pinned reusable components, validated references, Supabase Storage assets, model-scoped agent credentials, independent approvals, a typed TypeScript client, and an MCP server.

v1.0 adds per-model delivery policies (`public`, `authenticated` via Supabase Auth JWTs, `private`), singleton models, idiomatic `PATCH`/`DELETE` routes and Studio listing APIs, and a remote Streamable HTTP `/mcp` endpoint. It can also run entirely inside Supabase: an Edge Function, a Vault-backed `pg_cron` tick, optional Realtime broadcasts and one-command onboarding (`npm run supabase:init`). That path is verified locally, not yet on a hosted project; see [Run inside Supabase](#run-inside-supabase).

## Start here

- [Define blocks and inspect editable page structure from your harness](packages/client/README.md#registered-blocks-and-visual-composition)
- [Try visual composition and preview a proposed page](packages/studio/README.md#visual-composition-and-proposal-previews)

- [Agent-first Supabase CMS roadmap](docs/AGENT-FIRST-ROADMAP.md)
- [Install and connect an agent](docs/QUICKSTART.md)
- [Deploy the API, worker, and showcase bridge](docs/DEPLOYMENT.md)
- [Current capabilities](docs/CAPABILITIES.md)
- [Developer preview checklist](docs/PREVIEW.md)
- [Prepare and verify a release](docs/RELEASING.md)

`supaCMS` is licensed under the [MIT License](LICENSE) (`Copyright (c) 2026 RedNight LLC`; see [LICENSE-NOTICE.md](LICENSE-NOTICE.md)). Install version 1.1.1 from the release archives. Studio ships in the source archive. The SDK and MCP launcher are also available as installable tarballs.

## Local development

Pick one; none of them needs keys, a `.env` file or copied secrets.

| Path | Commands |
| --- | --- |
| Embedded PostgreSQL, no Docker | `npm run migrate`, `npm run token -- local-admin admin`, then `npm run dev` (data in `.data/`; see [Persistent local API](#persistent-local-api)) |
| Local Supabase + Node | `supabase start`, then `npm run dev:supabase` |
| Local Supabase + Edge Function | `supabase start`, then `npm run supabase:init -- --local`, then `supabase functions serve supacms --no-verify-jwt` |

The Supabase paths need Docker and the Supabase CLI and work directly from the repository root (which includes `supabase/config.toml` with `[functions.supacms] verify_jwt = false`). Both paths read the running stack with `supabase status -o env` (pass `--workdir <dir>` to point elsewhere):

- `npm run dev:supabase` migrates the local database, installs `supacms_runtime`, creates the private `cms-assets` bucket, prints a `local-admin` token on its first run, and starts the API, scheduler and webhooks on http://127.0.0.1:4310. The API connects as `supacms_runtime`, never as `postgres`. Realtime broadcasts are on, and CORS allows `localhost` and `127.0.0.1` on ports 3000, 4321 and 5173 (override with `CORS_ALLOWED_ORIGINS`).
- `npm run supabase:init -- --local` performs the same one-time setup for the function. Under `supabase functions serve`, the function derives its `supacms_runtime` connection from the injected `SUPABASE_DB_URL`, defaults Storage to `cms-assets` and enables Realtime. It accepts JWTs issued by local Supabase Auth. Routes are under http://127.0.0.1:54321/functions/v1/supacms/.

Local-only defaults apply only when the function sees the Supabase CLI gateway (`SUPABASE_URL=http://kong:8000`). Hosted projects still require `DATABASE_URL`, and the Auth issuer must still match `SUPABASE_URL` exactly.

## Agent recipes and skills

Start with the [shareable agent kit](agent-kit/README.md) for content modeling and editing skills, composition and navigation recipes, and API-tested examples. Pages are ordinary collections; these recipes are optional conventions that agents can adapt to your project.

## Studio

Run `npm ci --prefix packages/studio` and `npm run studio` from a checkout with the root and SDK dependencies installed. Open http://127.0.0.1:4312 for a disposable Studio demo. Use Home for recent work and pending reviews, or press Command-K or Control-K to jump to a collection. Select up to 50 entries in the Content Explorer to edit drafts, publish or schedule a release, or manage archived content. Open an entry for previews, optional draft autosave, discussions, translations and revision comparisons. To edit on the demo site, choose Open site and click a marked field. Switch to Preview to hide the editing cues. Existing installations need migrations 002 and 003 for discussions, inline comments and editor presence. See [Studio setup and in-context editing](packages/studio/README.md) for connecting a real project or linking from a site's preview dock.

## Preview lab

Requires Node.js 22 or newer.

```sh
npm ci
npm run demo
```

Open http://127.0.0.1:4311. The lab starts ephemeral PostgreSQL through PGlite and renders published, live, and frozen views side by side. Save a draft, publish it, and open a snapshot. The management token stays on the demo server. Stopping discards demo data. Demo sessions expire after one hour; restart to renew them.

The demo consumes the public API. Its `/demo/*` conveniences are absent from the normal API server. It binds to loopback and checks browser origins. Live refresh in the lab uses polling; deployments can also enable Realtime broadcasts (see [Run inside Supabase](#run-inside-supabase)).

## Persistent local API

```sh
npm run migrate
npm run token -- local-admin admin
npm run dev
```

Save the printed token. Data lives in `.data/` unless `DATABASE_URL` is configured. Stop the API before running database CLI commands against the same embedded directory: PGlite is single-process.

The API listens on http://127.0.0.1:4310; `/openapi.json` describes implemented routes, request bodies, response resources, scopes, and authentication boundaries. A generated copy is included as `openapi.json`; regenerate with `npm run spec`. Tests validate actual API responses against these resource schemas. Content fields remain dynamic according to each model's JSON Schema.

Issue a drafting token with:

```sh
npm run token -- drafting-agent content:read,content:write,preview:create
```

Scopes: `content:read`, `content:write`, `content:publish`, `content:approve`, `asset:read`, `asset:write`, `schema:write`, `preview:create`, `admin`. Tokens are stored as SHA-256 hashes. An admin can issue a separate identity for each agent with `POST /v1/credentials`:

```json
{ "id": "page-agent", "scopes": ["content:read", "content:write", "preview:create"], "models": ["page"] }
```

The response returns the bearer token once. Omit `models` for project-wide access; a non-empty allowlist limits content, schemas, batches, releases, schedules, and preview reads. `admin` cannot be combined with a model allowlist. Asset grants are project-wide; components require a project-wide schema identity. Revoke with `DELETE /v1/credentials/{id}`. `/v1/me` reports the current grants.

Preview sessions are independent capabilities; revoke them separately or let them expire.

## Run inside Supabase

The same API runs as a Supabase Edge Function (`supabase/functions/supacms/index.ts`), so no external server is required:

```sh
npm run supabase:init -- --create-bucket --admin-email you@example.com --issue-token bootstrap-admin
supabase functions deploy supacms --no-verify-jwt
# then run ops/pg-cron-tick.sql in the SQL editor
```

- `npm run supabase:init` uses the owner `DATABASE_URL` to apply pending SQL files in `migrations/` and `ops/runtime-role.sql`. It sets the `supacms_runtime` password from `SUPACMS_RUNTIME_PASSWORD`, verifies or creates a private Storage bucket of at most 50 MiB, maps an Auth user to an admin identity, issues a one-time bootstrap token, and checks readiness. It is idempotent and never prints secrets.
- The function serves `/health`, `/ready`, `/openapi.json`, `/mcp` and `/v1/*` under `/functions/v1/supacms/`, connects as `supacms_runtime` through the transaction pooler (`DATABASE_POOL_MAX` defaults to 3), and verifies Supabase Auth JWTs itself.
- The Free setup installs `ops/realtime-delivery.sql` so Postgres broadcasts the final publication fingerprint directly through Realtime. This covers worker changes and multi-entry releases. See [native delivery and monitoring](docs/HOSTED.md#native-delivery-and-monitoring).
- `ops/pg-cron-tick.sql` checks for due work every minute and calls `POST /v1/internal/tick` only when needed with a `WORKER_SECRET` read from Vault. Each tick drains up to 25 scheduled releases, expirations and webhook deliveries.
- With `SUPACMS_REALTIME_ENABLED=true` on the function (`SUPABASE_REALTIME_ENABLED` on a Node server), publication changes broadcast `{ version }` (the same value as `GET /v1/content-version`) on topic `supacms:delivery`, event `delivery_version`, after commit. Polling remains the fallback.

Full steps and the verification boundary are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#run-entirely-inside-supabase).

## Supabase connection

Copy `.env.example` to `.env`, set `DATABASE_URL` to a direct Postgres or session-pooler connection, then run migrate, token, and dev as above. The same SQL migration and operations run through `pg`. Configure verified TLS in the connection string, and a CA where required. The adapter never disables certificate verification.

The migration needs a role allowed to create a schema, tables, and trigger function. The initial API uses a trusted backend connection with access to `cms` (the migration owner works for evaluation). Keep that credential server-side and do not expose `cms` through PostgREST. RLS is enabled without client policies, and PUBLIC privileges are revoked. This is a private backend schema, not Supabase Auth user-level RLS. A restricted runtime role is supplied in `ops/runtime-role.sql`; Supabase JWT identity mapping is implemented. See `API-EXPANSION.md` for setup.

No hosted Supabase project was provisioned or changed. Hosted connection behavior still needs verification against your project. Tests use actual embedded PostgreSQL; its serialized transactions do not simulate multi-connection server contention.

## Content semantics

- Create a model with JSON Schema, then create entries: revision 1 starts unpublished.
- Replace data with `expected_revision` to create a new immutable draft revision.
- Publish an exact revision using `expected_published_revision` (null initially).
- `/v1/content` delivers published content publicly; `/v1/entries` requires management credentials and reads drafts.
- List endpoints support `limit` (1–100), `after` (last entry ID), and optional `model`. Ordering is lexicographic by entry ID.
- Schema versions are immutable. New writes use the newest schema. Existing revisions retain their schema version. Schema evolution does not migrate content automatically.
- Restoration creates a new draft validated against the current model. Publishing an existing historical revision is permitted and uses its original schema version.

Management mutations require `Idempotency-Key`, except preview-session creation, read-only changeset validation, credential issuance, webhook registration, and upload-URL signing. The OpenAPI contract marks the exact requirements. Replays with the same actor, key, method, path, and JSON serialization return the original response. Changed requests return 409. Authorization is rechecked on replay. The retention maintenance endpoint removes expired idempotency results with a minimum seven-day retry window.

Errors use `{ "error": { "code": "...", "message": "...", "details": ... } }`; validation details contain JSON field paths.

Supported schema profile: JSON Schema 2020-12, object root, nested objects, arrays, local `$defs`, and standard formats. External refs, recursive schemas, regex keywords, and dynamic refs are excluded. Schemas are limited to 32 KB; requests to 256 KB. Local `$defs` and pinned shared components expand into each immutable model version. Explicit reference and asset annotations enforce relationship integrity.

### Example

Set `CMS_TOKEN` to your issued token.

```sh
curl http://127.0.0.1:4310/v1/models \
  -H "Authorization: Bearer $CMS_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: page-model-1' \
  --data '{"id":"page","schema":{"type":"object","additionalProperties":false,"required":["heading"],"properties":{"heading":{"type":"string","minLength":1}}}}'

curl http://127.0.0.1:4310/v1/entries \
  -H "Authorization: Bearer $CMS_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: homepage-1' \
  --data '{"id":"homepage","model":"page","data":{"heading":"Hello from supaCMS"}}'

curl http://127.0.0.1:4310/v1/entries/homepage/publish \
  -H "Authorization: Bearer $CMS_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: publish-homepage-1' \
  --data '{"revision":1,"expected_published_revision":null}'

curl http://127.0.0.1:4310/v1/content/homepage
```

## Preview integration

See [PREVIEW-API.md](PREVIEW-API.md) for shared public/preview SDK loaders, target discovery, session inspection, cookie entry/exit handlers, scoped live invalidation, release readiness, and upgrade instructions (run `npm run supabase:init`, or `npm run migrate` and re-run `ops/runtime-role.sql`, after upgrading). This keeps the API headless and provides the integration boundary for the next example application.

## Preview semantics

1. Register a trusted HTTPS application URL at `POST /v1/preview-targets`. Localhost HTTP is permitted.
2. Create a session at `POST /v1/preview-sessions` with `target`, `entry`, optional `mode` (`snapshot` by default), and `expires_in` (60–3600 seconds).
3. The launch URL carries a one-use code valid for 60 seconds. The target application's backend exchanges it at `POST /v1/preview-exchanges`, stores the preview token in its session, then redirects to remove the code. Redact codes from deployment access logs.
4. Read `/v1/preview/content/{id}` with that token. It cannot authorize management requests. The creator or an admin can revoke the session.

For a multi-entry release, also provide `release` when creating the preview session. Release previews require snapshot mode and overlay the release's exact revisions on the published baseline captured when the release was staged. The root must belong to that manifest. Later draft edits and publications do not change it.

**Snapshot:** captures all published revision pointers plus the selected root draft in one transaction. Unrelated drafts and later publications are excluded. Related entry reads use the same captured manifest.

**Live:** resolves the latest published pointers plus the selected root draft on each request. Unrelated drafts remain excluded. Separate live requests can observe intervening saves; snapshots guarantee stable cross-request revision sets.

Responses include entry/revision/field-base source metadata. The lab attaches `data-cms-*` attributes; automated overlays are not implemented. Responses are `no-store`. No CORS is enabled by default; integrate through a same-origin application backend.

Snapshots pin content revisions and the immutable asset IDs inside them. Locale-aware content and preview route resolution are implemented. Application-build pinning and component source maps remain outside the core. Static sites still need a preview renderer or preview build. The core does not infer presentation from content.

## Changesets and releases

Propose up to 50 operations with `POST /v1/changesets`:

```json
{
  "id": "spring-copy",
  "operations": [
    { "action": "entry.replace", "entry": "homepage", "expected_revision": 1, "data": { "heading": "Spring is here" } },
    { "action": "entry.create", "entry": "announcement", "model": "page", "data": { "heading": "Introducing our spring release" } }
  ]
}
```

- `GET /v1/changesets/spring-copy/diff` returns JSON-pointer field differences against captured source data. Arrays are replaced as units. These are review records with before/after values, not an RFC 6902 patch payload.
- `POST /v1/changesets/spring-copy/validate` with `{}` checks revisions and schemas without changing content. Invalid data returns `valid: false` and indexed errors. Validation is not cached.
- `POST /v1/changesets/spring-copy/commit` with `{}` rechecks every precondition under transaction locks, then writes all revisions or none. Invalid content returns 422; stale revisions or schemas return 409.
- Changeset payloads are immutable. To fix a proposal, submit a new ID. Committing an already committed changeset returns its recorded result without writing again.

Stage a release using the exact revisions returned by commit:

```json
{
  "id": "spring-release",
  "entries": [
    { "entry": "homepage", "revision": 2, "expected_published_revision": 1 },
    { "entry": "announcement", "revision": 1, "expected_published_revision": null }
  ]
}
```

Send this to `POST /v1/releases`. Preview it with `release: "spring-release"`, then publish with `POST /v1/releases/spring-release/publish` and `{}`. All selected publication pointers update in one transaction; one stale pointer rejects the whole release. Newer unreviewed drafts remain drafts. Repeating an already completed publication returns the release status without rolling back later publications.

Release membership and revisions cannot be edited through the API: create another release to change them. A release preview freezes unrelated published baseline content for review; publishing changes only the selected entries, so unrelated content may have changed on the public site meanwhile. Enable the independent approval policy below to require review before publication.

## Scheduled publication

Apply `migrations/001_init.sql` with `npm run migrate` (or `npm run supabase:init`) before starting the API. The API and local demo run a scheduler automatically; inside Supabase, the `pg_cron` tick replaces it with up to one minute of latency. The API's default poll interval is one second; execution occurs on or after the requested instant, subject to load and availability. No publication happens while all workers are stopped. Pending jobs persist in PostgreSQL and catch up after restart.

Create an immutable release first, then call:

```http
POST /v1/releases/spring-release/schedule
Authorization: Bearer <publisher-token>
Idempotency-Key: spring-schedule-1
Content-Type: application/json
```

```json
{
  "scheduled_for": "2030-09-15T09:00:00-05:00",
  "expected_version": 0
}
```

This schedules 9 a.m. at UTC−05:00 (14:00 UTC). Timestamps require an explicit offset or `Z`; timezone-less local times, unknown `-00:00` offsets, invalid dates, and past times are rejected. Clients should resolve a named timezone such as `America/Chicago` for the chosen date, including daylight-saving rules, before submitting. This is a one-time schedule, not a recurring calendar rule. The original timestamp is retained and the execution instant is stored as `timestamptz`.

- `GET /v1/releases/{id}/schedule` returns timing, version, status, attempt count, and structured failure details.
- To reschedule, call the same scheduling endpoint with the current `expected_version` and a new timestamp. `0` means no schedule exists yet. The frozen release contents do not change.
- `DELETE /v1/releases/{id}/schedule` with `{ "expected_version": 1 }` cancels a pending job. Cancellation leaves drafts, previews, and published content alone.
- `GET /v1/release-schedules?status=failed` lists failures. Listing accepts `status`, `limit`, and `after` (release ID).
- Scheduling, rescheduling and cancellation require `content:publish` or `admin`; reads require `content:read` or `admin`.
- The worker rechecks the scheduling identity's publication grant. Revocation or removal of that grant fails the pending job instead of publishing.
- Conflicting publication pointers fail the entire release. Inspect the error and stage a new release against the correct pointers; rescheduling the same stale release does not resolve a conflict.
- Database publication errors roll back content and audit writes before recording retry state. They retry with delays of 5, 10, 20 and 40 seconds, then fail after the fifth attempt. Transaction serialization/deadlock errors retry on a later tick without consuming a content attempt.
- Explicit manual release publication is allowed before the scheduled time and marks its pending job published. Published releases cannot be scheduled again.

Cancellation and execution serialize on the release row. If execution wins the race, cancellation cannot undo publication. Multiple PostgreSQL workers use row locks with `SKIP LOCKED`, and publication plus job completion are atomic. No long-lived claim survives a worker crash.

For a separate hosted worker, set `SCHEDULER_ENABLED=false` on API instances and run `npm run worker` with the same `DATABASE_URL`. `npm run worker -- --once` processes up to 25 publications, 25 expirations, and 25 webhook deliveries, then exits, suitable for an external scheduler. `POST /v1/internal/tick` (bearer `WORKER_SECRET`) does the same over HTTP for `pg_cron`. Do not launch a separate worker against an embedded database directory. `SCHEDULER_INTERVAL_MS` accepts 100–60000 milliseconds.

Scheduled publication changes what the CMS delivery API returns. Connect the durable publication webhooks below to your static-site builder or CDN invalidation handler. Hosted Supabase and multi-process PostgreSQL execution still need deployment verification.

## Reusable components and references

Register an object schema at `POST /v1/components` with `{ "id": "hero", "version": 1, "schema": { ... } }`. Versions are consecutive and immutable. Discover them with `GET /v1/components`. Insert a component into a model using:

```json
{
  "type": "object",
  "properties": {
    "hero": { "x-cms-component": { "id": "hero", "version": 1 } },
    "author": { "type": "string", "x-cms-reference": "author" },
    "image": { "type": "string", "x-cms-asset": true }
  }
}
```

Here `author` is an entry ID of model `author`, and `image` is a finalized asset ID. Missing or wrong-model references and unfinalized assets fail validation before saving. References can point forward to entries created in the same atomic changeset. Publishing requires targets to be public already or included in the same release. `GET /v1/entries/{id}/references` reports draft outgoing and published incoming links. Responses contain IDs; clients resolve references using the public or scoped preview API. Component registry updates never alter existing model versions or content.

## Supabase Storage assets

Configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_STORAGE_BUCKET` in the CMS server environment. Create a **private bucket**, set its file-size limit to at most 50 MiB, and give application clients no overwrite/delete policies on CMS paths. The CMS checks bucket privacy and size limits when signing URLs or inspecting uploads. No bucket is created automatically.

1. Reserve with `POST /v1/assets`: `{ "id": "hero-image-v1", "mime_type": "image/png", "size": 12345, "metadata": { "alt": "A mountain lake" } }`.
2. Call `POST /v1/assets/hero-image-v1/upload-url` with `{}`. Upload the exact bytes using Supabase’s `uploadToSignedUrl(path, token, file, { contentType: "image/png" })` or the returned signed upload URL. Signing uses `upsert: false`.
3. Call `POST /v1/assets/hero-image-v1/finalize` with `{}`. The server reads Storage metadata, checks actual size and MIME type, and freezes the asset metadata and object path. A pending asset cannot be referenced by content.
4. Reference its ID in an `x-cms-asset` field. For a replacement, create a new asset ID; older revisions and previews keep their original asset IDs.

`GET /v1/assets` paginates reservations and ready assets; `GET /v1/assets/{id}` reads metadata. `GET /v1/assets/{id}/url` signs a 60-second management download. Public URLs use `/v1/content/assets/{id}/url` and require a current published reference. Preview URLs use `/v1/preview/assets/{id}/url` with a preview bearer token and require a reference in that session’s revision set. Image URLs accept `width`, `height` (1–2500), and `resize` (`cover`, `contain`, `fill`), passed to Supabase’s native transformation service; your Supabase plan must support it.

Previously signed URLs remain usable until their short expiration, even after content or previews are revoked. Immutability assumes the trusted bucket operator does not overwrite or delete objects outside the CMS. Upload finalization checks Storage metadata; malware scanning, abandoned-upload cleanup, and asset garbage collection are not included.

## Independent approvals

Enable the project policy with `PUT /v1/policy`:

```json
{ "require_approval": true, "expected_version": 1 }
```

When enabled, individual entry publication is blocked; publish a release. A credential with `content:approve` calls `POST /v1/releases/{id}/approve` and `{}`. That identity must differ from both the release creator and every selected revision’s author. The approval covers immutable release revisions, so subsequent drafts cannot slip into the approved publication. The approval is rechecked when a scheduled release executes. Revoking the approval or approver’s credential blocks publication.

Use `GET /v1/releases/{id}/approval` to inspect it and `DELETE /v1/releases/{id}/approval` to withdraw it. Policy updates use optimistic version checks. Independence is between credentials; an operator who can issue credentials remains trusted. Unpublishing requires publication authority and does not need a separate approval.

## Scheduled unpublishing

Call `POST /v1/releases/{id}/expiration` with `{ "scheduled_for": "2030-09-22T09:00:00-05:00", "expected_version": 0 }`. The timestamp must be in the future and after any scheduled publication. This works for staged or published releases. Reschedule with the latest version; cancel with `DELETE /v1/releases/{id}/expiration` and `expected_version`.

Inspect one job at `GET /v1/releases/{id}/expiration`, or discover failures at `GET /v1/release-expirations?status=failed`. Listing supports `limit` and `after`. Manual removal uses `POST /v1/releases/{id}/unpublish` and `{}`.

Removal is atomic and only succeeds while all selected revisions are still live, or all are already absent. A newer publication causes a visible `unpublish_conflict`; nothing is removed. A published entry outside the release referencing its entries also prevents removal. Drafts and immutable preview snapshots remain available. The release’s `published` state is historical; the expiration record and live pointers reflect removal.

Workers recheck publication grants and model scope, retry database failures up to five times, and report conflicts without retrying destructive work. If workers resume after both ends of a publication window, they reject the missed publication instead of briefly exposing expired content. Timing is worker-driven, so an existing live publication remains served while all workers are down.

## Durable signed webhooks

Configure `WEBHOOK_ALLOWED_HOSTS` as a comma-separated list of permitted destination hosts and `WEBHOOK_ENCRYPTION_KEY` as a persistent, securely backed-up 32-byte base64 key. The environment example includes a generation command. Register with `POST /v1/webhooks`:

```json
{
  "id": "site-rebuild",
  "url": "https://hooks.example.com/rebuild",
  "topics": ["release.publish", "release.unpublish", "release.schedule.failed", "release.expiration.failed"]
}
```

The registration returns a signing secret once; store it in the receiver. The database stores only an encrypted copy. Supported topics also include `entry.publish`, `entry.unpublish`, and `asset.ready`. Events and delivery records are inserted inside the content transaction, so rolled-back publication cannot emit a successful event.

The worker sends `{ id, type, resource, detail, occurred_at }` as JSON with `X-SupaCMS-Event` and `X-SupaCMS-Signature`. Verify the signature over the **raw request body** using `verifySignature` from `src/webhooks.ts`: it checks HMAC-SHA256 over `timestamp.rawBody` and a five-minute timestamp tolerance. The header format is `t=<unix-seconds>,v1=<hex-signature>`.

Delivery is **at least once**, without a cross-event ordering guarantee. Receivers must deduplicate by event ID and fetch current CMS content when rebuilding. Success is any 2xx response. Failures back off from 5 seconds and stop after eight attempts; a 30-second lease allows crash recovery. HTTPS destinations must remain allowlisted and resolve to public IPv4 addresses. DNS is checked and pinned for each connection; redirects are rejected.

`GET /v1/events` and `GET /v1/webhooks/{id}/deliveries` accept `after` (event ID) and `limit`. `GET /v1/webhooks` lists subscriptions without secrets. Disable with `POST /v1/webhooks/{id}/disable`; requeue terminal failures with `POST /v1/webhooks/{id}/retry`. Both use `{}`. New subscriptions receive future events only. Event retention, subscription editing, and signing-key rotation are not implemented.

The API and standalone worker run delivery automatically when the encryption key is configured. Multiple workers are supported by database leases. No outbound hooks are sent unless a subscription has been explicitly registered.

## Built-in site blocks

See [the demo portability audit](docs/DEMO-PORTABILITY.md) for the shared menu workflow, reusable SDK features and site integration requirements.

Use [the site block library](packages/client/README.md#built-in-site-blocks) to render navigation menus, carousels, forms, FAQs and calls to action on an existing site. Import `@supacms/client/blocks` for the browser or server, and `@supacms/client/blocks.css` for optional styles. The [Fieldnotes article template](examples/fieldnotes/src/pages/journal/%5Bslug%5D.astro) and [form route](examples/fieldnotes/src/pages/supacms/forms.ts) use the same package outside Studio.

## TypeScript SDK and MCP

Generate the checked-in contract and types with `npm run sdk:generate`. The SDK has typed route names, methods, request bodies, parameters, responses, and explicit retry keys:

```ts
import { SupaCMS, CMSApiError } from './src/sdk.js';
const cms = new SupaCMS('http://127.0.0.1:4310', process.env.CMS_TOKEN);
const draft = await cms.request('post', '/v1/entries', {
  body: { id: 'homepage', model: 'page', data: { heading: 'Hello' } },
  idempotencyKey: 'homepage-create-1',
});
const publicPage = await cms.request('get', '/v1/content/{id}', {
  path: { id: 'homepage' }, token: null,
});
```

Public reads omit the management token with `token: null`; preview reads provide their preview token. Dynamic content fields use the model’s JSON Schema at runtime. `CMSApiError` includes `status`, `code`, and `details`. Requests have a 30-second default timeout and reject redirects; pass an `AbortSignal` to override. Retries are explicit: reuse the same idempotency key and identical body after a transport interruption.

Build the standalone launcher with `npm run mcp:pack`, install `dist/supacms-mcp-1.1.1.tgz` in a consumer directory, and configure its `supacms-mcp` executable with `CMS_URL` and an agent-specific `CMS_TOKEN`. It requires Node 22+ and no source checkout or tsx. See [package setup](packages/mcp/README.md). `npm run mcp:verify` tests a clean install over real stdio. The source launcher remains available for development.

MCP tools are generated from the same OpenAPI contract, each under a stable semantic name defined in `src/mcp-groups.ts` (for example `propose_changeset`, `review_changeset`, `commit_changeset`, `publish_release`). `create_entry` accepts `body` and an optional `idempotency_key`; `get_entry` accepts `path: { id }`. When `idempotency_key` is omitted the MCP server generates a fresh key per call; pass your own to make a retry return the original result instead of writing twice. Tools expose required scopes and read/write annotations, validate their arguments, and return structured API errors. Every call goes through the HTTP API’s authorization and transaction rules. The MCP process never connects directly to Postgres or receives a Supabase service-role key. Preview-reading tools require an explicit `preview_token`.

The API also serves MCP over stateless Streamable HTTP at `/mcp` (`POST`; `GET` returns 405 because no server-initiated stream exists). Send `Authorization: Bearer <token>` with a management token or a Supabase Auth JWT that has a CMS identity grant; requests without a valid credential get `401` before any MCP handshake. `?profile=editorial` (default) or `?profile=full` selects the catalog. Each tool call is replayed in-process through the HTTP API with the caller's exact `Authorization` header, so scopes, model and field policies and rate limits (the management bucket) apply unchanged. Because the endpoint is stateless, `discover_cms_tools` returns the selected group's full tool definitions, which can then be called directly by name.

## Verification

```sh
npm run format:check
npm run check
npx playwright install chromium
npm run test:browser
```

Alternatively set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to a local Chrome binary. Browser tests cover save, publication, snapshot stability, launch exchange, HttpOnly cookies, and narrow-screen layout. They generate `preview-lab.png`.

`npm run format:check` verifies Prettier formatting. `npm run check` passes TypeScript checking and the core test suite. Verification includes unit tests, embedded PostgreSQL API tests, fault injection, typed SDK requests, MCP exchanges and independent evaluation-state checks. Storage and outbound webhook transports use test doubles. `npm run mcp:verify` separately verifies the installed package over real stdio. `npm run eval:local` runs six scripted scenarios; it does not measure LLM task success. `npm run eval:agent` runs operator-configured LLM evaluation trials against the MCP server (`evals/llm-driver.ts`). The Astro production-build browser scenario has its own `npm run test:astro` command; hosted Supabase verification remains separate.

## Remaining integration work

Supabase Auth/JWT mapping, a restricted runtime role, request/query budgets, polling invalidation, an Edge Function entrypoint, a `pg_cron` tick and an optional Realtime broadcast are implemented. The Supabase-native path is verified locally against a `supabase start` stack (`supabase functions serve`, `pg_cron` tick, Storage, Realtime, `/mcp`, and local Supabase Auth JWTs inside the function); `supabase functions deploy` to a hosted project remains unverified. Framework preview adapters and the preview inspection dock are implemented with local evidence. A hosted contention/load harness is included but needs staging credentials. Website ingestion is still a separate future client of this API. SDK and MCP archives support local installation; npm publication remains pending.

## Open-source foundations

[Hono](https://github.com/honojs/hono) supplies routing; [Ajv](https://github.com/ajv-validator/ajv) validates schemas; [node-postgres](https://github.com/brianc/node-postgres) connects to Postgres; [PGlite](https://github.com/electric-sql/pglite) provides embedded PostgreSQL; [Playwright](https://github.com/microsoft/playwright) verifies browsers. The official [Supabase JS client](https://github.com/supabase/supabase-js) handles private Storage and native image transforms. [openapi-typescript](https://github.com/openapi-ts/openapi-typescript) generates SDK types, and the official [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) supplies the agent protocol.

Preview references: [Sanity Visual Editing](https://github.com/sanity-io/visual-editing) and [Payload saved-draft refresh](https://payloadcms.com/docs/live-preview/server). No Sanity or Payload source has been copied into this slice. Dependency licenses remain with their packages; `supaCMS` itself is licensed under the [MIT License](LICENSE).

## Showcase and CMS-powered demo

The sibling `supacms-site` project contains the product showcase and Fieldnotes editorial demo. To seed its local CMS database and export published content, run `node --import tsx scripts/export-site.ts ../supacms-site` from this package. The script preserves existing records and drafts, publishes newly seeded records as a release, and exports only public content. Its persistent development database is `.showcase-data/`; no hosted Supabase project is needed or modified.

The export command supports build-time snapshots. The current dogfood setup reads the CMS API at request time; see `DOGFOOD.md` for that integration. Its separate `content:refresh` command remains available for export workflows.

## Expanded content API

See [API-EXPANSION.md](API-EXPANSION.md) for stable internal/external links, Portable Text, precise queries and patches, field/ownership policies, localization, migrations, environment promotion, asset families and cleanup, hooks, subscriptions and generated model contracts. The guide includes current boundaries, Supabase setup and recovery procedures.

## Astro Fieldnotes demo

The real publication and interactive workshop lives in [examples/fieldnotes](examples/fieldnotes/README.md). Run `npm run demos` after its one-time seed, then open http://127.0.0.1:4321/workshop to try the preview dock, real drafts, releases, Auth, Storage, and the feature ledger.

## Optional client SDK

The distributable SDK lives in [packages/client](packages/client/README.md). It provides `@supacms/client`, `/delivery`, `/server`, `/preview`, `/tanstack`, `/astro`, and `/next` exports, with no runtime dependencies. The framework-neutral delivery layer provides typed collections, route/revision metadata, safe rich-text rendering, and cache dependencies. Astro 7 build-time and request-bound live loaders are included; the Fieldnotes sample uses native collections for public, live draft, and frozen preview pages. The HTTP API remains fully usable without the SDK.

```sh
npm ci --prefix packages/client
npm run sdk:check
npm run sdk:pack
```

The archive is written to `dist/supacms-client-1.1.1.tgz`. It is not published to npm. Fieldnotes uses the package through a local file dependency; rebuild the SDK after changing package source. Its [SDK demonstration](http://127.0.0.1:4321/sdk) exercises both Astro loaders. See the package README for framework examples and preview caching boundaries.
