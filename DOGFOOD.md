# Real Supabase dogfood stack

The showcase reads this real API at request time; no snapshot fallback is used. The gateway at 127.0.0.1:4313 requires X-Dogfood-Key. The unrestricted local API binds only 127.0.0.1:4310. Never expose the latter or PostgreSQL through a public tunnel.

## Start

Restart verification on September 9, 2026: migration 008 and runtime-role grants applied to the real local PostgreSQL database; the API/gateway, scheduler/webhook worker, six Supabase services, and local website started successfully. The expired gateway tunnel was replaced and the existing owner-private Sites version redeployed with the new connection. Local preview contract/version checks and five local website routes passed; hosted homepage, docs, Fieldnotes, and slideshow returned HTTP 200. Verification did not edit content. The tunnel and local processes must remain running.

For upgrades to an existing stack, use the migration-owner connection to run migrations and reapply `ops/runtime-role.sql`. The initializer below is for provisioning and resets the runtime password; do not rerun it merely to refresh grants when existing credentials should be preserved.

1. Start Docker. Run `node node_modules/supabase/dist/supabase.js start --workdir local-stack --exclude studio,postgres-meta,edge-runtime,logflare,vector,supavisor,imgproxy,mailpit`.
2. Write CLI status privately: `umask 077; node node_modules/supabase/dist/supabase.js status --workdir local-stack -o json > /tmp/supacms-local-status.json`.
3. Run `node --import tsx scripts/init-dogfood.ts`. It migrates the CMS schema, configures the restricted runtime role/private bucket, and writes ignored local credentials. It resets the runtime password, so restart existing CMS processes afterward.
4. Run `node --import tsx scripts/dogfood-server.ts` and keep it running.
5. Run `node --import tsx scripts/seed-dogfood.ts`. This publishes missing seed content through HTTP. Existing content is preserved.
6. In the sibling website run `npm run dev`. Verify with `node --import tsx scripts/verify-dogfood.ts` here.

The local project is `supacms-dogfood`, with API port55321 and PostgreSQL port55322. It does not replace other Supabase projects.

On this machine the existing Colima multiplexed Docker connection stalled. A fresh SSH connection forwards `/tmp/supacms-docker.sock` to the VM Docker socket; use `DOCKER_HOST=unix:///tmp/supacms-docker.sock` for the CLI while that forward runs. The underlying containers continue independently.

## Website content

`site-home` references `site-feature` and `site-guide` records. These records have versioned schemas, real CMS references, immutable revisions, routes, and publication state. Fieldnotes uses the journal models and shared authors. Change them with the normal management API and publish the exact revision; a page refresh sees the update.

Bootstrap JSON in the website is installation material only. Rerunning the seed does not overwrite edited content. Maintain subsequent copy with API updates, not by expecting fixture edits to appear automatically.

## Hosted bridge

Run an authenticated gateway tunnel for port4313 only. Configure the website's CMS_URL and secret DOGFOOD_KEY in Sites. The current development tunnel is temporary; a changed URL requires updating the website runtime environment and redeploying. Keep the computer, Docker, API, workers, and tunnel online. Move to a durable Node service and managed Supabase project before promising availability.

Playground credentials expire after one hour and permit only owner-scoped playground content. Publicly published test records are retained. No admin credential is supplied to the browser or hosted website.
