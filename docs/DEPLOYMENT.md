# Deploy one supaCMS project

For a new disposable project, use the [Supabase Free setup and staging checks](HOSTED.md).

This is the deployment recipe for supaCMS 1.1.1. There are two shapes:

- **Entirely inside Supabase** (v1.0): the API runs as a Supabase Edge Function, `pg_cron` drives scheduled publication, expiration and webhooks through `POST /v1/internal/tick`, and optional Realtime broadcasts announce delivery changes. No external server is required.
- **Portable Node service**: the same API as a long-lived Node process or container, plus a durable worker.

Hosting-provider configuration, domain names, and hosted acceptance remain open in [LAUNCH.md](LAUNCH.md). No hosted database is provisioned by these files.

> **Verification boundary.** The in-Supabase path has been exercised locally only, against a local `supabase start` stack (Supabase CLI 3.2, `edge-runtime` 1.79.1, PostgreSQL 17). Tested there: `supabase:init` (migration, runtime role and password, private bucket creation, Auth email lookup, token issue, re-runs), the function under `supabase functions serve` through the local gateway as `supacms_runtime`, the Vault + `pg_cron` + `pg_net` tick publishing a scheduled release, Storage via `SUPACMS_STORAGE_BUCKET`, Realtime broadcasts received by a subscriber, and `/mcp`. The zero-config local paths were exercised with Supabase CLI 2.117 (`edge-runtime` 1.74.3): `supabase:init --local`, `dev:supabase`, and `functions serve` with no env file. In both, a real ES256 JWT from local Supabase Auth reached `/v1/me` once mapped, a tampered one was rejected, and the API connected only as `supacms_runtime`. Nothing has been deployed with `supabase functions deploy` to a hosted project. Verify on a staging project before relying on it.

## Local Supabase development

Without Docker, `npm run migrate`, `npm run token -- local-admin admin` and `npm run dev` run the API on embedded PostgreSQL (see [Quickstart](QUICKSTART.md#start-an-empty-project)). For a real local Supabase stack:

Run `supabase start` from the repository root (which includes `supabase/config.toml` with `cms` excluded from PostgREST and `[functions.supacms] verify_jwt = false`), then one command; together they give a working stack with no keys, `.env` file or `--env-file`:

```sh
supabase start
npm run dev:supabase                                 # Node API + scheduler + webhooks on :4310
# or, for the Edge Function:
npm run supabase:init -- --local
supabase functions serve supacms --no-verify-jwt     # http://127.0.0.1:54321/functions/v1/supacms/
```

`--local` (and `dev:supabase`) read `supabase status -o env` from the current directory, from `local-stack/` when it holds a CLI project, or from `--workdir <dir>`. Local values replace any `DATABASE_URL`/`SUPABASE_*` in the environment or `.env`, so a hosted project is never mixed in. Then they:

- run the owner-level setup with the stack's `DB_URL`;
- set the `supacms_runtime` password to the local-only default `supacms_local_dev`;
- create the private `cms-assets` bucket;
- issue a `local-admin` admin token, printed once (choose another id with `--issue-token`).

Without `--local`, `supabase:init` also falls back to a running local stack when `DATABASE_URL` is unset.

- **Node** (`dev:supabase`): connects as `supacms_runtime` with that password. It sets `SUPABASE_URL`, the publishable (or anon) key, the service-role key, `SUPABASE_STORAGE_BUCKET=cms-assets` and `SUPABASE_REALTIME_ENABLED=true`. It allows CORS from `localhost`/`127.0.0.1` on ports 3000, 4321 and 5173 unless `CORS_ALLOWED_ORIGINS` is set.
- **Edge Function**: zero-config mode triggers only when `SUPABASE_URL` is exactly `http://kong:8000`, the CLI's internal gateway, which a hosted project never uses. With no `DATABASE_URL`, the function rewrites the injected owner `SUPABASE_DB_URL` to `supacms_runtime` with the local password; it never connects as `postgres`. Storage defaults to `cms-assets` and Realtime to on; `SUPACMS_STORAGE_BUCKET` and `SUPACMS_REALTIME_ENABLED=false` override them. A `DATABASE_URL` always wins.

## Run entirely inside Supabase

1. **Initialize the database and project resources** with the owner (migration) connection string. This applies `migrations/001_init.sql`, installs the `supacms_runtime` role from `ops/runtime-role.sql`, checks or creates the private Storage bucket, maps an Auth user to a CMS admin identity, issues a bootstrap token, and runs a readiness check. It is idempotent and never prints passwords, service keys or connection strings.

   ```sh
   DATABASE_URL='<owner connection string>' \
   SUPACMS_RUNTIME_PASSWORD='<new runtime password>' \
   SUPABASE_URL=https://<project-ref>.supabase.co \
   SUPABASE_SERVICE_ROLE_KEY='<service role key>' \
   SUPABASE_STORAGE_BUCKET=cms-assets \
   npm run supabase:init -- --create-bucket --admin-email you@example.com --issue-token bootstrap-admin
   ```

   | Flag | Effect |
   | --- | --- |
   | `--create-bucket` | Creates the bucket as private with a 50 MiB file limit if missing. Without it, a missing, public or unlimited bucket fails the run. |
   | `--admin-subject <uuid>` / `--admin-email <email>` | Grants `admin` to that Supabase Auth user (email resolved through the Auth Admin API; exactly one match required). Re-runs leave an existing mapping unchanged. |
   | `--admin-id <id>` | Credential id for that grant (default `supabase-admin`). |
   | `--issue-token <id>` | Issues a management token once and prints it once. Re-runs skip an existing id and never reprint it. |
   | `--token-scopes <a,b>` | Scopes for `--issue-token` (default `admin`). |

   Storage and Auth steps are skipped when `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_STORAGE_BUCKET` are unset. The password is passed as a bind parameter and applied with `format('%L')` inside a `DO` block.

2. **Deploy the Edge Function** from the repository root. supaCMS verifies Supabase Auth JWTs and its own scoped tokens itself, so the gateway's JWT check must be off (it would also reject the worker secret):

   ```sh
   supabase secrets set --project-ref <project-ref> \
     DATABASE_URL='postgres://supacms_runtime.<project-ref>:<runtime password>@<pooler-host>:6543/postgres' \
     WORKER_SECRET='<worker secret>' \
     SUPACMS_STORAGE_BUCKET=cms-assets
   supabase functions deploy supacms --no-verify-jwt --project-ref <project-ref>
   ```

   Function secrets cannot start with `SUPABASE_` (the CLI skips them), so the function reads `SUPACMS_STORAGE_BUCKET` and `SUPACMS_REALTIME_ENABLED`, falling back to the `SUPABASE_` names that the Node server uses.

   Generate the worker secret once (for example `openssl rand -base64 32`); step 3 stores the same value in Vault. Edge Functions already receive `SUPABASE_URL`, `SUPABASE_ANON_KEY` (used to verify Auth JWTs) and `SUPABASE_SERVICE_ROLE_KEY`; do not use the injected owner-level `SUPABASE_DB_URL` for the API. Use the Supavisor transaction pooler (port 6543); the function uses `SET LOCAL` only and defaults `DATABASE_POOL_MAX` to 3 per isolate. Rate limiting uses the in-memory store per isolate. All routes are served under `https://<project-ref>.supabase.co/functions/v1/supacms/` (`/health`, `/ready`, `/openapi.json`, `/mcp`, `/v1/*`); the entrypoint strips that prefix.

   The Supabase CLI resolves a function's relative imports literally, so it cannot follow the Node-style `./x.js` → `x.ts` imports in `src/`. The function therefore imports `app.bundle.js`, generated from `src/edge.ts` by `npm run edge:build` (esbuild, npm packages left external). `deno.json` pins those packages to the versions in `package-lock.json`. Both files are checked in; `npm test` fails when either is stale after a source or dependency change.

   **Auth JWT issuer.** After `getClaims` verifies the signature against the project's Auth keys, the issuer must equal `SUPABASE_URL/auth/v1` exactly; hosted projects use `https://<project-ref>.supabase.co/auth/v1` (not yet verified on a hosted project). Local `supabase functions serve` is the one exception. It injects `SUPABASE_URL=http://kong:8000`, while local Auth issues `iss=http://127.0.0.1:<port>/auth/v1`, so only for that exact URL the function accepts `http://127.0.0.1|localhost|kong:<port>/auth/v1`. Set `SUPACMS_AUTH_ISSUER` to require one exact issuer instead, for example behind a custom Auth domain.

3. **Schedule the tick.** Store the worker secret and project URL in Vault (interactively; never commit them), then run [`ops/pg-cron-tick.sql`](../ops/pg-cron-tick.sql) in the SQL editor. Each minute Postgres checks for eligible work. Only when work is due does it send a `pg_net` POST to `/functions/v1/supacms/v1/internal/tick`. Each tick drains up to 25 due scheduled releases, 25 due expirations and 25 webhook deliveries (when `WEBHOOK_ENCRYPTION_KEY` is set) and returns `{ "schedules": n, "expirations": n, "webhooks": n }`. Without `WORKER_SECRET` the tick answers 503; a wrong bearer answers 401. The tick is exempt from the API rate limiter and is not part of the OpenAPI contract or MCP. Scheduled work therefore runs with up to one minute of latency.

4. **Choose one Realtime sender.** The Free setup uses [database broadcasts](../ops/realtime-delivery.sql). For a manual install, run that SQL as the migration owner and set `SUPACMS_REALTIME_ENABLED=false` on the function to disable the duplicate HTTP sender. Leave `SUPABASE_REALTIME_ENABLED` unset on any Node servers. Changes from the Node scheduler, direct database work and the Edge Function all reach the same trigger.

   For an API-only sender, omit the SQL trigger and set `SUPACMS_REALTIME_ENABLED=true` on Edge or `SUPABASE_REALTIME_ENABLED=true` on Node. The API compares the delivery version around writes, then sends a best-effort HTTP broadcast after commit. This covers the HTTP tick. A standalone Node worker bypasses that API.

   Both modes use `supacms:delivery` and event `delivery_version`. Read `payload.version` and refetch through the API. Keep polling `/v1/content-version` as a fallback. See [monitoring and local evidence](HOSTED.md#native-delivery-and-monitoring).

## Services and trust boundaries

| Service | Command | Configuration |
| --- | --- | --- |
| CMS API | `npm start` | Restricted Postgres runtime URL; `HOST=0.0.0.0`; platform `PORT`; `SCHEDULER_ENABLED=false` when using a worker |
| Durable worker | `npm run worker` | Same database, Storage and webhook settings; continuously running process |
| Optional showcase bridge | `npm run showcase` | Same runtime DB; `SHOWCASE_GATEWAY_KEY`; `HOST=0.0.0.0`; platform `PORT`; optional `SHOWCASE_SESSIONS_ENABLED=true` |
| Showcase website | Existing Sites project | `CMS_URL` pointing to the HTTPS showcase bridge; secret `DOGFOOD_KEY` equal to `SHOWCASE_GATEWAY_KEY` |

The API and bridge use the same content data. The bridge authenticates the website server before forwarding calls; management endpoints still require a scoped CMS bearer. `/_dogfood/session` issues isolated, one-hour demo credentials when explicitly enabled. The bridge does not run background jobs. It is optional for independent CMS consumers, but the existing showcase's playground depends on it.

Use a host that runs long-lived Node processes or containers and supports outbound Postgres connections. Place it near the database. The website remains on its existing Sites project. Keep the Astro workshop local; it has no visitor authentication and uses trusted local editor/reviewer identities.

## Portable Node service

### Provision staging first

1. Create a separate managed Supabase staging project. Copy a direct database or session-pooler URL appropriate for the host's networking. Configure verified TLS, supplying the project's CA when required; never disable certificate validation. See [Supabase connection guidance](https://supabase.com/docs/guides/database/connecting-to-postgres).
2. Inject the migration-owner URL as `DATABASE_URL` into a one-off job and run `npm run supabase:init` (see above), or `npm run migrate` followed by `ops/runtime-role.sql`. Startup does not migrate automatically.
3. Build a runtime connection string for `supacms_runtime` (set its password through `SUPACMS_RUNTIME_PASSWORD` with `supabase:init`, or in a private SQL session). Re-run `supabase:init` (or `ops/runtime-role.sql`) after future migrations so new tables are granted. Keep the migration-owner credential out of API and worker services.
4. Create a private Storage bucket, configure its maximum file size to at most 50 MiB, and prevent client overwrites/deletes on CMS paths. Configure the settings below. Do not expose the private `cms` schema through PostgREST.
5. Issue the first CMS administrator token in a one-off job with the runtime DB (`npm run token -- bootstrap-admin admin`). Save it privately and use it to create per-agent, per-model grants with expiration. Use `/v1/identities` for explicit Supabase Auth subject mapping; Auth users do not automatically become CMS administrators.
6. Start API and worker, then check readiness and the staging acceptance matrix. Start the bridge only when the showcase content and required demo models have been installed.

## Environment checklist

Use [.env.example](../.env.example) as the variable inventory. Inject production secrets with the host's runtime secret mechanism; do not bake `.env`, `.dogfood.env`, `.dogfood-admin`, or workshop credentials into images.

| Setting | Where and purpose |
| --- | --- |
| `DATABASE_URL` | Restricted runtime-role URL on API, worker, and bridge; owner URL only for migrations/grants |
| `DATABASE_POOL_MAX` | Maximum Postgres pool connections per process (default `10`; `3` in the Edge Function) |
| `SUPACMS_RUNTIME_PASSWORD` | `supabase:init` only: sets the `supacms_runtime` login password; never logged |
| `WORKER_SECRET` | Bearer secret for `POST /v1/internal/tick`; unset keeps the tick disabled (503) |
| `SUPABASE_REALTIME_ENABLED` | `true` to broadcast delivery-version changes on `supacms:delivery`; needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` |
| `SUPACMS_STORAGE_BUCKET`, `SUPACMS_REALTIME_ENABLED` | Edge Function names for `SUPABASE_STORAGE_BUCKET` and `SUPABASE_REALTIME_ENABLED`, because function secrets cannot start with `SUPABASE_` |
| `HOST`, `PORT` | API/bridge bind to platform interface/port; local default stays loopback |
| `SCHEDULER_ENABLED` | `false` on API with dedicated worker; `true` for a single-process initial deployment |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` | API/bridge asset operations; service-role key stays server-side |
| `SUPABASE_PUBLISHABLE_KEY` | Auth configuration when using JWT identities |
| `SUPACMS_AUTH_ISSUER` | Optional exact Supabase Auth JWT issuer (trailing slash ignored); default is `SUPABASE_URL/auth/v1` |
| `WEBHOOK_ENCRYPTION_KEY` | Stable 32-byte base64 key on API and worker; back it up; replacing it does not rotate existing subscriptions |
| `WEBHOOK_ALLOWED_HOSTS` | Explicit HTTPS webhook destination allowlist on registration/delivery services |
| `API_RATE_LIMIT_PER_MINUTE` | Default 600 for each shared delivery/preview/management bucket; choose from staging measurements |
| `API_RATE_LIMIT_STORE` | Rate-limit store backend (`memory` by default; use `database` for multi-replica deployments) |
| `SHOWCASE_GATEWAY_KEY` | At least 32 characters, randomly generated, on the showcase bridge |
| `SHOWCASE_SESSIONS_ENABLED` | Defaults false; enable only for the isolated public playground after staging checks |
| Website `CMS_URL`, `DOGFOOD_KEY` | HTTPS bridge URL and its matching secret, set through Sites runtime environment |

`SCHEDULER_ENABLED=false` disables the API publication/expiration scheduler, not its webhook worker. API and dedicated worker can both process webhooks safely through database leases. Account for up to 10 database connections per process by default (configurable via `DATABASE_POOL_MAX`). PG connection acquisition times out after five seconds; queries have a fifteen-second client timeout and management transactions use shorter server statement/lock timeouts.

### Portable image

From the source root:

```sh
docker build -t supacms:1.1.1 .
```

The Dockerfile excludes local data/secrets, runs as the Node user, and starts the API directly so termination signals reach it. It deliberately installs tsx because this release runs TypeScript source. Supply runtime `DATABASE_URL`; embedded storage is for the non-container local quickstart. For a worker, override the command to `node --import tsx scripts/worker.ts` and disable the image's HTTP health check on that worker service. For the bridge, override it to `node --import tsx scripts/showcase-server.ts` and supply its key and port.

Pin the built image digest for deployment and rollback. Configure the host to restart failed services and allow graceful termination. The container health check calls `/ready` and includes the bridge key when configured; hosting platforms that ignore Docker HEALTHCHECK need the equivalent HTTP probe themselves.

## Health, monitoring, and maintenance

`GET /health` reports process liveness. `GET /ready` returns 200 only if the runtime role can read the delivery-version row, publication history, model `kind`/`delivery` and entry timestamps from `migrations/001_init.sql`; database failure, missing grants, or an unmigrated schema return 503 without database details. After future migrations, re-run `npm run supabase:init` (or `npm run migrate` plus `ops/runtime-role.sql`) as the migration owner so the runtime role receives grants on newly added tables. Readiness does not test Storage, Auth, webhooks, or the worker, and is not a full schema compatibility check. The bridge protects both paths with `X-Dogfood-Key`.

Monitor public read latency/errors, readiness, service restarts, worker logs, queue age and failed jobs. `/v1/observability` is admin-only and supplies process-local request counters plus database queue counts; it is not an aggregated monitoring backend. Wire host process monitoring and a staging scheduled-publication probe before promising availability. Worker heartbeat metrics remain future work; do not treat API readiness as worker health.

Run `/v1/maintenance/retention` from an authenticated maintenance job, retaining at least seven days of idempotency responses. Configure asset cleanup separately after reviewing its safety window. Playground capacity is 100 active demo credentials, not a total storage quota: published test records persist after credentials expire. Choose edge rate limits and a retained-demo-content policy before public interactive traffic.

## Content cutover and recovery

The current website reads live CMS content. Editing `supacms-site/content/` seed files does not change published guides. Move the reviewed website content, models, references and required assets into the new project, then update the published documentation records using an exact-revision release. Historical local seed scripts assume `.dogfood.env`, localhost, and sibling website files: do not point them at production as an implicit migration.

Content bundles are bounded and omit asset bytes and some relationships/history/state; do not treat an API export as a full project backup. For the showcase migration, inventory published records and asset dependencies first, then choose a reviewed content import or an isolated database-plus-object transfer. Reissue credentials, configure Auth mappings/preview targets, and review copied schedules/webhook destinations before starting workers. Preserve the old private deployment until the new site passes checks.

Back up database state, Storage bytes, and the webhook encryption key separately. Supabase database backups omit Storage object bytes. Restore into an isolated project and verify references, assets, publication pointers and permissions before cutover. See [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).

Rollback application code by restoring the previously verified image and website version only if compatible with the migrated schema. There are no down migrations in this release. Restore data from a verified backup when necessary; never assume older code reverses content publication or a database migration.
