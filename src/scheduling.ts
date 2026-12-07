import { authorizeResource } from './access.js';
import type { Database, Sql } from './db.js';
import { ApiError } from './errors.js';
import { audit, one } from './content.js';
import { integer } from './validation.js';
import { publishRelease } from './workflows.js';
import { processExpiration } from './expiration.js';

// An explicit offset resolves DST ambiguity at the API boundary. Named-zone
// calendar conversion belongs in clients; this API schedules a single instant.
export function publicationTime(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError(
      422,
      'invalid_schedule_time',
      'Use an ISO timestamp with Z or an explicit UTC offset',
    );
  }
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!match) {
    throw new ApiError(
      422,
      'invalid_schedule_time',
      'Use YYYY-MM-DDTHH:mm:ssZ or YYYY-MM-DDTHH:mm:ss±HH:mm',
    );
  }
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const zone = match[8];
  const offsetHour = zone === 'Z' ? 0 : Number(zone.slice(1, 3));
  const offsetMinute = zone === 'Z' ? 0 : Number(zone.slice(4, 6));
  if (
    year < 1970 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > days ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 14 ||
    offsetMinute > 59 ||
    (offsetHour === 14 && offsetMinute !== 0) ||
    zone === '-00:00'
  ) {
    throw new ApiError(422, 'invalid_schedule_time', 'Invalid calendar date, time, or UTC offset');
  }
  return new Date(value).toISOString();
}

export async function scheduleRelease(
  tx: Sql,
  releaseId: string,
  when: unknown,
  expectedVersion: unknown,
  actor: string,
) {
  const instant = publicationTime(when);
  integer(expectedVersion, 'expected_version', 0);
  // All scheduler, cancellation and publication paths acquire release first.
  const release = await one(tx, 'SELECT state FROM cms.releases WHERE id=$1 FOR UPDATE', [
    releaseId,
  ]);
  if (release.state === 'published') {
    throw new ApiError(409, 'already_published', 'A published release cannot be scheduled');
  }
  const current = (
    await tx.query('SELECT * FROM cms.release_schedules WHERE release_id=$1 FOR UPDATE', [
      releaseId,
    ])
  ).rows[0];
  if ((current?.version ?? 0) !== expectedVersion) {
    throw new ApiError(409, 'schedule_conflict', 'Schedule changed; refetch before rescheduling', {
      current_version: current?.version ?? 0,
    });
  }
  const clock = await one(tx, 'SELECT $1::timestamptz > clock_timestamp() AS future', [instant]);
  if (!clock.future) {
    throw new ApiError(422, 'schedule_in_past', 'Publication time must be in the future');
  }
  const expiry = (
    await tx.query(
      "SELECT scheduled_for FROM cms.release_expirations WHERE release_id=$1 AND status='scheduled'",
      [releaseId],
    )
  ).rows[0];
  if (expiry && new Date(instant) >= new Date(expiry.scheduled_for)) {
    throw new ApiError(422, 'invalid_expiration', 'Publication must precede scheduled expiration');
  }
  await tx.query(
    `INSERT INTO cms.release_schedules(release_id,version,status,scheduled_for,requested_time,next_attempt_at,actor)
    VALUES($1,1,'scheduled',$2,$3,$2,$4)
    ON CONFLICT(release_id) DO UPDATE SET version=cms.release_schedules.version+1,status='scheduled',
    scheduled_for=EXCLUDED.scheduled_for,requested_time=EXCLUDED.requested_time,next_attempt_at=EXCLUDED.next_attempt_at,
    actor=EXCLUDED.actor,attempts=0,last_error=NULL,completed_at=NULL,updated_at=now()`,
    [releaseId, instant, when, actor],
  );
  const result = await one(tx, 'SELECT * FROM cms.release_schedules WHERE release_id=$1', [
    releaseId,
  ]);
  await audit(tx, actor, current ? 'release.reschedule' : 'release.schedule', releaseId, {
    version: result.version,
    scheduled_for: instant,
    requested_time: when,
  });
  return result;
}

export async function cancelSchedule(
  tx: Sql,
  releaseId: string,
  expectedVersion: unknown,
  actor: string,
) {
  integer(expectedVersion, 'expected_version');
  await one(tx, 'SELECT id FROM cms.releases WHERE id=$1 FOR UPDATE', [releaseId]);
  const schedule = await one(
    tx,
    'SELECT * FROM cms.release_schedules WHERE release_id=$1 FOR UPDATE',
    [releaseId],
  );
  if (schedule.version !== expectedVersion) {
    throw new ApiError(409, 'schedule_conflict', 'Schedule changed; refetch before cancelling', {
      current_version: schedule.version,
    });
  }
  if (schedule.status !== 'scheduled') {
    throw new ApiError(409, 'schedule_not_pending', 'Only pending schedules can be cancelled');
  }
  await tx.query(
    "UPDATE cms.release_schedules SET status='cancelled',version=version+1,completed_at=now(),updated_at=now() WHERE release_id=$1",
    [releaseId],
  );
  await audit(tx, actor, 'release.schedule.cancel', releaseId, { version: schedule.version + 1 });
  return one(tx, 'SELECT * FROM cms.release_schedules WHERE release_id=$1', [releaseId]);
}

// Publication, schedule completion and audit events share one transaction.
// A crashed worker leaves no claimed state to recover: PostgreSQL releases locks
// and rolls back. SKIP LOCKED lets other worker processes handle other releases.
export async function processDueRelease(db: Database) {
  return db.transaction(async tx => {
    const candidate = (
      await tx.query(
        `SELECT r.id FROM cms.releases r JOIN cms.release_schedules s ON s.release_id=r.id
      WHERE s.status='scheduled' AND s.scheduled_for <= now() AND s.next_attempt_at <= now()
      ORDER BY s.next_attempt_at,r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,
      )
    ).rows[0];
    if (!candidate) {
      return null;
    }
    const schedule = await one(
      tx,
      'SELECT * FROM cms.release_schedules WHERE release_id=$1 FOR UPDATE',
      [candidate.id],
    );
    await tx.exec('SAVEPOINT scheduled_publication');
    try {
      // Revoking the original grant also revokes pending publication authority.
      const principal = (
        await tx.query(
          'SELECT id,scopes,models,policy FROM cms.credentials WHERE id=$1 AND NOT revoked AND (expires_at IS NULL OR expires_at>now()) FOR SHARE',
          [schedule.actor],
        )
      ).rows[0];
      if (
        !principal ||
        !principal.scopes.some((s: string) => ['admin', 'content:publish'].includes(s))
      ) {
        throw new ApiError(
          403,
          'publication_authority_revoked',
          'The scheduling identity no longer has publication permission',
        );
      }
      await authorizeResource(tx, principal as any, '/v1/releases/:id', candidate.id, {});
      await publishRelease(tx, candidate.id, schedule.actor);
      await tx.query('UPDATE cms.release_schedules SET attempts=attempts+1 WHERE release_id=$1', [
        candidate.id,
      ]);
      await audit(tx, schedule.actor, 'release.schedule.executed', candidate.id, {
        scheduled_for: schedule.scheduled_for,
      });
      await tx.exec('RELEASE SAVEPOINT scheduled_publication');
    } catch (error) {
      await tx.exec('ROLLBACK TO SAVEPOINT scheduled_publication');
      await tx.exec('RELEASE SAVEPOINT scheduled_publication');
      const sqlCode = (error as { code?: string }).code;
      // Retry whole transactions on contention; don't record a content failure.
      if (['40001', '40P01'].includes(sqlCode ?? '') || sqlCode?.startsWith('08')) {
        throw error;
      }
      const attempts = schedule.attempts + 1;
      const terminal = error instanceof ApiError || attempts >= 5;
      const detail =
        error instanceof ApiError
          ? { code: error.code, message: error.message, details: error.details }
          : {
              code: 'publication_error',
              message: 'Publication failed; database changes were rolled back',
              retryable: !terminal,
            };
      await tx.query(
        `UPDATE cms.release_schedules SET status=$2,version=version+1,attempts=$3,last_error=$4,
        next_attempt_at=now()+($5::integer * interval '1 second'),
        completed_at=CASE WHEN $2='failed' THEN now() ELSE NULL END,updated_at=now() WHERE release_id=$1`,
        [
          candidate.id,
          terminal ? 'failed' : 'scheduled',
          attempts,
          JSON.stringify(detail),
          Math.min(300, 5 * 2 ** (attempts - 1)),
        ],
      );
      await audit(
        tx,
        schedule.actor,
        terminal ? 'release.schedule.failed' : 'release.schedule.retry',
        candidate.id,
        detail,
      );
    }
    return one(tx, 'SELECT * FROM cms.release_schedules WHERE release_id=$1', [candidate.id]);
  });
}

export async function drainSchedules(
  db: Database,
  limit = 25,
  shouldStop: () => boolean = () => false,
) {
  integer(limit, 'limit', 1, 100);
  const processed = [];
  for (let i = 0; i < limit && !shouldStop(); i++) {
    const result = await processDueRelease(db);
    if (!result) {
      break;
    }
    processed.push(result);
  }
  return processed;
}

export function startScheduler(db: Database, intervalMs = 1000) {
  integer(intervalMs, 'scheduler interval', 100, 60000);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();
  const tick = () => {
    running = (async () => {
      try {
        const results = await drainSchedules(db, 25, () => stopped);
        for (const result of results) {
          console.log(
            JSON.stringify({
              event: 'release.schedule',
              release: result.release_id,
              status: result.status,
              attempts: result.attempts,
            }),
          );
        }
      } catch (error) {
        console.error('Scheduler schedule drain failed; will retry', (error as Error).message);
      }
      try {
        for (let i = 0; i < 25 && !stopped; i++) {
          if (!(await processExpiration(db))) {
            break;
          }
        }
      } catch (error) {
        console.error('Scheduler expiration drain failed; will retry', (error as Error).message);
      }
    })().finally(() => {
      if (!stopped) {
        timer = setTimeout(tick, intervalMs);
      }
    });
  };
  tick();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
