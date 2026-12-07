import type { Sql } from './db.js';
import { ApiError } from './errors.js';
import type { Principal } from './auth.js';

export function permitModels(actor: Principal, models: string[]) {
  if (actor.models && models.some(m => !actor.models!.includes(m))) throw new ApiError(403, 'model_forbidden', 'This identity cannot access one or more content models');
}
export async function releaseModels(tx: Sql, release: string) {
  return (await tx.query('SELECT DISTINCT e.model_id FROM cms.release_entries r JOIN cms.entries e ON e.id=r.entry_id WHERE r.release_id=$1', [release])).rows.map(r => r.model_id as string);
}
export async function authorizeResource(tx: Sql, actor: Principal, path: string, param: string | undefined, b: Record<string,any>) {
  const restricted=actor.policy?.own_only&&!actor.scopes.includes('admin');
  if (!actor.models&&!restricted) return;
  const models: string[] = [];
  const entryIds: string[] = [];
  if (actor.models && path.startsWith('/v1/components')) throw new ApiError(403, 'model_forbidden', 'Component registry requires a project-wide schema grant');
  if (path.startsWith('/v1/models') && (param || b.id)) models.push(param || b.id);
  if (path.startsWith('/v1/entries')) { if (param) entryIds.push(param); if (b.model) models.push(b.model); }
  if (path.startsWith('/v1/changesets')) {
    if(restricted && param){const owner=(await tx.query('SELECT actor FROM cms.changesets WHERE id=$1',[param])).rows[0]?.actor;if(owner && owner!==actor.id)throw new ApiError(403,'record_forbidden','This identity may only access its own proposals');}
    const operations = param ? (await tx.query('SELECT operations FROM cms.changesets WHERE id=$1', [param])).rows[0]?.operations : b.operations;
    if (Array.isArray(operations)) for (const op of operations) { if (!op || typeof op !== 'object') continue; if (op.model) models.push(op.model); if (op.entry) entryIds.push(op.entry); }
  }
  if (path.startsWith('/v1/releases/')) { models.push(...await releaseModels(tx, param!)); if(restricted)entryIds.push(...(await tx.query('SELECT entry_id FROM cms.release_entries WHERE release_id=$1',[param])).rows.map(r=>r.entry_id)); }
  if (path === '/v1/releases' && Array.isArray(b.entries)) entryIds.push(...b.entries.filter((e: any) => e && typeof e === 'object').map((e: any) => e.entry));
  if (path.startsWith('/v1/preview-sessions')) {
    if (b.entry) entryIds.push(b.entry);
    if (b.release) models.push(...await releaseModels(tx, b.release));
    if (param) {
      const session = (await tx.query('SELECT entry_id,release_id FROM cms.preview_sessions WHERE id=$1', [param])).rows[0];
      if (session) { entryIds.push(session.entry_id); if (session.release_id) models.push(...await releaseModels(tx, session.release_id)); }
    }
  }
  if (entryIds.length) models.push(...(await tx.query('SELECT DISTINCT model_id FROM cms.entries WHERE id=ANY($1::text[])', [entryIds])).rows.map(r => r.model_id));
  if(restricted&&entryIds.length){const forbidden=(await tx.query('SELECT id FROM cms.entries WHERE id=ANY($1::text[]) AND owner_actor IS DISTINCT FROM $2',[entryIds,actor.id])).rows;if(forbidden.length)throw new ApiError(403,'record_forbidden','This identity may only access its own entries');}
  permitModels(actor, models);
}
export async function approvalRequired(tx: Sql) {
  return (await tx.query('SELECT require_approval FROM cms.policy WHERE id=true')).rows[0].require_approval as boolean;
}
export async function verifyApproval(tx: Sql, release: string) {
  if (!await approvalRequired(tx)) return;
  const result = (await tx.query('SELECT c.id,c.scopes,c.models,c.policy FROM cms.release_approvals a JOIN cms.credentials c ON c.id=a.actor WHERE a.release_id=$1 AND NOT a.revoked AND NOT c.revoked AND (c.expires_at IS NULL OR c.expires_at>now()) FOR SHARE OF c', [release])).rows[0];
  if (!result || !result.scopes.some((s: string) => ['admin','content:approve'].includes(s))) throw new ApiError(409, 'approval_required', 'Release needs an active independent approval');
  await authorizeResource(tx,result as Principal,"/v1/releases/:id",release,{});
}
