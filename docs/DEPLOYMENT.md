# Deploy one supaCMS project

This is a portable deployment recipe for the self-hosted developer preview. Hosting-provider configuration, domain names, and hosted acceptance remain open in [LAUNCH.md](LAUNCH.md). No hosted database is provisioned by these files.

## Services and trust boundaries

| Service | Command | Configuration |
| --- | --- | --- |
| CMS API | `npm start` | Restricted Postgres runtime URL; `HOST=0.0.0.0`; platform `PORT`; `SCHEDULER_ENABLED=false` when using a worker |
| Durable worker | `npm run worker` | Same database, Storage and webhook settings; continuously running process |
| Optional showcase bridge | `npm run showcase` | Same runtime DB; `SHOWCASE_GATEWAY_KEY`; `HOST=0.0.0.0`; platform `PORT`; optional `SHOWCASE_SESSIONS_ENABLED=true` |
| Showcase website | Existing Sites project | `CMS_URL` pointing to the HTTPS showcase bridge; secret `DOGFOOD_KEY` equal to `SHOWCASE_GATEWAY_KEY` |

The API and bridge use the same content data. The bridge authenticates the website server before forwarding calls; management endpoints still require a scoped CMS bearer. `/_dogfood/session` issues isolated, one-hour demo credentials when explicitly enabled. The bridge does not run background jobs. It is optional for independent CMS consumers, but the existing showcase's playground depends on it.

Use a host that runs long-lived Node processes or containers and supports outbound Postgres connections. Place it near the database. The website remains on its existing Sites project. Keep the Astro workshop local; it has no visitor authentication and uses trusted local editor/reviewer identities.

## Provision staging first

1. Create a separate managed Supabase staging project. Copy a direct database or session-pooler URL appropriate for the host's networking. Configure verified TLS, supplying the project's CA when required; never disable certificate validation. See [Supabase connection guidance](https://supabase.com/docs/guides/database/connecting-to-postgres).
2. Inject the migration-owner URL as `DATABASE_URL` into a one-off migration job. Run `npm run migrate`. Startup does not migrate automatically.
3. Run `ops/runtime-role.sql` as the migration owner after all migrations (and re-run it after upgrading through new migrations such as `009_publication_history.sql`). Set a strong password for `supacms_runtime` in a private SQL session/secret manager. Build a runtime connection string with that role. Keep the migration-owner credential out of API and worker services.
4. Create a private Storage bucket, configure its maximum file size to at most 50 MiB, and prevent client overwrites/deletes on CMS paths. Configure the settings below. Do not expose the private `cms` schema through PostgREST.
5. Issue the first CMS administrator token in a one-off job with the runtime DB (`npm run token -- bootstrap-admin admin`). Save it privately and use it to create per-agent, per-model grants with expiration. Use `/v1/identities` for explicit Supabase Auth subject mapping; Auth users do not automatically become CMS administrators.
6. Start API and worker, then check readiness and the staging acceptance matrix. Start the bridge only when the showcase content and required demo models have been installed.

## Environment checklist

Use [.env.example](../.env.example) as the variable inventory. Inject production secrets with the host's runtime secret mechanism; do not bake `.env`, `.dogfood.env`, `.dogfood-admin`, or workshop credentials into images.

| Setting | Where and purpose |
| --- | --- |
| `DATABASE_URL` | Restricted runtime-role URL on API, worker, and bridge; owner URL only for migrations/grants |
| `DATABASE_POOL_MAX` | Maximum Postgres pool connections per process (default `10`) |
| `HOST`, `PORT` | API/bridge bind to platform interface/port; local default stays loopback |
| `SCHEDULER_ENABLED` | `false` on API with dedicated worker; `true` for a single-process initial deployment |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` | API/bridge asset operations; service-role key stays server-side |
| `SUPABASE_PUBLISHABLE_KEY` | Auth configuration when using JWT identities |
| `WEBHOOK_ENCRYPTION_KEY` | Stable 32-byte base64 key on API and worker; back it up; replacing it does not rotate existing subscriptions |
| `WEBHOOK_ALLOWED_HOSTS` | Explicit HTTPS webhook destination allowlist on registration/delivery services |
| `API_RATE_LIMIT_PER_MINUTE` | Default 600 for each shared delivery/preview/management bucket; choose from staging measurements |
| `API_RATE_LIMIT_STORE` | Rate-limit store backend (`memory` by default; use `database` for multi-replica deployments) |
| `SHOWCASE_GATEWAY_KEY` | At least 32 characters, randomly generated, on the showcase bridge |
| `SHOWCASE_SESSIONS_ENABLED` | Defaults false; enable only for the isolated public playground after staging checks |
| Website `CMS_URL`, `DOGFOOD_KEY` | HTTPS bridge URL and its matching secret, set through Sites runtime environment |

`SCHEDULER_ENABLED=false` disables the API publication/expiration scheduler, not its webhook worker. API and dedicated worker can both process webhooks safely through database leases. Account for up to 10 database connections per process by default (configurable via `DATABASE_POOL_MAX`). PG connection acquisition times out after five seconds; queries have a fifteen-second client timeout and management transactions use shorter server statement/lock timeouts.

## Portable image

From the source root:

```sh
docker build -t supacms:0.1.0 .
```

The Dockerfile excludes local data/secrets, runs as the Node user, and starts the API directly so termination signals reach it. It deliberately installs tsx because this prerelease runs TypeScript source. Supply runtime `DATABASE_URL`; embedded storage is for the non-container local quickstart. For a worker, override the command to `node --import tsx scripts/worker.ts` and disable the image's HTTP health check on that worker service. For the bridge, override it to `node --import tsx scripts/showcase-server.ts` and supply its key and port.

Pin the built image digest for deployment and rollback. Configure the host to restart failed services and allow graceful termination. The container health check calls `/ready` and includes the bridge key when configured; hosting platforms that ignore Docker HEALTHCHECK need the equivalent HTTP probe themselves.

## Health, monitoring, and maintenance

`GET /health` reports process liveness. `GET /ready` returns 200 only if the runtime role can read the migration-008 delivery-version row and migration-009 schema state (`009_publication_history.sql`); database failure, missing grants, or an unmigrated schema return 503 without database details. When upgrading across migrations (including `009_publication_history.sql`), run `npm run migrate` and re-run `ops/runtime-role.sql` as the migration owner so the runtime role receives grants on newly added tables. Readiness does not test Storage, Auth, webhooks, or the worker, and is not a full schema compatibility check. The bridge protects both paths with `X-Dogfood-Key`.

Monitor public read latency/errors, readiness, service restarts, worker logs, queue age and failed jobs. `/v1/observability` is admin-only and supplies process-local request counters plus database queue counts; it is not an aggregated monitoring backend. Wire host process monitoring and a staging scheduled-publication probe before promising availability. Worker heartbeat metrics remain future work; do not treat API readiness as worker health.

Run `/v1/maintenance/retention` from an authenticated maintenance job, retaining at least seven days of idempotency responses. Configure asset cleanup separately after reviewing its safety window. Playground capacity is 100 active demo credentials, not a total storage quota: published test records persist after credentials expire. Choose edge rate limits and a retained-demo-content policy before public interactive traffic.

## Content cutover and recovery

The current website reads live CMS content. Editing `supacms-site/content/` seed files does not change published guides. Move the reviewed website content, models, references and required assets into the new project, then update the published documentation records using an exact-revision release. Historical local seed scripts assume `.dogfood.env`, localhost, and sibling website files: do not point them at production as an implicit migration.

Content bundles are bounded and omit asset bytes and some relationships/history/state; do not treat an API export as a full project backup. For the showcase migration, inventory published records and asset dependencies first, then choose a reviewed content import or an isolated database-plus-object transfer. Reissue credentials, configure Auth mappings/preview targets, and review copied schedules/webhook destinations before starting workers. Preserve the old private deployment until the new site passes checks.

Back up database state, Storage bytes, and the webhook encryption key separately. Supabase database backups omit Storage object bytes. Restore into an isolated project and verify references, assets, publication pointers and permissions before cutover. See [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).

Rollback application code by restoring the previously verified image and website version only if compatible with the migrated schema. There are no down migrations in this release. Restore data from a verified backup when necessary; never assume older code reverses content publication or a database migration.
