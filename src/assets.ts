import { defaultApiKey } from './edge-config.js';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import type { Sql } from './db.js';
import { ApiError } from './errors.js';
import { audit, one } from './content.js';
import { generateId } from './utils.js';
import { id, integer, object } from './validation.js';

export type Transform = {
  width?: number;
  height?: number;
  resize?: 'cover' | 'contain' | 'fill';
};

export interface StorageDriver {
  bucket: string;
  remove?(path: string): Promise<void>;
  upload(path: string): Promise<{ signedUrl: string; token: string; path: string }>;
  info(path: string): Promise<{ size: number; mime: string; etag: string }>;
  download(path: string, ttl: number, transform?: Transform): Promise<string>;
}

const DEFAULT_BUCKET_VERIFY_TTL_MS = 60_000;

export function supabaseStorage(options?: {
  bucketVerifyTtlMs?: number;
  now?: () => number;
  bucket?: string;
}): StorageDriver | undefined {
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || defaultApiKey(process.env.SUPABASE_SECRET_KEYS);
  const bucket = options?.bucket || process.env.SUPABASE_STORAGE_BUCKET;
  if (!url || !key || !bucket) {
    return;
  }

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15000) }),
    },
  });
  const files = client.storage.from(bucket);
  const bucketVerifyTtlMs = options?.bucketVerifyTtlMs ?? DEFAULT_BUCKET_VERIFY_TTL_MS;
  const now = options?.now ?? Date.now;
  let bucketVerifiedAt = 0;

  async function privateBucket() {
    const current = now();
    if (bucketVerifiedAt > 0 && current - bucketVerifiedAt < bucketVerifyTtlMs) {
      return;
    }
    const { data, error } = await client.storage.getBucket(bucket!);
    if (error || !data || data.public) {
      throw new ApiError(
        503,
        'storage_configuration',
        'Configure an existing private Supabase bucket',
      );
    }
    if (
      data.file_size_limit === null ||
      data.file_size_limit === undefined ||
      Number(data.file_size_limit) > 52428800
    ) {
      throw new ApiError(
        503,
        'storage_configuration',
        'Set the bucket upload limit to at most 50 MiB',
      );
    }
    bucketVerifiedAt = current;
  }

  return {
    bucket,
    async remove(path) {
      const { error } = await files.remove([path]);
      if (error) {
        throw new ApiError(502, 'storage_error', 'Unable to remove abandoned upload');
      }
    },
    async upload(path) {
      await privateBucket();
      const { data, error } = await files.createSignedUploadUrl(path, { upsert: false });
      if (error || !data) {
        throw new ApiError(502, 'storage_error', 'Unable to sign upload');
      }
      return data;
    },
    async info(path) {
      await privateBucket();
      const { data, error } = await files.info(path);
      if (error || !data) {
        throw new ApiError(422, 'upload_missing', 'Upload the file before finalizing');
      }
      return {
        size: data.size ?? -1,
        mime: data.contentType ?? '',
        etag: data.etag ?? data.version,
      };
    },
    async download(path, ttl, transform) {
      await privateBucket();
      const { data, error } = await files.createSignedUrl(
        path,
        ttl,
        transform ? { transform } : undefined,
      );
      if (error || !data) {
        throw new ApiError(502, 'storage_error', 'Unable to sign download');
      }
      return data.signedUrl;
    },
  };
}

export function requireStorage(driver?: StorageDriver): StorageDriver {
  if (!driver) {
    throw new ApiError(
      503,
      'storage_not_configured',
      'Configure Supabase Storage before managing assets',
    );
  }
  return driver;
}

export async function createAsset(
  tx: Sql,
  body: Record<string, any>,
  actor: string,
  driver?: StorageDriver,
) {
  const storage = requireStorage(driver);
  const name = body.id === undefined ? generateId('asset') : id(body.id);
  integer(body.size, 'size', 1, 52428800);
  if (typeof body.mime_type !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(body.mime_type)) {
    throw new ApiError(422, 'invalid_mime', 'Use a MIME type without parameters');
  }
  const metadata = object(body.metadata ?? {});
  const path = `cms/${name}/${randomUUID()}`;
  await tx.query(
    'INSERT INTO cms.assets(id,bucket,path,mime_type,size,metadata,actor) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [name, storage.bucket, path, body.mime_type, body.size, JSON.stringify(metadata), actor],
  );
  await audit(tx, actor, 'asset.create', name);
  return one(tx, 'SELECT * FROM cms.assets WHERE id=$1', [name]);
}

export async function prepareAssetUpload(tx: Sql, name: string, driver?: StorageDriver) {
  const asset = await one(tx, 'SELECT * FROM cms.assets WHERE id=$1', [name]);
  if (
    (await tx.query('SELECT 1 FROM cms.asset_cleanup WHERE asset_id=$1', [asset.id])).rows.length
  ) {
    throw new ApiError(409, 'asset_abandoned', 'Upload has been abandoned');
  }
  if (asset.state !== 'pending') {
    throw new ApiError(409, 'asset_finalized', 'Create a new asset ID for another version');
  }
  const storage = requireStorage(driver);
  if (storage.bucket !== asset.bucket) {
    throw new ApiError(503, 'storage_configuration', 'Bucket mismatch');
  }
  return { path: asset.path as string, driver: storage };
}

export async function prepareAssetFinalize(tx: Sql, name: string, driver?: StorageDriver) {
  const asset = await one(tx, 'SELECT * FROM cms.assets WHERE id=$1', [name]);
  if ((await tx.query('SELECT 1 FROM cms.asset_cleanup WHERE asset_id=$1', [name])).rows.length) {
    throw new ApiError(409, 'asset_abandoned', 'Upload has been abandoned');
  }
  if (asset.state === 'ready') {
    return { ready: true as const, asset };
  }
  const storage = requireStorage(driver);
  if (asset.bucket !== storage.bucket) {
    throw new ApiError(
      503,
      'storage_configuration',
      'Asset bucket does not match the configured bucket',
    );
  }
  return { ready: false as const, asset, driver: storage };
}

export function verifyAssetUpload(
  asset: Record<string, any>,
  info: { size: number; mime: string; etag: string },
) {
  if (info.size !== asset.size || info.mime.split(';')[0] !== asset.mime_type || !info.etag) {
    throw new ApiError(
      422,
      'upload_mismatch',
      'Uploaded file size or MIME type differs from the asset declaration',
    );
  }
}

export async function commitAssetFinalize(tx: Sql, name: string, actor: string, etag: string) {
  const asset = await one(tx, 'SELECT * FROM cms.assets WHERE id=$1 FOR UPDATE', [name]);
  if ((await tx.query('SELECT 1 FROM cms.asset_cleanup WHERE asset_id=$1', [name])).rows.length) {
    throw new ApiError(409, 'asset_abandoned', 'Upload has been abandoned');
  }
  if (asset.state === 'ready') {
    return asset;
  }
  await tx.query("UPDATE cms.assets SET state='ready',etag=$2 WHERE id=$1", [name, etag]);
  await audit(tx, actor, 'asset.ready', name);
  return one(tx, 'SELECT * FROM cms.assets WHERE id=$1', [name]);
}

export function parseTransform(query: Record<string, string>) {
  const transform: Transform = {};
  if (query.width !== undefined) {
    transform.width = integer(Number(query.width), 'width', 1, 2500);
  }
  if (query.height !== undefined) {
    transform.height = integer(Number(query.height), 'height', 1, 2500);
  }
  if (query.resize !== undefined) {
    if (!['cover', 'contain', 'fill'].includes(query.resize)) {
      throw new ApiError(422, 'invalid_transform', 'Unknown resize mode');
    }
    transform.resize = query.resize as Transform['resize'];
  }
  return Object.keys(transform).length ? transform : undefined;
}

export async function prepareAssetDownload(
  tx: Sql,
  name: string,
  driver: StorageDriver | undefined,
  transform?: Transform,
) {
  const asset = await one(tx, "SELECT * FROM cms.assets WHERE id=$1 AND state='ready'", [name]);
  if (transform && !asset.mime_type.startsWith('image/')) {
    throw new ApiError(422, 'invalid_transform', 'Only images support transforms');
  }
  const storage = requireStorage(driver);
  if (asset.bucket !== storage.bucket) {
    throw new ApiError(503, 'storage_configuration', 'Asset bucket differs from configured bucket');
  }
  return { id: name, path: asset.path as string, driver: storage, transform };
}
