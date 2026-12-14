import { defaultPath } from './pretty-path.js';
import { runHooks } from './hooks.js';
import { enforceWritePolicy } from './policies.js';
import type { Sql } from './db.js';
import { requireValue, ApiError } from './errors.js';
import { object, validateData } from './validation.js';
import { validateLinks, storeLinks } from './structure.js';
import type { Principal } from './auth.js';
import { readable } from './policies.js';
import { routeRedactor } from './query.js';
import { toEntry } from './shapes.js';

export async function audit(
  tx: Sql,
  actor: string,
  action: string,
  resource: string,
  detail: unknown = {},
) {
  await tx.query('INSERT INTO cms.audit (actor, action, resource, detail) VALUES ($1,$2,$3,$4)', [
    actor,
    action,
    resource,
    JSON.stringify(detail),
  ]);
}

export async function one(tx: Sql, query: string, params: unknown[] = []) {
  return requireValue((await tx.query(query, params)).rows[0]);
}

export async function revision(tx: Sql, entry: string, rev: number) {
  return one(
    tx,
    'SELECT entry_id,revision,model_id,model_version,data,actor,created_at FROM cms.revisions WHERE entry_id=$1 AND revision=$2',
    [entry, rev],
  );
}

export async function managementEntry(
  tx: Sql,
  entryId: string,
  rev?: number,
  actor?: Principal,
): Promise<Record<string, any>> {
  const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1', [entryId]);
  const row = await one(
    tx,
    `SELECT r.entry_id,r.revision,r.model_id,r.model_version,r.data,r.actor,r.created_at,rt.path AS route_path
     FROM cms.revisions r
     LEFT JOIN cms.revision_routes rt ON rt.entry_id=r.entry_id AND rt.revision=r.revision
     WHERE r.entry_id=$1 AND r.revision=$2`,
    [entryId, rev ?? entry.draft_revision],
  );
  const data = readable(actor, row.data);
  const urlFor = await routeRedactor(tx, actor, [row as any]);
  return toEntry({ ...row, data }, entry, urlFor(row, data), 'management');
}

export async function save(tx: Sql, entry: Record<string, any>, data: unknown, actor: string) {
  data = object(data);
  if (entry.draft_revision) {
    const stored = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1', [entry.id]);
    entry = { ...stored, draft_revision: entry.draft_revision };
  }
  if (entry.archived_at) {
    throw new ApiError(409, 'entry_archived', 'Restore the entry before editing');
  }

  await enforceWritePolicy(tx, actor, entry, data as Record<string, any>);
  data = await runHooks(entry.id, entry.model_id, actor, data as Record<string, any>);

  const model = await one(
    tx,
    `SELECT v.*, m.delivery, m.ui, published.path AS published_path
      FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version
      LEFT JOIN cms.revision_routes published ON published.entry_id=$2 AND published.revision=$3
      WHERE m.id=$1`,
    [entry.model_id, entry.id, entry.published_revision ?? null],
  );
  let links;
  try {
    validateData(model.schema, data);
    links = await validateLinks(tx, model.schema, data);
  } catch (error) {
    if (error instanceof ApiError && error.details !== undefined) {
      const principal = (
        await tx.query('SELECT scopes,policy FROM cms.credentials WHERE id=$1', [actor])
      ).rows[0];
      if (principal?.policy?.read_fields && !principal.scopes.includes('admin')) {
        throw new ApiError(error.status, error.code, error.message);
      }
    }
    throw error;
  }

  if (model.delivery !== 'private' && !links.some(link => link.route)) {
    const target =
      model.published_path ??
      (await defaultPath(
        tx,
        entry.model_id,
        entry.id,
        data as Record<string, unknown>,
        model.ui?.title_field,
      ));
    links.push({ route: true, target, path: '', asset: false });
  }
  const next = entry.draft_revision + 1;
  await tx.query(
    'INSERT INTO cms.revisions (entry_id,revision,model_id,model_version,data,actor) VALUES ($1,$2,$3,$4,$5,$6)',
    [entry.id, next, entry.model_id, model.version, JSON.stringify(data), actor],
  );
  await tx.query(
    'UPDATE cms.entries SET draft_revision=$2,owner_actor=coalesce(owner_actor,$3) WHERE id=$1',
    [entry.id, next, actor],
  );
  await storeLinks(tx, entry.id, next, links);
  return revision(tx, entry.id, next);
}

export async function currentDeliveryVersion(tx: Sql): Promise<number> {
  return Number(
    (await tx.query('SELECT version FROM cms.delivery_version WHERE id=true')).rows[0].version,
  );
}
