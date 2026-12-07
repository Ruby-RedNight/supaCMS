import { authorizeResource } from './access.js';
import type { Database, Sql } from './db.js';
import { one, audit } from './content.js';
import { ApiError } from './errors.js';
import { integer } from './validation.js';

export async function unpublishRelease(tx: Sql, name: string, actor: string) {
  const release = await one(tx, 'SELECT id, state FROM cms.releases WHERE id=$1 FOR UPDATE', [
    name,
  ]);
  if (release.state !== 'published') {
    throw new ApiError(
      409,
      'release_not_published',
      'Release never published; no content was removed',
    );
  }
  const items = (
    await tx.query('SELECT * FROM cms.release_entries WHERE release_id=$1 ORDER BY entry_id', [
      name,
    ])
  ).rows;
  const current = (
    await tx.query(
      'SELECT id,published_revision FROM cms.entries WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE',
      [items.map(i => i.entry_id)],
    )
  ).rows;
  if (current.every(e => e.published_revision === null)) {
    await tx.query(
      "UPDATE cms.release_expirations SET status='unpublished',version=version+1,last_error=NULL,completed_at=now(),updated_at=now() WHERE release_id=$1 AND status='scheduled'",
      [name],
    );
    return { id: name, state: 'unpublished' };
  }
  if (items.some(i => current.find(e => e.id === i.entry_id)?.published_revision !== i.revision)) {
    throw new ApiError(
      409,
      'unpublish_conflict',
      'A newer or different publication is live; nothing was unpublished',
    );
  }
  const dependent = (
    await tx.query(
      `SELECT r.entry_id,r.target_id FROM cms.revision_references r JOIN cms.entries e ON e.id=r.entry_id AND e.published_revision=r.revision
    WHERE r.target_id=ANY($1::text[]) AND NOT(r.entry_id=ANY($1::text[])) LIMIT 1`,
      [items.map(i => i.entry_id)],
    )
  ).rows[0];
  if (dependent) {
    throw new ApiError(
      409,
      'published_dependency',
      'Another published entry references this release',
      dependent,
    );
  }
  for (const item of items) {
    await tx.query('UPDATE cms.entries SET published_revision=NULL WHERE id=$1', [item.entry_id]);
    await audit(tx, actor, 'entry.unpublish', item.entry_id, {
      release: name,
      revision: item.revision,
    });
  }
  await tx.query(
    "UPDATE cms.release_expirations SET status='unpublished',version=version+1,last_error=NULL,completed_at=now(),updated_at=now() WHERE release_id=$1 AND status='scheduled'",
    [name],
  );
  await audit(tx, actor, 'release.unpublish', name);
  return { id: name, state: 'unpublished' };
}

export async function scheduleExpiration(
  tx: Sql,
  name: string,
  when: string,
  expected: unknown,
  actor: string,
) {
  integer(expected, 'expected_version', 0);
  await one(tx, 'SELECT id FROM cms.releases WHERE id=$1 FOR UPDATE', [name]);
  const existing = (
    await tx.query('SELECT * FROM cms.release_expirations WHERE release_id=$1 FOR UPDATE', [name])
  ).rows[0];
  if ((existing?.version ?? 0) !== expected) {
    throw new ApiError(409, 'schedule_conflict', 'Expiration changed');
  }
  const future = await one(tx, 'SELECT $1::timestamptz>clock_timestamp() AS valid', [when]);
  if (!future.valid) {
    throw new ApiError(422, 'schedule_in_past', 'Expiration must be in the future');
  }
  const publication = (
    await tx.query(
      "SELECT scheduled_for FROM cms.release_schedules WHERE release_id=$1 AND status='scheduled'",
      [name],
    )
  ).rows[0];
  if (publication && new Date(when) <= new Date(publication.scheduled_for)) {
    throw new ApiError(422, 'invalid_expiration', 'Expiration must follow scheduled publication');
  }
  await tx.query(
    `INSERT INTO cms.release_expirations(release_id,version,status,scheduled_for,next_attempt_at,actor) VALUES($1,1,'scheduled',$2,$2,$3)
    ON CONFLICT(release_id) DO UPDATE SET version=cms.release_expirations.version+1,status='scheduled',scheduled_for=$2,next_attempt_at=$2,actor=$3,last_error=NULL,attempts=0,completed_at=NULL,updated_at=now()`,
    [name, when, actor],
  );
  await audit(tx, actor, 'release.expiration.schedule', name, { scheduled_for: when });
  return one(tx, 'SELECT * FROM cms.release_expirations WHERE release_id=$1', [name]);
}

export async function processExpiration(db: Database) {
  return db.transaction(async tx => {
    const candidate = (
      await tx.query(
        `SELECT r.id FROM cms.releases r JOIN cms.release_expirations s ON s.release_id=r.id
      WHERE s.status='scheduled' AND s.scheduled_for<=now() AND s.next_attempt_at<=now() ORDER BY s.scheduled_for,r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,
      )
    ).rows[0];
    if (!candidate) {
      return null;
    }
    const schedule = await one(
      tx,
      'SELECT * FROM cms.release_expirations WHERE release_id=$1 FOR UPDATE',
      [candidate.id],
    );
    await tx.exec('SAVEPOINT expire_release');
    try {
      const actor = (
        await tx.query(
          'SELECT id,scopes,models,policy FROM cms.credentials WHERE id=$1 AND NOT revoked AND (expires_at IS NULL OR expires_at>now()) FOR SHARE',
          [schedule.actor],
        )
      ).rows[0];
      if (!actor || !actor.scopes.some((g: string) => ['admin', 'content:publish'].includes(g))) {
        throw new ApiError(
          403,
          'publication_authority_revoked',
          'Expiration authority was revoked',
        );
      }
      await authorizeResource(tx, actor as any, '/v1/releases/:id', candidate.id, {});
      await unpublishRelease(tx, candidate.id, schedule.actor);
      await tx.query('UPDATE cms.release_expirations SET attempts=attempts+1 WHERE release_id=$1', [
        candidate.id,
      ]);
      await tx.exec('RELEASE SAVEPOINT expire_release');
    } catch (error) {
      await tx.exec('ROLLBACK TO SAVEPOINT expire_release');
      await tx.exec('RELEASE SAVEPOINT expire_release');
      const sqlCode = (error as { code?: string }).code;
      if (['40001', '40P01'].includes(sqlCode ?? '') || sqlCode?.startsWith('08')) {
        throw error;
      }
      const count = schedule.attempts + 1;
      const failed = error instanceof ApiError || count >= 5;
      const detail = {
        code: error instanceof ApiError ? error.code : 'expiration_error',
        message:
          error instanceof ApiError ? error.message : 'Expiration failed; all changes rolled back',
      };
      await tx.query(
        `UPDATE cms.release_expirations SET status=$2,version=version+1,attempts=$3,last_error=$4,next_attempt_at=now()+($5::integer*interval '1 second'),updated_at=now(),completed_at=CASE WHEN $2='failed' THEN now() ELSE NULL END WHERE release_id=$1`,
        [
          candidate.id,
          failed ? 'failed' : 'scheduled',
          count,
          JSON.stringify(detail),
          Math.min(300, 5 * 2 ** (count - 1)),
        ],
      );
      await audit(
        tx,
        schedule.actor,
        failed ? 'release.expiration.failed' : 'release.expiration.retry',
        candidate.id,
        detail,
      );
    }
    return one(tx, 'SELECT * FROM cms.release_expirations WHERE release_id=$1', [candidate.id]);
  });
}
