-- Read-only. Run in the Supabase SQL Editor after installing pg-cron-tick.sql.
-- Cron success confirms the SQL check ran. It cannot confirm Edge execution.
WITH work AS (
  SELECT 'publication' AS kind, status = 'failed' AS failed,
    CASE WHEN status = 'scheduled' THEN greatest(scheduled_for, next_attempt_at) END AS due_at
    FROM cms.release_schedules WHERE status IN ('scheduled', 'failed')
  UNION ALL
  SELECT 'expiration', status = 'failed',
    CASE WHEN status = 'scheduled' THEN greatest(scheduled_for, next_attempt_at) END
    FROM cms.release_expirations WHERE status IN ('scheduled', 'failed')
  UNION ALL
  SELECT 'webhook', d.state = 'failed',
    CASE WHEN d.state = 'pending' AND w.enabled THEN greatest(d.next_attempt_at, d.lease_until) END
    FROM cms.deliveries d JOIN cms.webhooks w ON w.id = d.webhook_id
    WHERE d.state IN ('pending', 'failed')
), scheduler AS (
  SELECT j.active, r.status, r.start_time
    FROM cron.job j
    LEFT JOIN LATERAL (
      SELECT status, start_time FROM cron.job_run_details
      WHERE jobid = j.jobid ORDER BY start_time DESC LIMIT 1
    ) r ON true
    WHERE j.jobname = 'supacms-tick'
)
SELECT kinds.kind, count(*) FILTER (WHERE due_at <= now()) AS due,
  now() - min(due_at) FILTER (WHERE due_at <= now()) AS oldest_delay,
  count(*) FILTER (WHERE failed) AS failed,
  coalesce(s.active, false) AS cron_active, s.status AS last_cron_status,
  s.start_time AS last_cron_start,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'cms.delivery_version'::regclass
          AND tgname = 'supacms_realtime_delivery' AND tgenabled IN ('O','A')) AS native_broadcast
FROM (VALUES ('publication'), ('expiration'), ('webhook')) kinds(kind)
LEFT JOIN work USING (kind) LEFT JOIN scheduler s ON true
GROUP BY kinds.kind, s.active, s.status, s.start_time ORDER BY kinds.kind;
