import type { RouteKit } from './router.js';
import type { Database } from './db.js';
import { hash } from './auth.js';
import { integer } from './validation.js';

export type RateLimitDecision = {
  allowed: boolean;
  retryAfterSeconds: number;
};

export type MemoryRateLimiter = ((bucket: string, limit: number) => boolean) & {
  check(bucket: string, limit: number): RateLimitDecision;
};

export async function consumeRate(
  db: Database,
  bucket: string,
  limit: number,
  windowMs = 60_000,
): Promise<RateLimitDecision> {
  const row = (
    await db.query(
      `INSERT INTO cms.rate_limits(bucket)
       VALUES ($1)
       ON CONFLICT (bucket) DO UPDATE
       SET requests = CASE
             WHEN cms.rate_limits.window_start < now() - ($2::integer * interval '1 millisecond') THEN 1
             ELSE cms.rate_limits.requests + 1
           END,
           window_start = CASE
             WHEN cms.rate_limits.window_start < now() - ($2::integer * interval '1 millisecond') THEN now()
             ELSE cms.rate_limits.window_start
           END
       RETURNING requests,
                 GREATEST(
                   1,
                   CEIL(
                     EXTRACT(
                       EPOCH FROM (window_start + ($2::integer * interval '1 millisecond') - now())
                     )
                   )
                 )::integer AS retry_after_seconds`,
      [bucket, windowMs],
    )
  ).rows[0];
  return {
    allowed: row.requests <= limit,
    retryAfterSeconds: Number(row.retry_after_seconds ?? Math.max(1, Math.ceil(windowMs / 1000))),
  };
}

export function createMemoryRateLimiter(
  windowMs = 60_000,
  now: () => number = Date.now,
): MemoryRateLimiter {
  const buckets = new Map<string, { windowStart: number; requests: number }>();
  let calls = 0;

  const check = (bucket: string, limit: number): RateLimitDecision => {
    const current = now();
    calls++;
    if (calls % 256 === 0 || buckets.size > 1000) {
      for (const [key, entry] of buckets) {
        if (current - entry.windowStart >= windowMs) {
          buckets.delete(key);
        }
      }
    }

    const existing = buckets.get(bucket);
    if (!existing || current - existing.windowStart >= windowMs) {
      buckets.set(bucket, { windowStart: current, requests: 1 });
      return {
        allowed: 1 <= limit,
        retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
      };
    }

    existing.requests++;
    const remainingMs = Math.max(0, existing.windowStart + windowMs - current);
    return {
      allowed: existing.requests <= limit,
      retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  };

  const limiter = ((bucket: string, limit: number): boolean =>
    check(bucket, limit).allowed) as MemoryRateLimiter;
  limiter.check = check;
  return limiter;
}

export type RequestMetrics = {
  requests: number;
  failures: number;
  total_ms: number;
};

export function registerOperations({ read, write }: RouteKit, metrics: RequestMetrics) {
  read(
    '/v1/content-version',
    undefined,
    'Get a publication fingerprint for live cache invalidation',
    async tx => {
      const row = (
        await tx.query('SELECT version::text AS version FROM cms.delivery_version WHERE id=true')
      ).rows[0];
      return { version: hash(row.version) };
    },
  );

  read('/v1/observability', 'admin', 'Inspect request counters and worker backlog', async tx => ({
    requests: { ...metrics },
    queues: (
      await tx.query(
        'SELECT state, count(*)::integer AS count FROM cms.deliveries GROUP BY state ORDER BY state',
      )
    ).rows,
    publication: (
      await tx.query(
        'SELECT status, count(*)::integer AS count FROM cms.release_schedules GROUP BY status ORDER BY status',
      )
    ).rows,
    expiration: (
      await tx.query(
        'SELECT status, count(*)::integer AS count FROM cms.release_expirations GROUP BY status ORDER BY status',
      )
    ).rows,
  }));

  write(
    'POST',
    '/v1/maintenance/retention',
    'admin',
    'Expire old idempotency responses and idle rate buckets; audit history remains immutable',
    { idempotency_days: { type: 'integer', minimum: 7, maximum: 365 } },
    async (tx, b) => {
      const days = integer(b.idempotency_days, 'idempotency_days', 7, 365);
      const deleted = await tx.query(
        "DELETE FROM cms.idempotency WHERE created_at < now() - ($1::integer * interval '1 day') RETURNING key",
        [days],
      );
      await tx.query("DELETE FROM cms.rate_limits WHERE window_start < now() - interval '1 day'");
      return { idempotency_deleted: deleted.rows.length, retry_window_days: days };
    },
  );
}
