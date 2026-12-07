import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connect, migrate, type Database, type Sql } from '../src/db.js';
import { issueToken, type Principal } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { currentDeliveryVersion } from '../src/content.js';
import {
  createPreviewSessionRecord,
  isAssetVisibleInPreview,
  sessionContext,
} from '../src/preview.js';
import { queryContent, readEntry, resolveRoute } from '../src/query.js';
import { releaseContainsEntry } from '../src/workflows.js';
import type { StorageDriver } from '../src/assets.js';

let db: Database;
let app: ReturnType<typeof createApp>;
let adminToken: string;
const adminActor: Principal = { id: 'admin', scopes: ['admin'], models: null, policy: {} };
let seq = 0;

const memoryStorage: StorageDriver = {
  bucket: 'test-bucket',
  async upload(path: string) {
    return { signedUrl: `https://storage.test/upload/${path}`, token: 'tok', path };
  },
  async info() {
    return { size: 128, mime: 'image/png', etag: '"etag-1"' };
  },
  async download(path: string) {
    return `https://storage.test/download/${path}`;
  },
  async remove() {},
};

async function req(
  method: string,
  path: string,
  body?: unknown,
  token: string | null = adminToken,
) {
  const response = await app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined
        ? {}
        : { 'Content-Type': 'application/json', 'Idempotency-Key': `snap-${++seq}-${randomUUID()}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as any };
}

async function ok(
  method: string,
  path: string,
  body?: unknown,
  token: string | null = adminToken,
) {
  const result = await req(method, path, body, token);
  assert.equal(result.status, 200, `${method} ${path} failed (${result.status}): ${JSON.stringify(result.body)}`);
  return result.body;
}

async function exchangeLaunch(launchUrl: string) {
  const code = new URL(launchUrl).searchParams.get('code');
  const exchanged = await ok('POST', '/v1/preview-exchanges', { code }, null);
  return exchanged.token as string;
}

async function readyAsset(name: string) {
  await ok('POST', '/v1/assets', { id: name, mime_type: 'image/png', size: 128, metadata: {} });
  await ok('POST', `/v1/assets/${name}/finalize`, {});
}

before(async () => {
  db = await connect();
  await migrate(db);
  adminToken = await issueToken(db, 'admin', ['admin']);
  app = createApp(db, { rateLimit: 0, storage: memoryStorage });

  await ok('POST', '/v1/models', {
    id: 'page',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['title'],
      properties: {
        title: { type: 'string' },
        route: { type: 'string', 'x-cms-path': true },
        related: { type: 'string', 'x-cms-reference': 'page' },
        hero: { type: 'string', 'x-cms-asset': true },
        secret_image: { type: 'string', 'x-cms-asset': true },
      },
    },
  });
  await ok('POST', '/v1/models', {
    id: 'other',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['title'],
      properties: {
        title: { type: 'string' },
        hero: { type: 'string', 'x-cms-asset': true },
      },
    },
  });
  await ok('POST', '/v1/preview-targets', { id: 'site', url: 'https://preview.test/enter' });
});

after(async () => {
  await db.close();
});

test('POST /v1/releases stores empty baseline JSONB and non-null baseline_version', async () => {
  await ok('POST', '/v1/entries', { id: 'rel-base-1', model: 'page', data: { title: 'Base 1' } });
  await ok('POST', '/v1/entries/rel-base-1/publish', { revision: 1, expected_published_revision: null });

  await ok('POST', '/v1/entries', { id: 'rel-staged-1', model: 'page', data: { title: 'Staged 1' } });
  const versionBefore = await currentDeliveryVersion(db);

  await ok('POST', '/v1/releases', {
    id: 'rel-o1',
    entries: [{ entry: 'rel-staged-1', revision: 1, expected_published_revision: null }],
  });

  const row = (await db.query('SELECT baseline, baseline_version FROM cms.releases WHERE id=$1', ['rel-o1'])).rows[0];
  assert.deepEqual(row.baseline, {});
  assert.equal(Number(row.baseline_version), versionBefore);

  assert.equal(await releaseContainsEntry(db, 'rel-o1', 'rel-staged-1'), true);
  assert.equal(await releaseContainsEntry(db, 'rel-o1', 'rel-base-1'), true);
  assert.equal(await releaseContainsEntry(db, 'rel-o1', 'nonexistent'), false);
});

test('POST /v1/preview-sessions stores empty manifest JSONB for snapshot, live, and release previews', async () => {
  await ok('POST', '/v1/entries', { id: 'ps-pub', model: 'page', data: { title: 'Published' } });
  await ok('POST', '/v1/entries/ps-pub/publish', { revision: 1, expected_published_revision: null });
  await ok('POST', '/v1/entries', { id: 'ps-root', model: 'page', data: { title: 'Draft root' } });
  await ok('POST', '/v1/releases', {
    id: 'ps-rel',
    entries: [{ entry: 'ps-root', revision: 1, expected_published_revision: null }],
  });

  const snap = await ok('POST', '/v1/preview-sessions', { target: 'site', entry: 'ps-root', mode: 'snapshot' });
  const live = await ok('POST', '/v1/preview-sessions', { target: 'site', entry: 'ps-root', mode: 'live' });
  const rel = await ok('POST', '/v1/preview-sessions', { target: 'site', entry: 'ps-root', release: 'ps-rel' });

  const snapRow = (
    await db.query('SELECT manifest, baseline_version, root_revision FROM cms.preview_sessions WHERE id=$1', [snap.id])
  ).rows[0];
  assert.deepEqual(snapRow.manifest, {});
  assert.ok(snapRow.baseline_version !== null);
  assert.equal(snapRow.root_revision, 1);

  const liveRow = (
    await db.query('SELECT manifest, baseline_version, root_revision FROM cms.preview_sessions WHERE id=$1', [live.id])
  ).rows[0];
  assert.deepEqual(liveRow.manifest, {});
  assert.equal(liveRow.baseline_version, null);
  assert.equal(liveRow.root_revision, null);

  const relRow = (
    await db.query('SELECT manifest, baseline_version, root_revision, release_id FROM cms.preview_sessions WHERE id=$1', [rel.id])
  ).rows[0];
  assert.deepEqual(relRow.manifest, {});
  assert.ok(relRow.baseline_version !== null);
  assert.equal(relRow.root_revision, null);
  assert.equal(relRow.release_id, 'ps-rel');
});

test('snapshot freeze semantics preserve root draft and baseline across later edits, republishes, archives, and new publishes', async () => {
  await ok('POST', '/v1/entries', { id: 'snap-a', model: 'page', data: { title: 'A v1', route: '/snap-a-1' } });
  await ok('POST', '/v1/entries/snap-a/publish', { revision: 1, expected_published_revision: null });

  await ok('POST', '/v1/entries', { id: 'snap-b', model: 'page', data: { title: 'B v1', route: '/snap-b-1' } });
  await ok('POST', '/v1/entries/snap-b/publish', { revision: 1, expected_published_revision: null });

  // Draft A rev 2 (referencing B)
  await ok('PUT', '/v1/entries/snap-a', {
    expected_revision: 1,
    data: { title: 'A v2 draft', route: '/snap-a-2', related: 'snap-b' },
  });

  // Create snapshot preview of A
  const session = await ok('POST', '/v1/preview-sessions', {
    target: 'site',
    entry: 'snap-a',
    mode: 'snapshot',
  });
  const token = await exchangeLaunch(session.launch_url);

  // Mutate after snapshot: edit A (rev 3, removing reference to B), publish B (rev 2), unpublish & archive B, publish new entry C
  await ok('PUT', '/v1/entries/snap-a', {
    expected_revision: 2,
    data: { title: 'A v3 mutated', route: '/snap-a-3' },
  });
  await ok('PUT', '/v1/entries/snap-b', {
    expected_revision: 1,
    data: { title: 'B v2 published', route: '/snap-b-2' },
  });
  await ok('POST', '/v1/releases', {
    id: 'snap-b-pub',
    entries: [{ entry: 'snap-b', revision: 2, expected_published_revision: 1 }],
  });
  await ok('POST', '/v1/releases/snap-b-pub/publish', {});
  await ok('POST', '/v1/releases/snap-b-pub/unpublish', {});
  await ok('POST', '/v1/entries/snap-b/archive', { expected_revision: 2 });
  await ok('POST', '/v1/entries', { id: 'snap-c', model: 'page', data: { title: 'C v1 new', route: '/snap-c' } });
  await ok('POST', '/v1/entries/snap-c/publish', { revision: 1, expected_published_revision: null });

  // Snapshot MUST still see A@2, B@1 (even though B was republished then archived), and NOT C!
  const readA = await ok('GET', '/v1/preview/content/snap-a', undefined, token);
  assert.equal(readA.revision, 2);
  assert.equal(readA.data.title, 'A v2 draft');

  const readB = await ok('GET', '/v1/preview/content/snap-b', undefined, token);
  assert.equal(readB.revision, 1);
  assert.equal(readB.data.title, 'B v1');

  const readC = await req('GET', '/v1/preview/content/snap-c', undefined, token);
  assert.equal(readC.status, 404);

  // Query and expansion under snapshot perspective must also match A@2, B@1, and omit C
  const queried = await ok(
    'POST',
    '/v1/preview/query',
    {
      model: 'page',
      expand: 1,
      where: {
        or: [
          { path: '/title', op: 'text', value: 'A v2' },
          { path: '/title', op: 'text', value: 'B v1' },
          { path: '/title', op: 'text', value: 'C v1' },
        ],
      },
    },
    token,
  );
  const byId = Object.fromEntries(queried.items.map((item: any) => [item.entry_id, item]));
  assert.equal(byId['snap-a']?.revision, 2);
  assert.equal(byId['snap-b']?.revision, 1);
  assert.equal(byId['snap-c'], undefined);

  const expanded = await ok(
    'POST',
    '/v1/preview/query',
    {
      model: 'page',
      expand: 1,
      where: { path: '/title', op: 'eq', value: 'A v2 draft' },
    },
    token,
  );
  assert.equal(expanded.included['snap-b']?.revision, 1);
  assert.equal(expanded.included['snap-b']?.data.title, 'B v1');

  // Route resolution in snapshot perspective
  const resolvedA = await ok('POST', '/v1/preview/resolve', { path: '/snap-a-2' }, token);
  assert.equal(resolvedA.entry.entry_id, 'snap-a');
  assert.equal(resolvedA.entry.revision, 2);
  const resolvedB = await ok('POST', '/v1/preview/resolve', { path: '/snap-b-1' }, token);
  assert.equal(resolvedB.entry.entry_id, 'snap-b');
  assert.equal(resolvedB.entry.revision, 1);
  assert.equal((await req('POST', '/v1/preview/resolve', { path: '/snap-c' }, token)).status, 404);
});

test('release preview freeze semantics preserve release entries and baseline across republishes, archives, and new publishes', async () => {
  await ok('POST', '/v1/entries', { id: 'rf-a', model: 'page', data: { title: 'RF A v1' } });
  await ok('POST', '/v1/entries/rf-a/publish', { revision: 1, expected_published_revision: null });
  await ok('POST', '/v1/entries', { id: 'rf-b', model: 'page', data: { title: 'RF B v1' } });
  await ok('POST', '/v1/entries/rf-b/publish', { revision: 1, expected_published_revision: null });
  await ok('POST', '/v1/entries', { id: 'rf-draft-outside', model: 'page', data: { title: 'Outside draft' } });

  await ok('PUT', '/v1/entries/rf-a', {
    expected_revision: 1,
    data: { title: 'RF A v2 staged', related: 'rf-b' },
  });

  await ok('POST', '/v1/releases', {
    id: 'rf-release',
    entries: [{ entry: 'rf-a', revision: 2, expected_published_revision: 1 }],
  });

  // Entry outside release and baseline must be rejected with 422 entry_outside_release
  const outside = await req('POST', '/v1/preview-sessions', {
    target: 'site',
    entry: 'rf-draft-outside',
    release: 'rf-release',
  });
  assert.equal(outside.status, 422);
  assert.equal(outside.body.error.code, 'entry_outside_release');

  // Create release preview
  const session = await ok('POST', '/v1/preview-sessions', {
    target: 'site',
    entry: 'rf-a',
    release: 'rf-release',
  });
  const token = await exchangeLaunch(session.launch_url);

  // Mutate after release creation: edit A (rev 3), publish B@2, unpublish & archive B, publish C
  await ok('PUT', '/v1/entries/rf-a', { expected_revision: 2, data: { title: 'RF A v3 unreviewed' } });
  await ok('PUT', '/v1/entries/rf-b', { expected_revision: 1, data: { title: 'RF B v2 published' } });
  await ok('POST', '/v1/releases', {
    id: 'rf-b-pub',
    entries: [{ entry: 'rf-b', revision: 2, expected_published_revision: 1 }],
  });
  await ok('POST', '/v1/releases/rf-b-pub/publish', {});
  await ok('POST', '/v1/releases/rf-b-pub/unpublish', {});
  await ok('POST', '/v1/entries/rf-b/archive', { expected_revision: 2 });
  await ok('POST', '/v1/entries', { id: 'rf-c', model: 'page', data: { title: 'RF C v1 new' } });
  await ok('POST', '/v1/entries/rf-c/publish', { revision: 1, expected_published_revision: null });

  // Release preview STILL sees A@2, B@1, and NOT C
  const readA = await ok('GET', '/v1/preview/content/rf-a', undefined, token);
  assert.equal(readA.revision, 2);
  assert.equal(readA.data.title, 'RF A v2 staged');

  const readB = await ok('GET', '/v1/preview/content/rf-b', undefined, token);
  assert.equal(readB.revision, 1);
  assert.equal(readB.data.title, 'RF B v1');

  assert.equal((await req('GET', '/v1/preview/content/rf-c', undefined, token)).status, 404);

  const queried = await ok(
    'POST',
    '/v1/preview/query',
    {
      model: 'page',
      expand: 1,
      where: {
        or: [
          { path: '/title', op: 'text', value: 'RF A v2' },
          { path: '/title', op: 'text', value: 'RF B v1' },
          { path: '/title', op: 'text', value: 'RF C v1' },
        ],
      },
    },
    token,
  );
  const byId = Object.fromEntries(queried.items.map((item: any) => [item.entry_id, item]));
  assert.equal(byId['rf-a']?.revision, 2);
  assert.equal(byId['rf-b']?.revision, 1);
  assert.equal(byId['rf-c'], undefined);

  const expanded = await ok(
    'POST',
    '/v1/preview/query',
    {
      model: 'page',
      expand: 1,
      where: { path: '/title', op: 'eq', value: 'RF A v2 staged' },
    },
    token,
  );
  assert.equal(expanded.included['rf-b']?.revision, 1);
});

test('live preview queries execute without loading all entries into a JSONB manifest', async () => {
  await ok('POST', '/v1/entries', { id: 'live-pub', model: 'page', data: { title: 'Live Pub', route: '/live-pub' } });
  await ok('POST', '/v1/entries/live-pub/publish', { revision: 1, expected_published_revision: null });
  await ok('POST', '/v1/entries', {
    id: 'live-root',
    model: 'page',
    data: { title: 'Live Root Draft', route: '/live-root', related: 'live-pub' },
  });

  const created = await createPreviewSessionRecord(
    db,
    { target: 'site', entry: 'live-root', mode: 'live' },
    adminActor,
  );
  const sessionRow = (await db.query('SELECT * FROM cms.preview_sessions WHERE id=$1', [created.id])).rows[0];
  assert.deepEqual(sessionRow.manifest, {});

  const executedSql: string[] = [];
  const spyTx: Sql = {
    async query(sql: string, params?: unknown[]) {
      executedSql.push(sql);
      return db.query(sql, params);
    },
    exec(sql: string) {
      executedSql.push(sql);
      return db.exec(sql);
    },
  };

  // sessionContext for live mode performs ZERO queries
  const ctx = await sessionContext(spyTx, sessionRow);
  assert.equal(executedSql.length, 0);
  assert.deepEqual(ctx.perspective, { kind: 'live', rootEntryId: 'live-root' });

  // Run readEntry, queryContent (with expansion), and resolveRoute through the spy
  const entry = await readEntry(spyTx, 'live-root', ctx);
  assert.equal(entry?.data.title, 'Live Root Draft');

  const queried = await queryContent(
    spyTx,
    { model: 'page', expand: 1, where: { path: '/title', op: 'eq', value: 'Live Root Draft' } },
    ctx,
  );
  assert.equal(queried.items.length, 1);
  assert.equal(queried.included['live-pub']?.data.title, 'Live Pub');

  const resolved = await resolveRoute(spyTx, '/live-root', ctx);
  assert.equal(resolved.entry?.entry_id, 'live-root');

  // Verify NO JSONB manifest dereference and NO unfiltered full-table scan of cms.entries
  for (const sql of executedSql) {
    assert.ok(!sql.includes('::jsonb ->>'), `Unexpected JSONB manifest scan in SQL: ${sql}`);
    const normalized = sql.replace(/\s+/g, ' ').trim();
    assert.ok(
      !/SELECT\s+id,\s*CASE\s+WHEN\s+id=\$1/i.test(normalized),
      `Unexpected full-DB manifest SELECT in SQL: ${sql}`,
    );
  }
});

test('isAssetVisibleInPreview works for live, snapshot, and release previews and enforces models, own_only, and read_fields', async () => {
  await readyAsset('asset-draft');
  await readyAsset('asset-pub-v1');
  await readyAsset('asset-pub-v2');
  await readyAsset('asset-secret');
  await readyAsset('asset-other-model');
  await readyAsset('asset-unused');

  // Create entries referencing assets
  await ok('POST', '/v1/entries', {
    id: 'asset-pub-entry',
    model: 'page',
    data: { title: 'Asset Pub v1', hero: 'asset-pub-v1' },
  });
  await ok('POST', '/v1/entries/asset-pub-entry/publish', { revision: 1, expected_published_revision: null });

  await ok('POST', '/v1/entries', {
    id: 'asset-other-entry',
    model: 'other',
    data: { title: 'Other model', hero: 'asset-other-model' },
  });
  await ok('POST', '/v1/entries/asset-other-entry/publish', { revision: 1, expected_published_revision: null });

  const scopedToken = await issueToken(
    db,
    'scoped-editor',
    ['content:read', 'content:write', 'preview:create'],
    ['page'],
  );
  await db.query('UPDATE cms.credentials SET policy=$1 WHERE id=$2', [
    JSON.stringify({ own_only: true, read_fields: ['title', 'hero'] }),
    'scoped-editor',
  ]);
  const scopedActor: Principal = {
    id: 'scoped-editor',
    scopes: ['content:read', 'content:write', 'preview:create'],
    models: ['page'],
    policy: { own_only: true, read_fields: ['title', 'hero'] },
  };

  await ok(
    'POST',
    '/v1/entries',
    {
      id: 'asset-owned',
      model: 'page',
      data: { title: 'Owned', hero: 'asset-draft', secret_image: 'asset-secret' },
    },
    scopedToken,
  );

  // Stage release with asset-owned@1
  await ok('POST', '/v1/releases', {
    id: 'asset-release',
    entries: [{ entry: 'asset-owned', revision: 1, expected_published_revision: null }],
  });

  // Create live, snapshot, and release preview sessions as admin (full access)
  const adminLive = await createPreviewSessionRecord(
    db,
    { target: 'site', entry: 'asset-owned', mode: 'live' },
    adminActor,
  );
  const adminSnap = await createPreviewSessionRecord(
    db,
    { target: 'site', entry: 'asset-owned', mode: 'snapshot' },
    adminActor,
  );
  const adminRel = await createPreviewSessionRecord(
    db,
    { target: 'site', entry: 'asset-owned', release: 'asset-release' },
    adminActor,
  );

  // Create scoped live preview session (models: ['page'], own_only: true, read_fields: ['title', 'hero'])
  const scopedLive = await createPreviewSessionRecord(
    db,
    { target: 'site', entry: 'asset-owned', mode: 'live' },
    scopedActor,
  );

  // Now update & publish asset-pub-entry to rev 2 (switching hero from asset-pub-v1 to asset-pub-v2)
  await ok('PUT', '/v1/entries/asset-pub-entry', {
    expected_revision: 1,
    data: { title: 'Asset Pub v2', hero: 'asset-pub-v2' },
  });
  await ok('POST', '/v1/entries/asset-pub-entry/publish', { revision: 2, expected_published_revision: 1 });

  const loadSession = async (sessionId: string) =>
    (await db.query('SELECT * FROM cms.preview_sessions WHERE id=$1', [sessionId])).rows[0];

  const liveRow = await loadSession(adminLive.id);
  const snapRow = await loadSession(adminSnap.id);
  const relRow = await loadSession(adminRel.id);
  const scopedRow = await loadSession(scopedLive.id);

  // Live preview sees current draft asset-draft and newly published asset-pub-v2, NOT stale asset-pub-v1 or unused
  assert.equal(await isAssetVisibleInPreview(db, liveRow, 'asset-draft'), true);
  assert.equal(await isAssetVisibleInPreview(db, liveRow, 'asset-pub-v2'), true);
  assert.equal(await isAssetVisibleInPreview(db, liveRow, 'asset-pub-v1'), false);
  assert.equal(await isAssetVisibleInPreview(db, liveRow, 'asset-unused'), false);

  // Snapshot preview is frozen: sees asset-draft and asset-pub-v1, NOT asset-pub-v2
  assert.equal(await isAssetVisibleInPreview(db, snapRow, 'asset-draft'), true);
  assert.equal(await isAssetVisibleInPreview(db, snapRow, 'asset-pub-v1'), true);
  assert.equal(await isAssetVisibleInPreview(db, snapRow, 'asset-pub-v2'), false);

  // Release preview is frozen: sees asset-draft and asset-pub-v1, NOT asset-pub-v2
  assert.equal(await isAssetVisibleInPreview(db, relRow, 'asset-draft'), true);
  assert.equal(await isAssetVisibleInPreview(db, relRow, 'asset-pub-v1'), true);
  assert.equal(await isAssetVisibleInPreview(db, relRow, 'asset-pub-v2'), false);

  // Scoped preview enforces read_fields, own_only, and models:
  // - asset-draft is in owned 'page' entry at readable field '/hero' -> visible
  assert.equal(await isAssetVisibleInPreview(db, scopedRow, 'asset-draft'), true);
  // - asset-secret is at '/secret_image' (not in read_fields) -> blocked
  assert.equal(await isAssetVisibleInPreview(db, scopedRow, 'asset-secret'), false);
  // - asset-pub-v2 is owned by 'admin' (own_only blocks it) -> blocked
  assert.equal(await isAssetVisibleInPreview(db, scopedRow, 'asset-pub-v2'), false);
  // - asset-other-model is on model 'other' (models grant blocks it) -> blocked
  assert.equal(await isAssetVisibleInPreview(db, scopedRow, 'asset-other-model'), false);
});
