import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { connect, migrate, type Database, type Sql } from '../src/db.js';
import { createApp } from '../src/app.js';
import { issueToken } from '../src/auth.js';
import { ApiError } from '../src/errors.js';
import { createRouter } from '../src/router.js';
import type { StorageDriver } from '../src/assets.js';

type SpyCounters = {
  writeTxCalls: number;
  readTxCalls: number;
  queries: string[];
};

function createSpyDatabase(base: Database): { db: Database; spy: SpyCounters } {
  const spy: SpyCounters = {
    writeTxCalls: 0,
    readTxCalls: 0,
    queries: [],
  };

  const wrapSql = (sql: Sql): Sql => ({
    query: (q, p) => {
      spy.queries.push(q);
      return sql.query(q, p);
    },
    exec: q => {
      spy.queries.push(q);
      return sql.exec(q);
    },
  });

  const db: Database = {
    query: (q, p) => {
      spy.queries.push(q);
      return base.query(q, p);
    },
    exec: q => {
      spy.queries.push(q);
      return base.exec(q);
    },
    transaction: async fn => {
      spy.writeTxCalls++;
      return base.transaction(tx => fn(wrapSql(tx)));
    },
    readTransaction: async fn => {
      spy.readTxCalls++;
      return base.readTransaction
        ? base.readTransaction(tx => fn(wrapSql(tx)))
        : base.transaction(tx => fn(wrapSql(tx)));
    },
    close: () => base.close(),
  };

  return { db, spy };
}

let baseDb: Database;
let spyDb: Database;
let spy: SpyCounters;
let adminToken: string;
let sequence = 0;

function headers(token: string, withBody = false): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...(withBody
      ? { 'Content-Type': 'application/json', 'Idempotency-Key': `rc-${++sequence}` }
      : {}),
  };
}

before(async () => {
  baseDb = await connect();
  await migrate(baseDb);
  adminToken = await issueToken(baseDb, 'admin', ['admin']);
  ({ db: spyDb, spy } = createSpyDatabase(baseDb));
});

after(async () => {
  await baseDb.close();
});

test('POST /v1/changesets/:id/validate runs inside readTransaction, not write transaction', async () => {
  const app = createApp(spyDb, { rateLimit: 0 });

  const createModel = await app.request('/v1/models', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({
      id: 'note',
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { title: { type: 'string' } },
        required: ['title'],
      },
    }),
  });
  assert.equal(createModel.status, 200);

  const propose = await app.request('/v1/changesets', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({
      id: 'cs-validate-read',
      operations: [{ action: 'entry.create', entry: 'note-1', model: 'note', data: { title: 'Hi' } }],
    }),
  });
  assert.equal(propose.status, 200);

  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;

  const validate = await app.request('/v1/changesets/cs-validate-read/validate', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  assert.equal(validate.status, 200);
  const body = (await validate.json()) as any;
  assert.equal(body.valid, true);
  assert.equal(spy.readTxCalls, 1, 'validate should use readTransaction');
  assert.equal(spy.writeTxCalls, 0, 'validate must not use SERIALIZABLE write transaction');
});

test('GET /v1/entries/:id/references uses bounded SQL queries (no N+1) and enforces read_fields, models, and own_only', async () => {
  const app = createApp(spyDb, { rateLimit: 0 });

  const modelRes = await app.request('/v1/models', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({
      id: 'hub',
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          links: { type: 'array', items: { type: 'string', 'x-cms-reference': 'hub' } },
          secret_links: { type: 'array', items: { type: 'string', 'x-cms-reference': 'secret-item' } },
          hidden_links: { type: 'array', items: { type: 'string', 'x-cms-reference': 'hub' } },
        },
        required: ['title'],
      },
    }),
  });
  assert.equal(modelRes.status, 200);

  const secretModelRes = await app.request('/v1/models', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({
      id: 'secret-item',
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { title: { type: 'string' } },
        required: ['title'],
      },
    }),
  });
  assert.equal(secretModelRes.status, 200);

  const ownerAToken = await issueToken(baseDb, 'ref-owner-a', ['content:read', 'content:write', 'content:publish'], ['hub']);
  const ownerBToken = await issueToken(baseDb, 'ref-owner-b', ['content:read', 'content:write', 'content:publish'], ['hub']);
  await app.request('/v1/credentials/ref-owner-a/policy', {
    method: 'PUT',
    headers: headers(adminToken, true),
    body: JSON.stringify({ policy: { own_only: true, read_fields: ['title', 'links', 'secret_links'] } }),
  });

  // Create 10 outgoing targets (5 owned by ownerA, 3 owned by ownerB, 2 in secret_item model)
  const outgoingIds: string[] = [];
  for (let i = 0; i < 5; i++) {
    const entryId = `out-a-${i}`;
    outgoingIds.push(entryId);
    const r = await app.request('/v1/entries', {
      method: 'POST',
      headers: headers(ownerAToken, true),
      body: JSON.stringify({ id: entryId, model: 'hub', data: { title: `A ${i}` } }),
    });
    assert.equal(r.status, 200);
  }
  for (let i = 0; i < 3; i++) {
    const entryId = `out-b-${i}`;
    outgoingIds.push(entryId);
    const r = await app.request('/v1/entries', {
      method: 'POST',
      headers: headers(ownerBToken, true),
      body: JSON.stringify({ id: entryId, model: 'hub', data: { title: `B ${i}` } }),
    });
    assert.equal(r.status, 200);
  }
  for (let i = 0; i < 2; i++) {
    const entryId = `out-secret-${i}`;
    outgoingIds.push(entryId);
    const r = await app.request('/v1/entries', {
      method: 'POST',
      headers: headers(adminToken, true),
      body: JSON.stringify({ id: entryId, model: 'secret-item', data: { title: `S ${i}` } }),
    });
    assert.equal(r.status, 200);
  }

  // Create center entry owned by ownerA with 12 outgoing links (8 hub + 2 secret-item + 2 hidden_links)
  const centerRes = await app.request('/v1/entries', {
    method: 'POST',
    headers: headers(ownerAToken, true),
    body: JSON.stringify({
      id: 'center-hub',
      model: 'hub',
      data: {
        title: 'Center',
        links: outgoingIds.slice(0, 8),
        secret_links: outgoingIds.slice(8, 10),
        hidden_links: [outgoingIds[0], outgoingIds[1]],
      },
    }),
  });
  assert.equal(centerRes.status, 200);

  // Publish center so incoming entries can reference it and be published
  const pubCenter = await app.request('/v1/entries/center-hub/publish', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({ revision: 1, expected_published_revision: null }),
  });
  // center references unpublished targets, so publish targets first or create separate published center
  assert.equal(pubCenter.status, 422);

  for (const tid of outgoingIds) {
    const p = await app.request(`/v1/entries/${tid}/publish`, {
      method: 'POST',
      headers: headers(adminToken, true),
      body: JSON.stringify({ revision: 1, expected_published_revision: null }),
    });
    assert.equal(p.status, 200);
  }
  const pubCenterOk = await app.request('/v1/entries/center-hub/publish', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({ revision: 1, expected_published_revision: null }),
  });
  assert.equal(pubCenterOk.status, 200);

  // Create 10 published incoming entries referencing center-hub (6 owned by ownerA, 4 owned by ownerB)
  for (let i = 0; i < 10; i++) {
    const entryId = `inc-${i}`;
    const tok = i < 6 ? ownerAToken : ownerBToken;
    const data = i < 4 ? { title: `Inc ${i}`, links: ['center-hub'] } : { title: `Inc ${i}`, hidden_links: ['center-hub'] };
    const createInc = await app.request('/v1/entries', {
      method: 'POST',
      headers: headers(tok, true),
      body: JSON.stringify({ id: entryId, model: 'hub', data }),
    });
    assert.equal(createInc.status, 200);
    const pubInc = await app.request(`/v1/entries/${entryId}/publish`, {
      method: 'POST',
      headers: headers(adminToken, true),
      body: JSON.stringify({ revision: 1, expected_published_revision: null }),
    });
    assert.equal(pubInc.status, 200);
  }

  // Admin read: sees all 12 outgoing and 10 incoming with bounded SQL query count (<= 3 handler queries + 1 auth)
  spy.queries = [];
  const adminRefs = await app.request('/v1/entries/center-hub/references', {
    method: 'GET',
    headers: headers(adminToken),
  });
  assert.equal(adminRefs.status, 200);
  const adminBody = (await adminRefs.json()) as any;
  assert.equal(adminBody.outgoing.length, 12);
  assert.equal(adminBody.incoming.length, 10);
  // Strip extra joined columns check:
  assert.deepEqual(Object.keys(adminBody.outgoing[0]).sort(), ['path', 'target_id']);
  assert.deepEqual(Object.keys(adminBody.incoming[0]).sort(), ['entry_id', 'path']);
  const handlerQueries = spy.queries.filter(q => q.includes('cms.entries') || q.includes('cms.revision_references'));
  assert.ok(handlerQueries.length <= 3, `Expected <= 3 SQL queries for references, got ${handlerQueries.length}`);

  // Scoped ownerA read:
  // - read_fields = ['title', 'links'] excludes `hidden_links`
  // - models = ['hub'] excludes `secret_item`
  // - own_only = true excludes ownerB entries
  spy.queries = [];
  const scopedRefs = await app.request('/v1/entries/center-hub/references', {
    method: 'GET',
    headers: headers(ownerAToken),
  });
  assert.equal(scopedRefs.status, 200);
  const scopedBody = (await scopedRefs.json()) as any;
  assert.equal(scopedBody.outgoing.length, 5, 'only the 5 ownerA hub outgoing links on readable field');
  assert.ok(scopedBody.outgoing.every((r: any) => r.target_id.startsWith('out-a-') && r.path.startsWith('/links')));
  assert.equal(scopedBody.incoming.length, 4, 'only the 4 ownerA incoming entries referencing via /links');
  assert.ok(scopedBody.incoming.every((r: any) => r.path.startsWith('/links')));
  const scopedRefQueries = spy.queries.filter(q => q.includes('cms.revision_references'));
  assert.equal(scopedRefQueries.length, 2, 'exactly 2 reference queries (outgoing + incoming)');
  const perRowEntryLookups = spy.queries.filter(q => q.trim() === 'SELECT * FROM cms.entries WHERE id=$1');
  assert.equal(perRowEntryLookups.length, 0, 'must not issue per-reference entry lookups');
});

test('query() enforces authorizeResource and redactResult for authenticated principals', async () => {
  const app = createApp(baseDb, { rateLimit: 0 });
  const fieldToken = await issueToken(baseDb, 'query-redacted-reader', ['content:read'], ['hub']);
  await app.request('/v1/credentials/query-redacted-reader/policy', {
    method: 'PUT',
    headers: headers(adminToken, true),
    body: JSON.stringify({ policy: { own_only: true, read_fields: ['title'] } }),
  });

  const testHono = new Hono();
  testHono.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json(
        { error: { code: error.code, message: error.message, details: error.details } },
        error.status as any,
      );
    }
    throw error;
  });
  const router = createRouter(testHono, baseDb);

  // Route matching authorizeResource('/v1/entries/...') and returning unredacted data
  let handlerRan = false;
  router.query(
    '/v1/entries/:id/inspect',
    'content:read',
    'Inspect entry via query()',
    {},
    async () => {
      handlerRan = true;
      return {
        items: [{ model_id: 'hub', data: { title: 'Visible', secret: 'MustNotLeak' } }],
      };
    },
  );

  // 1. Disallowed model blocked by authorizeResource before handler runs
  handlerRan = false;
  const forbiddenModel = await testHono.request('/v1/entries/out-secret-0/inspect', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${fieldToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  assert.equal(forbiddenModel.status, 403);
  assert.equal(handlerRan, false, 'authorizeResource must block before handler executes');

  // 2. Entry owned by another actor blocked by own_only in authorizeResource
  const forbiddenOwner = await testHono.request('/v1/entries/out-a-0/inspect', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${fieldToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  assert.equal(forbiddenOwner.status, 403);
  assert.equal(((await forbiddenOwner.json()) as any).error.code, 'record_forbidden');

  // 3. Own entry passes authorizeResource and query() wraps response with redactResult
  const ownWriterToken = await issueToken(baseDb, 'query-own-writer', ['content:read', 'content:write'], ['hub']);
  await app.request('/v1/credentials/query-own-writer/policy', {
    method: 'PUT',
    headers: headers(adminToken, true),
    body: JSON.stringify({ policy: { own_only: true, read_fields: ['title'] } }),
  });
  const created = await app.request('/v1/entries', {
    method: 'POST',
    headers: headers(ownWriterToken, true),
    body: JSON.stringify({ id: 'query-own-entry', model: 'hub', data: { title: 'Mine' } }),
  });
  assert.equal(created.status, 200);

  const redactedRes = await testHono.request('/v1/entries/query-own-entry/inspect', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ownWriterToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  assert.equal(redactedRes.status, 200);
  const redactedBody = (await redactedRes.json()) as any;
  assert.deepEqual(redactedBody.items[0].data, { title: 'Visible' });
});

test('POST /v1/maintenance/assets tolerates concurrent removal races while failing genuine storage errors with 502', async () => {
  const removedPaths = new Set<string>();
  let failGenuine = false;
  let releaseWorkerB!: () => void;
  const workerBBlocked = new Promise<void>(resolve => {
    releaseWorkerB = resolve;
  });
  let removeCalls = 0;

  const storage: StorageDriver = {
    bucket: 'private',
    upload: async path => ({ path, signedUrl: 'https://storage.example/up', token: 'tok' }),
    info: async () => ({ size: 10, mime: 'image/png', etag: 'etag-1' }),
    download: async () => 'https://storage.example/dl',
    remove: async path => {
      if (failGenuine) {
        throw new ApiError(502, 'storage_error', 'Storage service unavailable');
      }
      const callNum = ++removeCalls;
      if (callNum === 2) {
        // Wait until worker A finishes committing completed_at, then simulate "already deleted" storage error
        await workerBBlocked;
        throw new ApiError(502, 'storage_error', 'Object already removed by concurrent worker');
      }
      removedPaths.add(path);
    },
  };

  const app = createApp(baseDb, { rateLimit: 0, storage });

  // Create and abandon asset 1, make it eligible for immediate cleanup
  const createA1 = await app.request('/v1/assets', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({ id: 'race-asset-1', mime_type: 'image/png', size: 10 }),
  });
  assert.equal(createA1.status, 200);
  const abandonA1 = await app.request('/v1/assets/race-asset-1/abandon', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({}),
  });
  assert.equal(abandonA1.status, 200);
  await baseDb.query(
    "UPDATE cms.asset_cleanup SET remove_after = now() - interval '5 minutes' WHERE asset_id = 'race-asset-1'",
  );

  // Launch two concurrent maintenance workers with distinct idempotency keys
  const workerA = app.request('/v1/maintenance/assets', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({}),
  });
  const workerB = app.request('/v1/maintenance/assets', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({}),
  });

  const resA = await workerA;
  assert.equal(resA.status, 200);
  const bodyA = (await resA.json()) as any;
  assert.deepEqual(bodyA.removed, ['race-asset-1']);

  // Now unblock worker B (whose remove() throws because worker A already removed & committed it)
  releaseWorkerB();
  const resB = await workerB;
  assert.equal(resB.status, 200, 'second concurrent worker must not fail with spurious 502');
  const bodyB = (await resB.json()) as any;
  assert.deepEqual(bodyB.removed, []);

  // Case 2: Genuine storage failure on an uncompleted row must still return 502 and keep completed_at NULL
  const createA2 = await app.request('/v1/assets', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({ id: 'genuine-fail-asset', mime_type: 'image/png', size: 10 }),
  });
  assert.equal(createA2.status, 200);
  const abandonA2 = await app.request('/v1/assets/genuine-fail-asset/abandon', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({}),
  });
  assert.equal(abandonA2.status, 200);
  await baseDb.query(
    "UPDATE cms.asset_cleanup SET remove_after = now() - interval '5 minutes' WHERE asset_id = 'genuine-fail-asset'",
  );

  failGenuine = true;
  const failRes = await app.request('/v1/maintenance/assets', {
    method: 'POST',
    headers: headers(adminToken, true),
    body: JSON.stringify({}),
  });
  assert.equal(failRes.status, 502);
  const cleanupRow = (
    await baseDb.query('SELECT completed_at FROM cms.asset_cleanup WHERE asset_id = $1', [
      'genuine-fail-asset',
    ])
  ).rows[0];
  assert.equal(cleanupRow.completed_at, null, 'failed cleanup must remain uncompleted');
});
