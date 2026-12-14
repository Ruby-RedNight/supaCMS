import type { RouteKit } from '../router.js';
import {
  commitAssetFinalize,
  createAsset,
  parseTransform,
  prepareAssetDownload,
  prepareAssetFinalize,
  prepareAssetUpload,
  requireStorage,
  verifyAssetUpload,
  type StorageDriver,
} from '../assets.js';
import { audit, one } from '../content.js';
import { ApiError } from '../errors.js';
import { permitField } from '../policies.js';
import { isAssetVisibleInPreview, previewSession } from '../preview.js';
import { deliveryAccess } from '../query.js';
import { DELIVERY, deliveryCaller } from '../router.js';
import { json, number, paginate, parseCursor, queryEnum, text } from '../utils.js';
import { id, integer } from '../validation.js';

export function registerAssets(
  { db, read, readWithExternal, write, writeWithExternal, paths }: RouteKit,
  storage?: StorageDriver,
) {
  write(
    'POST',
    '/v1/assets',
    'asset:write',
    'Reserve an immutable Supabase Storage asset',
    { id: text, mime_type: text, size: number, metadata: json },
    (tx, b, a) => createAsset(tx, b, a.id, storage),
    ['mime_type', 'size'],
  );

  read(
    '/v1/assets',
    'asset:read',
    'List immutable asset versions and pending uploads',
    async (tx, c) => {
      const { after, limit } = parseCursor(c);
      const state = queryEnum(c.req.query('state'), ['pending', 'ready'] as const, 'state');
      const mimePrefix = c.req.query('mime_prefix') || null;
      if (mimePrefix !== null && !/^[\w.+-]+(\/[\w.+-]*)?$/.test(mimePrefix)) {
        throw new ApiError(422, 'invalid_mime_prefix', 'Use a MIME prefix such as image/');
      }
      const search = c.req.query('q') || null;
      if (search !== null && search.length > 200) {
        throw new ApiError(422, 'invalid_search', 'Use at most 200 search characters');
      }
      const rows = (
        await tx.query(
          `SELECT a.*, m.family_id FROM cms.assets a LEFT JOIN cms.asset_family_members m ON m.asset_id=a.id
           WHERE id>$1
             AND ($3::text IS NULL OR state=$3)
             AND ($4::text IS NULL OR starts_with(mime_type, $4))
             AND ($5::text IS NULL OR strpos(lower(id || ' ' || metadata::text), lower($5)) > 0)
           ORDER BY id LIMIT $2`,
          [after, limit + 1, state, mimePrefix, search],
        )
      ).rows;
      return paginate(rows, limit, 'id');
    },
  );
  paths['/v1/assets'].get.parameters.push(
    { name: 'after', in: 'query', schema: { type: 'string' } },
    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
    { name: 'state', in: 'query', schema: { enum: ['pending', 'ready'] } },
    { name: 'mime_prefix', in: 'query', schema: text },
    { name: 'q', in: 'query', schema: text },
  );

  read('/v1/assets/:id', 'asset:read', 'Read asset metadata', (tx, c) =>
    one(
      tx,
      'SELECT a.*,m.family_id FROM cms.assets a LEFT JOIN cms.asset_family_members m ON m.asset_id=a.id WHERE a.id=$1',
      [id(c.req.param('id'))],
    ),
  );

  writeWithExternal(
    'POST',
    '/v1/assets/:id/upload-url',
    'asset:write',
    'Create a non-overwriting signed Supabase upload URL',
    {},
    {
      prepare: async (tx, _b, _a, c) => {
        const prepared = await prepareAssetUpload(tx, id(c.req.param('id')), storage);
        return { done: false, data: prepared };
      },
      external: async ({ path, driver }) => driver.upload(path),
    },
    [],
    false,
  );

  writeWithExternal(
    'POST',
    '/v1/assets/:id/finalize',
    'asset:write',
    'Verify uploaded size and MIME type, then freeze the asset',
    {},
    {
      prepare: async (tx, _b, _a, c) => {
        const name = id(c.req.param('id'));
        const prepared = await prepareAssetFinalize(tx, name, storage);
        if (prepared.ready) {
          return { done: true, response: prepared.asset };
        }
        return { done: false, data: { name, asset: prepared.asset, driver: prepared.driver } };
      },
      external: async ({ asset, driver }) => {
        const info = await driver.info(asset.path);
        verifyAssetUpload(asset, info);
        return info;
      },
      commit: (tx, info, { name }, _b, a) => commitAssetFinalize(tx, name, a.id, info.etag),
    },
  );

  const signDownload = async (prepared: Awaited<ReturnType<typeof prepareAssetDownload>>) => ({
    id: prepared.id,
    url: await prepared.driver.download(prepared.path, 60, prepared.transform),
    expires_in: 60,
  });

  readWithExternal(
    '/v1/assets/:id/url',
    'asset:read',
    'Sign a short-lived asset URL with optional Supabase image transformation',
    (tx, c) =>
      prepareAssetDownload(tx, id(c.req.param('id')), storage, parseTransform(c.req.query())),
    signDownload,
  );

  readWithExternal(
    '/v1/content/assets/:id/url',
    DELIVERY,
    'Sign an asset referenced by published content the caller may read',
    async (tx, c) => {
      const name = id(c.req.param('id'));
      const caller = deliveryCaller(c);
      const access = deliveryAccess(caller);
      const actor = caller.kind === 'management' ? caller.principal : undefined;
      const refs = (
        await tx.query(
          `SELECT a.path, e.model_id, e.owner_actor
           FROM cms.revision_assets a
           JOIN cms.entries e ON e.id=a.entry_id AND e.published_revision=a.revision
           JOIN cms.models m ON m.id=e.model_id
           WHERE a.asset_id=$1 AND e.archived_at IS NULL AND m.delivery = ANY($2::text[])`,
          [name, access.levels],
        )
      ).rows;
      const visible = refs.some(ref => {
        if (!actor || actor.scopes.includes('admin')) {
          return true;
        }
        if (actor.models && !actor.models.includes(ref.model_id)) {
          return false;
        }
        if (actor.policy?.own_only && ref.owner_actor !== actor.id) {
          return false;
        }
        try {
          permitField(actor, ref.path);
          return true;
        } catch {
          return false;
        }
      });
      if (!visible) {
        throw new ApiError(404, 'not_found', 'Resource not found');
      }
      return prepareAssetDownload(tx, name, storage, parseTransform(c.req.query()));
    },
    signDownload,
  );

  readWithExternal(
    '/v1/preview/assets/:id/url',
    undefined,
    'Sign an asset within an authorized preview revision set',
    async (tx, c) => {
      const session = await previewSession(tx, c);
      const name = id(c.req.param('id'));
      if (!(await isAssetVisibleInPreview(tx, session, name))) {
        throw new ApiError(404, 'not_found', 'Asset is outside this preview');
      }
      return prepareAssetDownload(tx, name, storage, parseTransform(c.req.query()));
    },
    signDownload,
  );

  paths['/v1/preview/assets/{id}/url'].get.security = [{ previewToken: [] }];
  for (const path of [
    '/v1/assets/{id}/url',
    '/v1/content/assets/{id}/url',
    '/v1/preview/assets/{id}/url',
  ]) {
    paths[path].get.parameters.push(
      { name: 'width', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 2500 } },
      { name: 'height', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 2500 } },
      { name: 'resize', in: 'query', schema: { enum: ['cover', 'contain', 'fill'] } },
    );
  }

  write(
    'PUT',
    '/v1/asset-families/:id',
    'asset:write',
    'Add immutable asset versions to a logical family',
    { asset: { type: 'string' }, expected_version: { type: 'integer', minimum: 0 } },
    async (tx, b, a, c) => {
      const name = id(c.req.param('id'));
      await one(tx, "SELECT id FROM cms.assets WHERE id=$1 AND state='ready'", [id(b.asset)]);
      const existing = (
        await tx.query('SELECT * FROM cms.asset_families WHERE id=$1 FOR UPDATE', [name])
      ).rows[0];
      if ((existing?.version ?? 0) !== integer(b.expected_version, 'expected_version', 0)) {
        throw new ApiError(409, 'version_conflict', 'Asset family changed');
      }
      await tx.query(
        'INSERT INTO cms.asset_families(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET version=cms.asset_families.version+1',
        [name],
      );
      await tx.query('INSERT INTO cms.asset_family_members(family_id,asset_id) VALUES($1,$2)', [
        name,
        b.asset,
      ]);
      await audit(tx, a.id, 'asset.family', name, { asset: b.asset });
      return one(tx, 'SELECT * FROM cms.asset_families WHERE id=$1', [name]);
    },
  );

  read('/v1/asset-families', 'asset:read', 'List logical asset families', async (tx, c) => {
    const { after, limit } = parseCursor(c);
    const rows = (
      await tx.query(
        `SELECT f.id, f.version,
                  (SELECT count(*)::integer FROM cms.asset_family_members m WHERE m.family_id=f.id) AS asset_count
           FROM cms.asset_families f WHERE f.id>$1 ORDER BY f.id LIMIT $2`,
        [after, limit + 1],
      )
    ).rows;
    return paginate(rows, limit, 'id');
  });
  paths['/v1/asset-families'].get.parameters.push(
    { name: 'after', in: 'query', schema: { type: 'string' } },
    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
  );

  read(
    '/v1/asset-families/:id',
    'asset:read',
    'Inspect a family without rewriting references to older asset versions',
    async (tx, c) => {
      const name = id(c.req.param('id'));
      return {
        ...(await one(tx, 'SELECT * FROM cms.asset_families WHERE id=$1', [name])),
        items: (
          await tx.query(
            'SELECT a.* FROM cms.asset_family_members m JOIN cms.assets a ON a.id=m.asset_id WHERE m.family_id=$1 ORDER BY m.created_at,a.id LIMIT 100',
            [name],
          )
        ).rows,
      };
    },
  );

  read(
    '/v1/assets/:id/usage',
    'admin',
    'Inspect all revision usages before replacing an asset',
    async (tx, c) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.assets WHERE id=$1', [name]);
      return {
        items: (
          await tx.query(
            'SELECT a.entry_id AS entry,a.revision,a.path,(e.published_revision=a.revision) AS published,(e.draft_revision=a.revision) AS draft FROM cms.revision_assets a JOIN cms.entries e ON e.id=a.entry_id WHERE a.asset_id=$1 ORDER BY a.entry_id,a.revision LIMIT 100',
            [name],
          )
        ).rows,
      };
    },
  );

  read(
    '/v1/assets/:id/duplicates',
    'asset:read',
    'Find duplicate candidates by verified storage ETag, MIME and size',
    async (tx, c) => {
      const asset = await one(tx, "SELECT * FROM cms.assets WHERE id=$1 AND state='ready'", [
        id(c.req.param('id')),
      ]);
      return {
        exact: false,
        items: (
          await tx.query(
            "SELECT id,mime_type,size,etag FROM cms.assets WHERE state='ready' AND id<>$1 AND etag=$2 AND size=$3 AND mime_type=$4 ORDER BY id LIMIT 100",
            [asset.id, asset.etag, asset.size, asset.mime_type],
          )
        ).rows,
      };
    },
  );

  write(
    'DELETE',
    '/v1/assets/:id',
    'asset:write',
    'Revoke pending upload access and queue delayed object cleanup',
    {},
    async (tx, _b, a, c) => {
      const name = id(c.req.param('id'));
      const asset = await one(tx, 'SELECT * FROM cms.assets WHERE id=$1 FOR UPDATE', [name]);
      if (asset.state !== 'pending') {
        throw new ApiError(409, 'asset_finalized', 'Ready assets are immutable');
      }
      await tx.query('INSERT INTO cms.asset_cleanup(asset_id) VALUES($1) ON CONFLICT DO NOTHING', [
        name,
      ]);
      await audit(tx, a.id, 'asset.abandon', name);
      return one(tx, 'SELECT * FROM cms.asset_cleanup WHERE asset_id=$1', [name]);
    },
  );

  writeWithExternal(
    'POST',
    '/v1/maintenance/assets',
    'admin',
    'Remove abandoned objects after signed upload capabilities expire',
    {},
    {
      prepare: async tx => {
        const driver = requireStorage(storage);
        if (!driver.remove) {
          throw new ApiError(503, 'storage_configuration', 'Storage removal is not configured');
        }
        const rows = (
          await tx.query<{ asset_id: string; path: string; bucket: string }>(
            'SELECT c.asset_id, a.path, a.bucket FROM cms.asset_cleanup c JOIN cms.assets a ON a.id = c.asset_id WHERE c.completed_at IS NULL AND c.remove_after <= now() ORDER BY c.asset_id LIMIT 20',
          )
        ).rows;
        for (const row of rows) {
          if (row.bucket !== driver.bucket) {
            throw new ApiError(503, 'storage_configuration', 'Bucket mismatch');
          }
        }
        if (rows.length === 0) {
          return { done: true, response: { removed: [] } };
        }
        return { done: false, data: { driver, rows } };
      },
      external: async ({ driver, rows }) => {
        const outcomes: { assetId: string; removed: boolean; error?: unknown }[] = [];
        for (const row of rows) {
          try {
            await driver.remove!(row.path);
            outcomes.push({ assetId: row.asset_id, removed: true });
          } catch (error) {
            outcomes.push({ assetId: row.asset_id, removed: false, error });
          }
        }
        const succeededIds = outcomes.filter(o => o.removed).map(o => o.assetId);
        const failed = outcomes.filter(o => !o.removed);
        let preCommitted: string[] = [];
        if (failed.length > 0 && succeededIds.length > 0) {
          preCommitted = await db.transaction(async tx =>
            (
              await tx.query<{ asset_id: string }>(
                'UPDATE cms.asset_cleanup SET completed_at = now() WHERE asset_id = ANY($1::text[]) AND completed_at IS NULL RETURNING asset_id',
                [succeededIds],
              )
            ).rows.map(r => r.asset_id),
          );
        }
        return { outcomes, preCommitted };
      },
      commit: async (tx, { outcomes, preCommitted }) => {
        const failed = outcomes.filter(o => !o.removed);
        if (failed.length > 0) {
          const completed = new Set(
            (
              await tx.query<{ asset_id: string }>(
                'SELECT asset_id FROM cms.asset_cleanup WHERE asset_id = ANY($1::text[]) AND completed_at IS NOT NULL',
                [failed.map(o => o.assetId)],
              )
            ).rows.map(r => r.asset_id),
          );
          const genuineFailure = failed.find(o => !completed.has(o.assetId));
          if (genuineFailure) {
            throw genuineFailure.error;
          }
        }
        const succeededIds = outcomes.filter(o => o.removed).map(o => o.assetId);
        if (succeededIds.length === 0) {
          return { removed: [] };
        }
        const updatedSet = new Set(preCommitted);
        const remaining = succeededIds.filter(assetId => !updatedSet.has(assetId));
        if (remaining.length > 0) {
          const updated = (
            await tx.query<{ asset_id: string }>(
              'UPDATE cms.asset_cleanup SET completed_at = now() WHERE asset_id = ANY($1::text[]) AND completed_at IS NULL RETURNING asset_id',
              [remaining],
            )
          ).rows.map(r => r.asset_id);
          for (const assetId of updated) {
            updatedSet.add(assetId);
          }
        }
        return { removed: succeededIds.filter(assetId => updatedSet.has(assetId)) };
      },
    },
  );
}
