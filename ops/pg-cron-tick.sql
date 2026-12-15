-- Drive supaCMS scheduled publication, expiration and webhook delivery from inside Supabase:
-- pg_cron checks each minute and calls the Edge Function through pg_net only for due work. No external worker needed.
--
-- Prerequisites (run once, as the project owner, in the SQL editor):
--   1. Deploy the function:  supabase functions deploy supacms --no-verify-jwt
--      (--no-verify-jwt is required: the gateway would otherwise reject the worker secret.)
--   2. Set the same secret on the function:  supabase secrets set WORKER_SECRET=<random value>
--   3. Store the secret and project URL in Vault. Do this interactively; never commit the values:
--        select vault.create_secret('<the WORKER_SECRET value>', 'supacms_worker_secret');
--        select vault.create_secret('https://<project-ref>.supabase.co', 'supacms_project_url');
--
-- Then run this file. Re-running it replaces the job in place (cron.schedule upserts by name).

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'supacms-tick',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'supacms_project_url')
      || '/functions/v1/supacms/v1/internal/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'supacms_worker_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  )
  -- Match the worker's eligibility checks. Claiming and retries stay in the worker.
  WHERE EXISTS (
    SELECT 1 FROM cms.release_schedules
    WHERE status = 'scheduled' AND scheduled_for <= now() AND next_attempt_at <= now()
  ) OR EXISTS (
    SELECT 1 FROM cms.release_expirations
    WHERE status = 'scheduled' AND scheduled_for <= now() AND next_attempt_at <= now()
  ) OR EXISTS (
    SELECT 1 FROM cms.deliveries d JOIN cms.webhooks w ON w.id = d.webhook_id
    WHERE d.state = 'pending' AND w.enabled AND d.next_attempt_at <= now()
      AND (d.lease_until IS NULL OR d.lease_until < now())
  );
  $$
);

-- Inspect recent tick responses ({"schedules":n,"expirations":n,"webhooks":n}):
--   select status_code, content, created from net._http_response order by created desc limit 10;
-- Remove the job:
--   select cron.unschedule('supacms-tick');
