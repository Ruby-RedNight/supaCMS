import type { Sql } from './db.js';
import { ApiError } from './errors.js';
import type { Principal } from './auth.js';

export function permitModels(actor: Principal, models: string[]) {
  if (actor.models && models.some(m => !actor.models!.includes(m))) {
    throw new ApiError(
      403,
      'model_forbidden',
      'This identity cannot access one or more content models',
    );
  }
}

export async function releaseModels(tx: Sql, release: string) {
  const result = await tx.query(
    'SELECT DISTINCT e.model_id FROM cms.release_entries r JOIN cms.entries e ON e.id=r.entry_id WHERE r.release_id=$1',
    [release],
  );
  return result.rows.map(r => r.model_id as string);
}

async function releaseEntryIds(tx: Sql, release: string) {
  const result = await tx.query('SELECT entry_id FROM cms.release_entries WHERE release_id=$1', [
    release,
  ]);
  return result.rows.map(r => r.entry_id as string);
}

export async function authorizeResource(
  tx: Sql,
  actor: Principal,
  path: string,
  param: string | undefined,
  b: Record<string, any>,
) {
  // Free-form discussions may quote any field. Apply this before idempotency replay.
  if (
    (path === '/v1/discussions' ||
      path === '/v1/entries/:id/presence' ||
      path.startsWith('/v1/entries/:id/discussions')) &&
    !actor.scopes.includes('admin') &&
    (!actor.scopes.includes('content:read') || actor.policy?.read_fields)
  ) {
    throw new ApiError(
      403,
      'discussion_forbidden',
      'Discussions require full read access to the entry.',
    );
  }
  const restricted = Boolean(actor.policy?.own_only && !actor.scopes.includes('admin'));
  if (!actor.models && !restricted) {
    return;
  }

  const models: string[] = [];
  const entryIds: string[] = [];
  const releaseIds: string[] = [];

  if (actor.models && path.startsWith('/v1/components')) {
    throw new ApiError(
      403,
      'model_forbidden',
      'Component registry requires a project-wide schema grant',
    );
  }

  if (path.startsWith('/v1/models') && (param || typeof b.id === 'string')) {
    models.push(param || b.id);
  }

  if (path.startsWith('/v1/entries')) {
    if (param) {
      entryIds.push(param);
    }
    if (typeof b.model === 'string') {
      models.push(b.model);
    }
  }

  if (path.startsWith('/v1/changesets')) {
    let operations: unknown = b.operations;
    if (param) {
      const changeset = (
        await tx.query('SELECT actor, operations FROM cms.changesets WHERE id=$1', [param])
      ).rows[0];
      if (restricted && changeset?.actor && changeset.actor !== actor.id) {
        throw new ApiError(
          403,
          'record_forbidden',
          'This identity may only access its own proposals',
        );
      }
      operations = changeset?.operations;
    }
    if (Array.isArray(operations)) {
      for (const op of operations) {
        if (!op || typeof op !== 'object') {
          continue;
        }
        if (typeof op.model === 'string') {
          models.push(op.model);
        }
        if (typeof op.entry === 'string') {
          entryIds.push(op.entry);
        }
      }
    }
  }

  if (path === '/v1/migrations/propose' && Array.isArray(b.entries)) {
    for (const item of b.entries) {
      if (item && typeof item === 'object' && typeof item.entry === 'string') {
        entryIds.push(item.entry);
      }
    }
  }

  if (path === '/v1/environment/export' && Array.isArray(b.entries)) {
    for (const entry of b.entries) {
      if (typeof entry === 'string') {
        entryIds.push(entry);
      }
    }
  }

  if (path === '/v1/environment/import' && b.bundle && typeof b.bundle === 'object') {
    if (Array.isArray(b.bundle.models)) {
      for (const model of b.bundle.models) {
        if (model && typeof model === 'object' && typeof model.id === 'string') {
          models.push(model.id);
        }
      }
    }
    if (Array.isArray(b.bundle.entries)) {
      for (const entry of b.bundle.entries) {
        if (entry && typeof entry === 'object') {
          if (typeof entry.model === 'string') {
            models.push(entry.model);
          }
          if (typeof entry.id === 'string') {
            entryIds.push(entry.id);
          }
        }
      }
    }
  }

  if (path.startsWith('/v1/releases/') && param) {
    releaseIds.push(param);
  }

  if ((path === '/v1/releases' || path.startsWith('/v1/bulk/')) && Array.isArray(b.entries)) {
    for (const item of b.entries) {
      if (item && typeof item === 'object' && typeof item.entry === 'string') {
        entryIds.push(item.entry);
      }
    }
  }

  if (path.startsWith('/v1/preview-sessions')) {
    if (typeof b.entry === 'string') {
      entryIds.push(b.entry);
    }
    if (typeof b.release === 'string') {
      releaseIds.push(b.release);
    }
    if (param) {
      const session = (
        await tx.query('SELECT entry_id,release_id FROM cms.preview_sessions WHERE id=$1', [param])
      ).rows[0];
      if (session) {
        entryIds.push(session.entry_id);
        if (session.release_id) {
          releaseIds.push(session.release_id);
        }
      }
    }
  }

  for (const releaseId of releaseIds) {
    models.push(...(await releaseModels(tx, releaseId)));
    if (restricted) {
      entryIds.push(...(await releaseEntryIds(tx, releaseId)));
    }
  }

  if (entryIds.length) {
    const entryModels = await tx.query(
      'SELECT DISTINCT model_id FROM cms.entries WHERE id=ANY($1::text[])',
      [entryIds],
    );
    models.push(...entryModels.rows.map(r => r.model_id as string));
  }

  if (restricted && entryIds.length) {
    const forbidden = (
      await tx.query(
        'SELECT id FROM cms.entries WHERE id=ANY($1::text[]) AND owner_actor IS DISTINCT FROM $2',
        [entryIds, actor.id],
      )
    ).rows;
    if (forbidden.length) {
      throw new ApiError(403, 'record_forbidden', 'This identity may only access its own entries');
    }
  }

  permitModels(actor, models);
}

export async function approvalRequired(tx: Sql) {
  return (await tx.query('SELECT require_approval FROM cms.policy WHERE id=true')).rows[0]
    .require_approval as boolean;
}

export async function verifyApproval(tx: Sql, release: string, lock = true) {
  if (!(await approvalRequired(tx))) {
    return;
  }
  const lockClause = lock ? ' FOR SHARE OF c' : '';
  const result = (
    await tx.query(
      `SELECT c.id,c.scopes,c.models,c.policy FROM cms.release_approvals a JOIN cms.credentials c ON c.id=a.actor WHERE a.release_id=$1 AND NOT a.revoked AND NOT c.revoked AND (c.expires_at IS NULL OR c.expires_at>now())${lockClause}`,
      [release],
    )
  ).rows[0];
  if (!result || !result.scopes.some((s: string) => ['admin', 'content:approve'].includes(s))) {
    throw new ApiError(409, 'approval_required', 'Release needs an active independent approval');
  }
  await authorizeResource(tx, result as Principal, '/v1/releases/:id', release, {});
}
