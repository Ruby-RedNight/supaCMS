import { randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import type { Sql } from './db.js';
import { hash, secret, type Principal } from './auth.js';
import { audit, currentDeliveryVersion, one } from './content.js';
import { ApiError } from './errors.js';
import { permitField } from './policies.js';
import { id, integer } from './validation.js';
import { resolveVisibleRevisions, type ReadContext } from './query.js';
import { releaseContainsEntry, releaseManifest } from './workflows.js';

export type PreviewPerspective =
  | { kind: 'live'; rootEntryId: string }
  | { kind: 'snapshot'; baselineVersion: number; rootEntryId: string; rootRevision: number }
  | { kind: 'release'; baselineVersion: number; releaseId: string };

export async function previewSession(tx: Sql, c: Context) {
  const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) {
    throw new ApiError(401, 'unauthorized', 'Preview token required');
  }
  const session = (
    await tx.query('SELECT * FROM cms.preview_sessions WHERE token_hash=$1', [hash(token)])
  ).rows[0];
  if (!session) {
    throw new ApiError(401, 'unauthorized', 'Invalid preview token');
  }
  if (session.revoked) {
    throw new ApiError(401, 'preview_revoked', 'This preview has been revoked');
  }
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    throw new ApiError(401, 'preview_expired', 'This preview has expired');
  }
  return session;
}

export async function sessionContext(
  tx: Sql,
  session: Record<string, any>,
  entries?: string[],
): Promise<ReadContext> {
  void entries;
  const actor: Principal = {
    id: session.actor,
    scopes: ['content:read'],
    models: session.models,
    policy: session.policy,
  };

  if (session.mode === 'live') {
    return {
      perspective: { kind: 'live', rootEntryId: session.entry_id },
      actor,
    };
  }

  if (session.release_id) {
    let baselineVersion = session.baseline_version;
    if (baselineVersion === null || baselineVersion === undefined) {
      const release = (
        await tx.query('SELECT baseline_version FROM cms.releases WHERE id=$1', [
          session.release_id,
        ])
      ).rows[0];
      baselineVersion = release?.baseline_version ?? null;
    }
    if (baselineVersion !== null && baselineVersion !== undefined) {
      return {
        perspective: {
          kind: 'release',
          baselineVersion: Number(baselineVersion),
          releaseId: session.release_id,
        },
        actor,
      };
    }
    return { manifest: session.manifest, actor };
  }

  if (
    session.baseline_version !== null &&
    session.baseline_version !== undefined &&
    session.root_revision !== null &&
    session.root_revision !== undefined
  ) {
    return {
      perspective: {
        kind: 'snapshot',
        baselineVersion: Number(session.baseline_version),
        rootEntryId: session.entry_id,
        rootRevision: Number(session.root_revision),
      },
      actor,
    };
  }

  return { manifest: session.manifest, actor };
}

export const previewMetadata = (session: Record<string, any>) => ({
  session: session.id,
  mode: session.mode,
  release: session.release_id,
});

export async function createPreviewSessionRecord(
  tx: Sql,
  b: Record<string, any>,
  actor: Principal,
) {
  const target = await one(tx, 'SELECT * FROM cms.preview_targets WHERE id=$1', [id(b.target)]);
  const entry = await one(
    tx,
    'SELECT id, draft_revision, archived_at FROM cms.entries WHERE id=$1',
    [id(b.entry)],
  );
  if (entry.archived_at) {
    throw new ApiError(409, 'entry_archived', 'Restore the entry before previewing');
  }
  const mode = b.mode ?? 'snapshot';
  if (!['snapshot', 'live'].includes(mode)) {
    throw new ApiError(422, 'invalid_mode', 'Mode must be live or snapshot');
  }
  const ttl = integer(b.expires_in ?? 1800, 'expires_in', 60, 3600);
  const sessionId = randomUUID();
  const code = secret();
  const expires = new Date(Date.now() + ttl * 1000).toISOString();
  if (b.release !== undefined && mode !== 'snapshot') {
    throw new ApiError(422, 'invalid_mode', 'Release previews are frozen snapshots');
  }

  let baselineVersion: number | null = null;
  let rootRevision: number | null = null;
  let releaseId: string | null = null;
  let storedManifest = '{}';

  if (b.release !== undefined) {
    releaseId = id(b.release);
    const release = await one(tx, 'SELECT id, baseline_version FROM cms.releases WHERE id=$1', [
      releaseId,
    ]);
    if (!(await releaseContainsEntry(tx, releaseId, entry.id))) {
      throw new ApiError(
        422,
        'entry_outside_release',
        'The root entry is absent from the release and its published baseline',
      );
    }
    if (release.baseline_version !== null && release.baseline_version !== undefined) {
      baselineVersion = Number(release.baseline_version);
    } else {
      storedManifest = JSON.stringify(await releaseManifest(tx, releaseId));
    }
  } else if (mode === 'snapshot') {
    baselineVersion = await currentDeliveryVersion(tx);
    rootRevision = entry.draft_revision;
  }

  await tx.query(
    'INSERT INTO cms.preview_sessions(id,target_id,entry_id,mode,manifest,baseline_version,root_revision,code_hash,code_expires_at,expires_at,actor,release_id,models,policy) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
    [
      sessionId,
      target.id,
      entry.id,
      mode,
      storedManifest,
      baselineVersion,
      rootRevision,
      hash(code),
      new Date(Date.now() + 60_000).toISOString(),
      expires,
      actor.id,
      releaseId,
      actor.models ?? null,
      JSON.stringify(actor.policy ?? {}),
    ],
  );
  const url = new URL(target.url);
  url.searchParams.set('code', code);
  await audit(tx, actor.id, 'preview.create', sessionId, { entry: entry.id, mode });
  return {
    id: sessionId,
    mode,
    entry: entry.id,
    release: releaseId,
    launch_url: url.href,
    expires_at: expires,
    code_expires_in: 60,
  };
}

export async function isAssetVisibleInPreview(
  tx: Sql,
  session: Record<string, any>,
  assetId: string,
): Promise<boolean> {
  const refs = (
    await tx.query(
      'SELECT a.entry_id, a.revision, a.path, e.model_id, e.owner_actor FROM cms.revision_assets a JOIN cms.entries e ON e.id = a.entry_id WHERE a.asset_id = $1',
      [assetId],
    )
  ).rows;
  if (refs.length === 0) {
    return false;
  }
  const entryIds = [...new Set(refs.map(r => r.entry_id as string))];
  const context = await sessionContext(tx, session);
  const visibleRevisions = await resolveVisibleRevisions(tx, entryIds, context);

  return refs.some(r => {
    if (visibleRevisions.get(r.entry_id) !== r.revision) {
      return false;
    }
    if (session.models && !session.models.includes(r.model_id)) {
      return false;
    }
    if (session.policy?.own_only && r.owner_actor !== session.actor) {
      return false;
    }
    try {
      permitField(context.actor, r.path);
    } catch {
      return false;
    }
    return true;
  });
}
