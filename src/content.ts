import { runHooks } from './hooks.js';
import { enforceWritePolicy } from './policies.js';
import type { Sql } from './db.js';
import { requireValue, ApiError } from './errors.js';
import { validateData } from './validation.js';
import { validateLinks, storeLinks } from './structure.js';

export async function audit(tx: Sql, actor: string, action: string, resource: string, detail: unknown = {}) {
  await tx.query('INSERT INTO cms.audit (actor, action, resource, detail) VALUES ($1,$2,$3,$4)', [actor, action, resource, JSON.stringify(detail)]);
}
export async function one(tx: Sql, query: string, params: unknown[] = []) {
  return requireValue((await tx.query(query, params)).rows[0]);
}
export async function revision(tx: Sql, entry: string, rev: number) {
  return one(tx, 'SELECT entry_id,revision,model_id,model_version,data,actor,created_at FROM cms.revisions WHERE entry_id=$1 AND revision=$2', [entry, rev]);
}
export async function save(tx: Sql, entry: Record<string, any>, data: unknown, actor: string) {
  if(entry.draft_revision){const stored=await one(tx,'SELECT * FROM cms.entries WHERE id=$1',[entry.id]);entry={...stored,draft_revision:entry.draft_revision};}
  if(entry.archived_at)throw new ApiError(409,'entry_archived','Restore the entry before editing');
  await enforceWritePolicy(tx,actor,entry,data as Record<string,any>);
  data=await runHooks(entry.id,entry.model_id,actor,data as Record<string,any>);
  const model = await one(tx, 'SELECT v.* FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=$1', [entry.model_id]);
  validateData(model.schema, data);
  const links = await validateLinks(tx, model.schema, data);
  const next = entry.draft_revision + 1;
  await tx.query('INSERT INTO cms.revisions (entry_id,revision,model_id,model_version,data,actor) VALUES ($1,$2,$3,$4,$5,$6)', [entry.id, next, entry.model_id, model.version, JSON.stringify(data), actor]);
  await tx.query('UPDATE cms.entries SET draft_revision=$2,owner_actor=coalesce(owner_actor,$3) WHERE id=$1', [entry.id, next, actor]);
  await storeLinks(tx, entry.id, next, links);
  return revision(tx, entry.id, next);
}
export async function manifest(tx: Sql, root?: string) {
  const rows = (await tx.query('SELECT id, CASE WHEN id=$1 THEN draft_revision ELSE published_revision END AS revision FROM cms.entries WHERE published_revision IS NOT NULL OR id=$1', [root ?? null])).rows;
  return Object.fromEntries(rows.map(r => [r.id, r.revision]));
}
