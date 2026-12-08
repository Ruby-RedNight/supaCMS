import type { RouteKit, Row } from '../router.js';
import { hash, secret } from '../auth.js';
import { audit, one } from '../content.js';
import { ApiError } from '../errors.js';
import {
  createPreviewSessionRecord,
  previewMetadata,
  previewSession,
  sessionContext,
} from '../preview.js';
import { readEntriesBatch, readEntry } from '../query.js';
import { decodeTimeCursor, queryBoolean, text, timePage } from '../utils.js';
import { fields, id, integer, object } from '../validation.js';

export function registerPreviews({ app, db, document, read, write, query, paths }: RouteKit) {
  write(
    'POST',
    '/v1/preview-targets',
    'admin',
    'Register a trusted preview application URL',
    { id: text, url: text },
    async (tx, b, actor) => {
      id(b.id);
      let url: URL;
      try {
        url = new URL(b.url);
      } catch {
        throw new ApiError(422, 'invalid_url', 'Expected an absolute preview URL');
      }
      if (
        url.username ||
        url.password ||
        url.hash ||
        (url.protocol !== 'https:' &&
          !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
      ) {
        throw new ApiError(
          422,
          'invalid_url',
          'Use HTTPS, or HTTP on localhost; credentials and fragments are not allowed',
        );
      }
      if (url.searchParams.has('code')) {
        throw new ApiError(422, 'invalid_url', 'The code query parameter is reserved');
      }
      await tx.query('INSERT INTO cms.preview_targets(id,url) VALUES ($1,$2)', [b.id, url.href]);
      await audit(tx, actor.id, 'preview_target.create', b.id);
      return { id: b.id, url: url.href };
    },
  );

  read(
    '/v1/preview-targets',
    'preview:create',
    'Discover registered preview applications',
    async tx => ({
      items: (await tx.query('SELECT id,url FROM cms.preview_targets ORDER BY id')).rows,
    }),
  );

  write(
    'POST',
    '/v1/preview-sessions',
    'preview:create',
    'Preview a root draft or an immutable multi-entry release',
    {
      target: text,
      entry: text,
      release: text,
      mode: { enum: ['live', 'snapshot'], default: 'snapshot' },
      expires_in: { type: 'integer', minimum: 60, maximum: 3600, default: 1800 },
    },
    (tx, b, actor) => createPreviewSessionRecord(tx, b, actor),
    ['target', 'entry'],
    false,
  );

  document(
    'POST',
    '/v1/preview-exchanges',
    'Exchange a one-use launch code for a read-only preview credential',
    undefined,
    { code: text },
  );
  app.post('/v1/preview-exchanges', async c => {
    const mediaType = c.req.header('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
    if (mediaType !== 'application/json') {
      throw new ApiError(415, 'unsupported_media_type', 'Send application/json');
    }
    let b: Row;
    try {
      b = object(await c.req.json());
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, 'invalid_json', 'Malformed JSON');
    }
    fields(b, ['code']);
    if (typeof b.code !== 'string' || !b.code || b.code.length > 128) {
      throw new ApiError(401, 'invalid_preview_code', 'Invalid launch code');
    }
    return c.json(
      await db.transaction(async tx => {
        const token = secret();
        const result = await tx.query(
          'UPDATE cms.preview_sessions SET code_hash=NULL, token_hash=$2 WHERE code_hash=$1 AND code_expires_at > now() AND expires_at > now() AND NOT revoked RETURNING id, mode, entry_id AS entry, expires_at',
          [hash(b.code), hash(token)],
        );
        if (!result.rows[0]) {
          throw new ApiError(
            401,
            'invalid_preview_code',
            'Launch code expired, consumed, or revoked',
          );
        }
        return { ...result.rows[0], token };
      }),
    );
  });

  read(
    '/v1/preview/content/:id',
    undefined,
    'Read content through a scoped preview session',
    async (tx, c) => {
      const session = await previewSession(tx, c);
      const entryId = id(c.req.param('id'));
      const result = await readEntry(tx, entryId, await sessionContext(tx, session, [entryId]));
      if (!result) {
        throw new ApiError(404, 'not_found', 'Entry is outside this preview');
      }
      return { ...result, preview: previewMetadata(session) };
    },
  );
  paths['/v1/preview/content/{id}'].get.security = [{ previewToken: [] }];

  read(
    '/v1/preview-sessions',
    'preview:create',
    'List preview sessions created by this identity (all sessions for admins)',
    async (tx, c, actor) => {
      const active = queryBoolean(c.req.query('active'), 'active');
      const rawLimit = c.req.query('limit');
      const limit = integer(rawLimit ? Number(rawLimit) : 25, 'limit', 1, 100);
      const cursor = decodeTimeCursor(c.req.query('after'));
      const rows = (
        await tx.query(
          `SELECT id,target_id AS target,entry_id AS entry,release_id AS release,mode,
                  baseline_version::text AS baseline_version,root_revision,expires_at,revoked,actor,created_at,
                  created_at::text AS cursor_at,
                  (NOT revoked AND expires_at > now()) AS active
           FROM cms.preview_sessions
           WHERE ($1::text IS NULL OR actor=$1)
             AND ($2::boolean IS NULL OR (NOT revoked AND expires_at > now()) = $2)
             AND ($3::text IS NULL OR created_at < $3::timestamptz
                  OR (created_at = $3::timestamptz AND id > $4))
           ORDER BY created_at DESC, id ASC
           LIMIT $5`,
          [
            actor?.scopes.includes('admin') ? null : actor!.id,
            active,
            cursor?.at ?? null,
            cursor?.id ?? '',
            limit + 1,
          ],
        )
      ).rows.map(row => ({
        ...row,
        baseline_version: row.baseline_version === null ? null : Number(row.baseline_version),
      }));
      return timePage(rows, limit, 'cursor_at');
    },
  );
  paths['/v1/preview-sessions'].get.parameters.push(
    { name: 'active', in: 'query', schema: { enum: ['true', 'false'] } },
    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
    { name: 'after', in: 'query', schema: text },
  );

  write(
    'DELETE',
    '/v1/preview-sessions/:id',
    'preview:create',
    'Revoke a preview session owned by this identity',
    {},
    async (tx, _b, actor, c) => {
      const session = await one(tx, 'SELECT * FROM cms.preview_sessions WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      if (session.actor !== actor.id && !actor.scopes.includes('admin')) {
        throw new ApiError(
          403,
          'forbidden',
          'Only the creator or an admin can revoke this preview',
        );
      }
      await tx.query('UPDATE cms.preview_sessions SET revoked=true WHERE id=$1', [session.id]);
      await audit(tx, actor.id, 'preview.revoke', session.id);
      return { id: session.id, revoked: true };
    },
  );

  read(
    '/v1/preview/context',
    undefined,
    'Inspect the current preview and its visible root route',
    async (tx, c) => {
      const session = await previewSession(tx, c);
      const root = await readEntry(
        tx,
        session.entry_id,
        await sessionContext(tx, session, [session.entry_id]),
      );
      return {
        ...previewMetadata(session),
        entry: session.entry_id,
        expires_at: session.expires_at,
        path: root?.url ?? null,
        locale: root?.locale ?? null,
      };
    },
  );

  query(
    '/v1/preview/version',
    undefined,
    'Check visible changes to the root or up to 100 explicitly watched entries',
    { entries: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 100 } },
    async (tx, b, c) => {
      const session = await previewSession(tx, c);
      const entries = b.entries ?? [session.entry_id];
      if (!Array.isArray(entries) || entries.length < 1 || entries.length > 100) {
        throw new ApiError(422, 'invalid_entries', 'Watch 1–100 entry IDs');
      }
      const names = [...new Set(entries.map(value => id(value)))].sort();
      const context = await sessionContext(tx, session, names);
      const rows = await readEntriesBatch(tx, names, context);
      const visible = names.map(name => {
        const row = rows.get(name);
        // Hash only visible values: a hidden field or inaccessible entry cannot signal changes.
        return [name, row ? { data: row.data, url: row.url, locale: row.locale } : null];
      });
      return { version: hash(JSON.stringify([session.id, visible])) };
    },
  );

  paths['/v1/preview/context'].get.security = [{ previewToken: [] }];
  paths['/v1/preview/version'].post.security = [{ previewToken: [] }];
}
