import type { RouteKit } from '../router.js';
import type { Sql } from '../db.js';
import { audit, one } from '../content.js';
import { ApiError } from '../errors.js';
import { decodeTimeCursor, generateId, optionalText, timePage } from '../utils.js';
import { id, integer } from '../validation.js';
import type { Principal } from '../auth.js';
import type { Context } from 'hono';

const path = '/v1/entries/:id/discussions';
const writeScope = 'content:write|content:approve';
const message = { type: 'string', minLength: 1, maxLength: 2000 };
const assignee = { type: ['string', 'null'] };
const fieldSchema = { type: 'string', minLength: 1, maxLength: 256 };
const threadSql = `SELECT d.*,
  (SELECT jsonb_agg(jsonb_build_object('actor',m.actor,'message',m.message,'created_at',m.created_at) ORDER BY m.version)
   FROM cms.discussion_messages m WHERE m.thread_id=d.id) AS messages
  FROM cms.discussions d`;

function bodyText(value: unknown) {
  const valueText = optionalText(value, 'message')?.trim();
  if (!valueText || valueText.includes('\0'))
    throw new ApiError(
      422,
      'invalid_message',
      'Enter a non-empty message of up to 2000 characters',
    );
  return valueText;
}

async function fieldAnchor(tx: Sql, entry: string, field: unknown, revision?: number) {
  const row = await one(
    tx,
    `SELECT coalesce(m.schema->'properties' ? $3::text,false) AS valid
 FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=coalesce($2,e.draft_revision)
 JOIN cms.model_versions m ON m.model_id=r.model_id AND m.version=r.model_version
 WHERE e.id=$1`,
    [entry, revision ?? null, typeof field === 'string' ? field : null],
  );
  if (field === undefined) return null;
  if (typeof field !== 'string' || !field || field.length > 256 || !row.valid)
    throw new ApiError(422, 'invalid_field', 'Choose a field on this revision.');
  return field;
}

async function assignedTo(tx: Sql, entry: string, value: unknown) {
  if (value == null) return null;
  const target = id(value);
  const eligible = await tx.query(
    `SELECT c.id FROM cms.credentials c CROSS JOIN cms.entries e
   WHERE c.id=$1 AND e.id=$2 AND NOT c.revoked AND (c.expires_at IS NULL OR c.expires_at>now())
   AND (c.models IS NULL OR e.model_id=ANY(c.models))
   AND ('admin'=ANY(c.scopes) OR ('content:read'=ANY(c.scopes) AND
   c.scopes && ARRAY['content:write','content:approve'] AND NOT (c.policy ? 'read_fields')
   AND (c.policy->>'own_only' IS DISTINCT FROM 'true' OR e.owner_actor=c.id)))`,
    [target, entry],
  );
  if (!eligible.rows.length)
    throw new ApiError(
      422,
      'invalid_assignee',
      'Choose an active editor or reviewer with access to this entry.',
    );
  return target;
}

async function list(tx: Sql, c: Context, actor: Principal, entry?: string) {
  if (entry) await one(tx, 'SELECT id FROM cms.entries WHERE id=$1', [entry]);
  const cursor = decodeTimeCursor(c.req.query('after'));
  const limit = integer(Number(c.req.query('limit') ?? 10), 'limit', 1, 25);
  const rows = (
    await tx.query(
      `SELECT page.*,page.updated_at::text AS cursor_at FROM (
 ${threadSql}
 JOIN cms.entries e ON e.id=d.entry_id
 WHERE ($1::text IS NOT NULL AND d.entry_id=$1
        OR $1::text IS NULL AND d.assignee=$2 AND d.resolved_by IS NULL AND e.archived_at IS NULL)
 AND ($3::text[] IS NULL OR e.model_id=ANY($3))
 AND ($4::text IS NULL OR e.owner_actor=$4)
 AND ($8::text IS NULL OR d.field=$8)
 AND ($5::timestamptz IS NULL OR d.updated_at<$5 OR d.updated_at=$5 AND d.id>$6)
 ORDER BY d.updated_at DESC,d.id LIMIT $7
 ) AS page ORDER BY page.updated_at DESC,page.id`,
      [
        entry ?? null,
        actor.id,
        actor.models ?? null,
        actor.policy?.own_only && !actor.scopes.includes('admin') ? actor.id : null,
        cursor?.at ?? null,
        cursor?.id ?? '',
        limit + 1,
        entry ? (c.req.query('field') ?? null) : null,
      ],
    )
  ).rows;
  return timePage(rows, limit, 'cursor_at');
}
async function addMessage(tx: Sql, thread: string, version: number, actor: string, value: unknown) {
  await tx.query(
    'INSERT INTO cms.discussion_messages(thread_id,version,actor,message) VALUES ($1,$2,$3,$4)',
    [thread, version, actor, bodyText(value)],
  );
}
export function registerDiscussions({ read, write, paths }: RouteKit) {
  write(
    'PUT',
    '/v1/entries/:id/presence',
    'content:read',
    'Renew or leave a short-lived editing session',
    { session: { type: 'string' }, field: fieldSchema, leave: { type: 'boolean' } },
    async (tx, b, a, c) => {
      const entry = id(c.req.param('id')),
        session = id(b.session);
      if (b.leave !== undefined && typeof b.leave !== 'boolean')
        throw new ApiError(422, 'invalid_presence', 'Use true or false for leave.');
      const field = await fieldAnchor(tx, entry, b.field);
      await tx.query('DELETE FROM cms.entry_presence WHERE expires_at <= now()');
      if (b.leave) {
        await tx.query(
          'DELETE FROM cms.entry_presence WHERE entry_id=$1 AND actor=$2 AND session_id=$3',
          [entry, a.id, session],
        );
      } else {
        await tx.query(
          `INSERT INTO cms.entry_presence(entry_id,actor,session_id,field,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '15 seconds')
        ON CONFLICT(entry_id,actor,session_id) DO UPDATE SET field=excluded.field, expires_at=excluded.expires_at`,
          [entry, a.id, session, field],
        );
      }
      const viewers = (
        await tx.query(
          `SELECT actor,field FROM cms.entry_presence WHERE entry_id=$1 AND expires_at>now()
      AND NOT (actor=$2 AND session_id=$3) ORDER BY actor,session_id LIMIT 40`,
          [entry, a.id, session],
        )
      ).rows;
      const threads = (
        await tx.query(
          `SELECT field,count(*) FILTER (WHERE resolved_by IS NULL)::int AS open, sum(version)::text AS version
      FROM cms.discussions WHERE entry_id=$1 GROUP BY field ORDER BY field`,
          [entry],
        )
      ).rows;
      return {
        viewers,
        threads: threads.filter(t => t.field && t.open).map(({ field, open }) => ({ field, open })),
        version: threads.map(t => t.version).join(','),
      };
    },
    ['session'],
    false,
  );
  read(path, 'content:read', 'List private threads on an entry', (tx, c, a) =>
    list(tx, c, a!, id(c.req.param('id'))),
  );
  read(
    '/v1/discussions',
    'content:read',
    'List my unresolved discussions on active entries',
    (tx, c, a) => list(tx, c, a!),
  );
  paths['/v1/entries/{id}/discussions'].get.parameters.push({
    name: 'field',
    in: 'query',
    schema: fieldSchema,
  });
  for (const route of ['/v1/entries/{id}/discussions', '/v1/discussions']) {
    paths[route].get.parameters.push(
      { name: 'after', in: 'query', schema: { type: 'string' } },
      {
        name: 'limit',
        in: 'query',
        schema: { type: 'integer', minimum: 1, maximum: 25, default: 10 },
      },
    );
  }
  write(
    'POST',
    path,
    writeScope,
    'Start a private discussion on a saved revision',
    { message, field: fieldSchema, revision: { type: 'integer', minimum: 1 }, assignee },
    async (tx, b, a, c) => {
      const entry = id(c.req.param('id'));
      const revision = integer(b.revision, 'revision');
      const field = await fieldAnchor(tx, entry, b.field, revision);
      const thread = generateId('thread');
      await tx.query(
        'INSERT INTO cms.discussions(id,entry_id,revision,assignee,field) VALUES($1,$2,$3,$4,$5)',
        [thread, entry, revision, await assignedTo(tx, entry, b.assignee), field],
      );
      await addMessage(tx, thread, 1, a.id, b.message);
      await audit(tx, a.id, 'discussion.create', entry, {
        thread,
        revision,
        assignee: b.assignee ?? null,
      });
      return one(tx, threadSql + ' WHERE d.id=$1', [thread]);
    },
    ['message', 'revision'],
  );
  write(
    'PATCH',
    path + '/:thread',
    writeScope,
    'Reply, assign, resolve or reopen a private discussion',
    {
      expected_version: { type: 'integer', minimum: 1 },
      message,
      assignee,
      resolved: { type: 'boolean' },
    },
    async (tx, b, a, c) => {
      const entry = id(c.req.param('id')),
        thread = id(c.req.param('thread'));
      const prior = await one(
        tx,
        'SELECT * FROM cms.discussions WHERE id=$1 AND entry_id=$2 FOR UPDATE',
        [thread, entry],
      );
      if (prior.version !== integer(b.expected_version, 'expected_version'))
        throw new ApiError(
          409,
          'version_conflict',
          'The thread changed. Refresh to see the latest discussion.',
        );
      if (b.resolved !== undefined && typeof b.resolved !== 'boolean')
        throw new ApiError(422, 'invalid_resolution', 'Use true or false for resolved');
      const resolved = b.resolved ?? Boolean(prior.resolved_by);
      const nextAssignee =
        b.assignee === undefined ? prior.assignee : await assignedTo(tx, entry, b.assignee);
      if (
        b.message === undefined &&
        nextAssignee === prior.assignee &&
        resolved === Boolean(prior.resolved_by)
      )
        throw new ApiError(
          422,
          'no_change',
          'Provide a reply or change the assignment or resolution.',
        );
      if (b.message !== undefined) {
        if (resolved)
          throw new ApiError(409, 'thread_resolved', 'Reopen the thread before replying.');
        const count = await one(
          tx,
          'SELECT count(*)::integer AS total FROM cms.discussion_messages WHERE thread_id=$1',
          [thread],
        );
        if (count.total >= 100)
          throw new ApiError(
            409,
            'thread_full',
            'This thread has 100 messages. Start a new thread.',
          );
        await addMessage(tx, thread, prior.version + 1, a.id, b.message);
      }
      await tx.query(
        'UPDATE cms.discussions SET version=version+1,updated_at=now(),assignee=$2,resolved_by=$3 WHERE id=$1',
        [thread, nextAssignee, resolved ? (prior.resolved_by ?? a.id) : null],
      );
      await audit(tx, a.id, 'discussion.update', entry, {
        thread,
        version: prior.version + 1,
        assignee: nextAssignee,
        resolved,
        reply: b.message !== undefined,
      });
      return one(tx, threadSql + ' WHERE d.id=$1', [thread]);
    },
    ['expected_version'],
  );
}
