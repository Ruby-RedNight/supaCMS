# Try supaCMS on Supabase Free

This experimental setup creates a dedicated hosted project and deploys the API there. Hosted verification is pending. Use disposable data. For an existing project, follow [the manual deployment guide](DEPLOYMENT.md).

## What you need

- Node.js 22.23.4+ or 24, npm, and a checkout of supaCMS. The locked Supabase CLI bundles the function through the API. Docker is unnecessary.
- A [Supabase Free organization](https://supabase.com/dashboard/organizations) with an available project slot. [Supabase counts Free projects across organizations](https://supabase.com/docs/guides/platform/billing-on-supabase). Copy the slug from the dashboard URL after `/org/`.
- A short-lived [personal access token](https://supabase.com/dashboard/account/tokens) authorized to inspect the plan, create the project, read its pooler settings and API keys, set secrets and deploy functions. Keep it on your computer. A publishable key or an existing CLI login alone won't work.
- A network that allows HTTPS and the Supavisor session pooler on port 5432.

## Create a sandbox

Run `npm ci` in the repository root. Export `SUPABASE_ACCESS_TOKEN` in your shell or put a single line `SUPABASE_ACCESS_TOKEN=your-token` in the ignored file `.env.supacms` with permissions `0600`. Keep it out of source control, browser code and logs.

Replace the slug below. The first command only reads the organization and project list.

```sh
ORG=your-organization-slug
npm run supabase:free -- --org "$ORG" --schedule
```

Review the plan. The default project is `supacms-staging` in Ohio (`us-east-2`). Override with `--name` or `--region` on both commands. To create it, run

```sh
npm run supabase:free -- --org "$ORG" --schedule --apply
```

The command stops on a paid or unknown plan. Supabase enforces project limits at creation. The script never upgrades billing, deletes projects or takes over a matching project. Keep the organization on Free throughout setup.

| Supabase service | How supaCMS uses it |
| --- | --- |
| Postgres and Supavisor | Migrations use an owner session. The function uses the restricted `supacms_runtime` role through the transaction pooler on port 6543 with certificate verification. |
| Edge Functions | Hosts the API at `https://<ref>.supabase.co/functions/v1/supacms`. The app verifies management credentials and Auth JWTs itself. Published public content is anonymous. |
| Storage | Private `cms-assets` bucket with a 50 MiB file limit, signed uploads and short-lived downloads. |
| Auth | Map a Supabase account to CMS permissions. Signing up alone grants no management access. |
| Realtime | Broadcasts a version on `supacms:delivery` after publication. Clients can refetch and check `/v1/content-version`. No drafts travel over this channel. |
| Vault, Cron and pg_net | With `--schedule`, store the worker secret and project URL in Vault and check for due releases, expirations and webhook deliveries each minute. |

Omit `--schedule` to skip the recurring job. The database check runs every minute. Idle checks make zero Edge Function calls. Omitting the flag on a rerun leaves an existing job in place.

The script prints the API URL and local paths. Under `~/.config/supacms/<org>/<name>/`, protect both files like passwords.

- `state.json` contains the project reference, database passwords, worker and webhook secrets and bootstrap administrator credential. Back it up securely.
- `cms.env` contains the URL, bootstrap CMS token and public project settings. Keep this file server-side. The setup never copies the management token into either file.

To grant CMS administrator access, create or invite a user in **Authentication → Users**, verify their identity and confirmed email, then rerun the same setup command with `--admin-email you@example.com`. This reapplies configuration and redeploys the function. Existing identity grants are preserved. Once you have tested a permanent administrator, revoke `bootstrap-admin` through the credentials API. Further bootstrap checks will then fail as intended.

## Verify on staging

With the default project name, run

```sh
ENV_FILE="$HOME/.config/supacms/$ORG/supacms-staging/cms.env"
CMS_VERIFY_STAGING=true npm run verify:hosted -- --env "$ENV_FILE" --full
```

The full check needs the access token and the scheduler. It creates a temporary Auth user, checks login before and after a grant and after revocation, then attempts to delete that user. It uploads a small private object, checks draft isolation, races eight edits against the same revision and expects one winner. It waits up to about 150 seconds for Cron to publish, checks the Realtime version, downloads the signed bytes and times 20 anonymous reads. Avoid unrelated publishes during the test.

Omit `--full` for the basic test with immediate publication and no management token requirement. Both modes retain synthetic content and audit history. Full mode also retains a published test asset and revoked grant. After an interruption, inspect Authentication for a leftover `verify-<uuid>@example.com` user. Record the commit, region, result and p95 in your staging notes. A small read sample does not establish load capacity, monitoring coverage or backup and restore readiness.

## Native delivery and monitoring

The setup installs [a deferred trigger](../ops/realtime-delivery.sql) on the single delivery-version row. At commit, only the last version in a multi-entry publication matches the stored version. The trigger sends its SHA-256 fingerprint using [Supabase database Broadcast](https://supabase.com/docs/guides/realtime/broadcast). Supabase can add its own message UUID. No content rows or editorial identities are sent. No replication of the private CMS tables is required.

The function setting `SUPACMS_REALTIME_ENABLED=false` disables the second, API-side sender. The database continues to broadcast. To switch back to the API sender, drop the trigger with `DROP TRIGGER IF EXISTS supacms_realtime_delivery ON cms.delivery_version` and enable the function setting. A later setup run reinstalls database delivery.

Treat this public channel as an invalidation hint. A client should debounce events and fetch the current published version through the CMS. Never use channel messages to authorize reads or publish changes. For editor presence, use separate [private channels with Realtime authorization](https://supabase.com/docs/guides/realtime/authorization) and enforce CMS grants. Keep editorial writes behind the existing revision and approval checks.

After enabling the scheduler, run [supabase-health.sql](../ops/supabase-health.sql) in SQL Editor. It lists due and failed work, oldest delay, trigger status and the latest [Cron run](https://supabase.com/docs/guides/cron). Check rising delays across multiple runs. A successful Cron run means the SQL ran. Check Edge logs and the response in `net._http_response` to investigate HTTP failures. The query installs no objects or alerts.

### Local verification on December 15, 2026

An isolated Supabase CLI stack with Postgres 17 and Edge Runtime 1.79.1 passed the full check. The function used the restricted role with HTTP broadcasts disabled. Auth login and revocation, private Storage, signed download, scheduled publication through Vault and pg_net, and a live Realtime subscription passed. One of eight competing edits succeeded. Twenty local published reads had a 35 ms p95 in this run. A separate two-entry release produced one matching event. Draft writes and rollback produced none. An idle Cron check dispatched zero HTTP requests.

For a repeat run on a disposable local stack, initialize as in [Deployment](DEPLOYMENT.md), install both SQL scripts, set the Vault project URL to `http://kong:8000` and serve the function with the HTTP broadcaster disabled and a matching worker secret. Use the CLI's loopback API URL for `SUPABASE_URL`, append `/functions/v1/supacms` for `CMS_URL`, and supply the local `CMS_TOKEN`, `SUPABASE_PUBLISHABLE_KEY` and `CMS_LOCAL_SERVICE_KEY` from the local initializer and CLI status. Run `CMS_VERIFY_STAGING=true npm run verify:hosted -- --full`. Only loopback accepts that local key. The test translates the internal Kong download address for the host.

Cloud provisioning, hosted pooler connections, cloud function deployment and hosted performance still need a separate run.

## Recovery and cleanup

- If a project reference was saved, retry with the same organization and name after resolving the reported step. The reference must still match. If creation failed before the reference was saved, check the dashboard first. Only if no project was created, move the incomplete local state aside before retrying. If a project exists, preserve the owner password and use the manual guide.
- For database errors check project health, pooler availability and TLS trust. For scheduling errors check Edge Function logs, `cron.job_run_details` and `net._http_response` in SQL Editor. Never paste secrets or signed URLs into a report.
- Stop the recurring job with `select cron.unschedule('supacms-tick');` in the project's SQL Editor. Revoke the personal access token and remove local copies when finished. To discard all staging records, verify the project reference and delete only that disposable project through the dashboard.
