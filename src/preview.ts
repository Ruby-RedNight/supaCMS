import type { Context } from 'hono';
import type { Sql } from './db.js';
import type { NextKit } from './api-next.js';
import { hash } from './auth.js';
import { ApiError } from './errors.js';
import { id } from './validation.js';
import { readEntry, type ReadContext } from './query.js';

export async function previewSession(tx: Sql, c: Context) {
  const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) throw new ApiError(401, 'unauthorized', 'Preview token required');
  const session = (await tx.query('SELECT * FROM cms.preview_sessions WHERE token_hash=$1', [hash(token)])).rows[0];
  if (!session) throw new ApiError(401, 'unauthorized', 'Invalid preview token');
  if (session.revoked) throw new ApiError(401, 'preview_revoked', 'This preview has been revoked');
  if (new Date(session.expires_at).getTime() <= Date.now()) throw new ApiError(401, 'preview_expired', 'This preview has expired');
  return session;
}

// A bounded selection is used for status and polling; query reads retain the full perspective.
export async function sessionContext(tx: Sql, session: Record<string, any>, entries?: string[]): Promise<ReadContext> {
  let selected = session.manifest;
  if (session.mode === 'live') {
    selected = entries
      ? Object.fromEntries((await tx.query('SELECT id, CASE WHEN id=$1 THEN draft_revision ELSE published_revision END AS revision FROM cms.entries WHERE id=ANY($2::text[]) AND archived_at IS NULL AND (published_revision IS NOT NULL OR id=$1)', [session.entry_id, entries])).rows.map(r => [r.id, r.revision]))
      : Object.fromEntries((await tx.query('SELECT id, CASE WHEN id=$1 THEN draft_revision ELSE published_revision END AS revision FROM cms.entries WHERE archived_at IS NULL AND (published_revision IS NOT NULL OR id=$1)', [session.entry_id])).rows.map(r => [r.id, r.revision]));
  }
  return { manifest: selected, actor: { id: session.actor, scopes: ['content:read'], models: session.models, policy: session.policy } };
}

export const previewMetadata = (session: Record<string, any>) => ({ session: session.id, mode: session.mode, release: session.release_id });

export function registerPreview({ read, query, paths }: NextKit) {
  read('/v1/preview-targets', 'preview:create', 'Discover registered preview applications', async tx => ({ items: (await tx.query('SELECT id,url FROM cms.preview_targets ORDER BY id')).rows }));
  read('/v1/preview/context', undefined, 'Inspect the current preview and its visible root route', async (tx, c) => {
    const session = await previewSession(tx, c);
    const root = await readEntry(tx, session.entry_id, await sessionContext(tx, session, [session.entry_id]));
    return { ...previewMetadata(session), entry: session.entry_id, expires_at: session.expires_at, path: root?.url ?? null, locale: root?.locale ?? null };
  });
  query('/v1/preview/version', undefined, 'Check visible changes to the root or up to 100 explicitly watched entries', { entries: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 100 } }, async (tx, b, c) => {
    const session = await previewSession(tx, c);
    const entries = b.entries ?? [session.entry_id];
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 100) throw new ApiError(422, 'invalid_entries', 'Watch 1–100 entry IDs');
    const names = [...new Set(entries.map(value => id(value)))].sort();
    const context = await sessionContext(tx, session, names);
    const visible = [];
    for (const name of names) {
      const row = await readEntry(tx, name, context);
      // Hash only visible values: a hidden field or inaccessible entry cannot signal changes.
      visible.push([name, row ? { data: row.data, url: row.url, locale: row.locale } : null]);
    }
    return { version: hash(JSON.stringify([session.id, visible])) };
  });
  paths['/v1/preview/version'].post.requestBody.content['application/json'].schema.required = [];
  paths['/v1/preview/context'].get.security = [{ previewToken: [] }];
  paths['/v1/preview/version'].post.security = [{ previewToken: [] }];
}
