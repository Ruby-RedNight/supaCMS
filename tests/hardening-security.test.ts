import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, migrate, type Database, type Sql } from '../src/db.js';
import { createApp } from '../src/app.js';
import { issueToken, type Principal } from '../src/auth.js';
import { ApiError } from '../src/errors.js';
import { permitPatch, readableSchema } from '../src/policies.js';
import { createShowcase } from '../src/showcase.js';
import type { StorageDriver } from '../src/assets.js';

type SpyCounters = {
  queries: string[];
};

function createSpyDatabase(base: Database): { db: Database; spy: SpyCounters } {
  const spy: SpyCounters = { queries: [] };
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
    transaction: fn => base.transaction(tx => fn(wrapSql(tx))),
    readTransaction: fn =>
      base.readTransaction
        ? base.readTransaction(tx => fn(wrapSql(tx)))
        : base.transaction(tx => fn(wrapSql(tx))),
    close: () => base.close(),
  };
  return { db, spy };
}

let baseDb: Database;
let spyDb: Database;
let spy: SpyCounters;
let app: ReturnType<typeof createApp>;
let adminToken: string;
let ownerAToken: string;
let ownerBToken: string;
let fieldWriterToken: string;
let seq = 0;

async function req(
  targetApp: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown,
  token: string | null = adminToken,
  extraHeaders: Record<string, string> = {},
) {
  const res = await targetApp.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined
        ? { 'Content-Type': 'application/json', 'Idempotency-Key': `hs-${++seq}` }
        : {}),
      ...extraHeaders,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}

async function ok(
  targetApp: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown,
  token: string | null = adminToken,
) {
  const res = await req(targetApp, method, path, body, token);
  assert.equal(res.status, 200, `${method} ${path} failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

before(async () => {
  baseDb = await connect();
  await migrate(baseDb);
  ({ db: spyDb, spy } = createSpyDatabase(baseDb));

  adminToken = await issueToken(baseDb, 'admin', ['admin']);
  ownerAToken = await issueToken(
    baseDb,
    'hs-owner-a',
    ['content:read', 'content:write', 'content:publish', 'preview:create'],
    ['post'],
  );
  ownerBToken = await issueToken(
    baseDb,
    'hs-owner-b',
    ['content:read', 'content:write', 'content:publish', 'preview:create'],
    ['post'],
  );
  fieldWriterToken = await issueToken(
    baseDb,
    'hs-field-writer',
    ['content:read', 'content:write', 'content:publish'],
    ['post'],
  );

  app = createApp(spyDb, {
    rateLimit: 0,
    verifyIdentity: async token => {
      if (token === 'bad.uuid.jwt') return 'not-a-valid-uuid';
      if (token === 'hyphens.uuid.jwt') return '------------------------------------';
      return null;
    },
  });

  await ok(app, 'PUT', '/v1/credentials/hs-owner-a/policy', { policy: { own_only: true } });
  await ok(app, 'PUT', '/v1/credentials/hs-owner-b/policy', { policy: { own_only: true } });
  await ok(app, 'PUT', '/v1/credentials/hs-field-writer/policy', {
    policy: {
      own_only: true,
      read_fields: ['title'],
      write_fields: ['title', 'secret', 'meta', 'blocks'],
    },
  });

  await ok(app, 'POST', '/v1/models', {
    id: 'post',
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string' },
        secret: { type: 'string' },
        meta: {
          type: 'object',
          additionalProperties: true,
          properties: { note: { type: 'string' } },
        },
        blocks: {
          type: 'array',
          'x-cms-keyed': true,
          items: {
            type: 'object',
            properties: { _key: { type: 'string' }, text: { type: 'string' } },
            required: ['_key', 'text'],
          },
        },
        link: { 'x-cms-link': true },
      },
      required: ['title'],
    },
  });

  await ok(app, 'POST', '/v1/models', {
    id: 'secret-model',
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { title: { type: 'string' } },
      required: ['title'],
    },
  });

  await ok(app, 'POST', '/v1/preview-targets', {
    id: 'web',
    url: 'http://localhost:4311/preview',
  });
  await ok(app, 'PUT', '/v1/locales/en', { fallback: null });
  await ok(app, 'PUT', '/v1/locales/fr', { fallback: 'en' });
});

after(async () => {
  await baseDb.close();
});

test('PUT /v1/entries/:id/locale blocks cross-owner hijacking, cross-model probing, and active release previews', async () => {
  await ok(app, 'POST', '/v1/entries', { id: 'loc-a', model: 'post', data: { title: 'A' } }, ownerAToken);
  await ok(app, 'POST', '/v1/entries', { id: 'loc-b', model: 'post', data: { title: 'B' } }, ownerBToken);
  await ok(
    app,
    'POST',
    '/v1/entries',
    { id: 'loc-secret', model: 'secret-model', data: { title: 'Secret' } },
    adminToken,
  );

  // Assign en to loc-b (owner B) and loc-secret (secret-model)
  await ok(
    app,
    'PUT',
    '/v1/entries/loc-b/locale',
    { locale: 'en', translation_key: 'tk-owner-b', expected_revision: 1 },
    ownerBToken,
  );
  await ok(
    app,
    'PUT',
    '/v1/entries/loc-secret/locale',
    { locale: 'en', translation_key: 'tk-secret', expected_revision: 1 },
    adminToken,
  );

  // Cross-owner translation_key hijacking must fail with 403 record_forbidden
  const crossOwner = await req(
    app,
    'PUT',
    '/v1/entries/loc-a/locale',
    { locale: 'fr', translation_key: 'tk-owner-b', expected_revision: 1 },
    ownerAToken,
  );
  assert.equal(crossOwner.status, 403);
  assert.equal(crossOwner.body.error.code, 'record_forbidden');

  // Cross-model translation_key probe must fail with 403 model_forbidden (not 422 oracle)
  const crossModel = await req(
    app,
    'PUT',
    '/v1/entries/loc-a/locale',
    { locale: 'fr', translation_key: 'tk-secret', expected_revision: 1 },
    ownerAToken,
  );
  assert.equal(crossModel.status, 403);
  assert.equal(crossModel.body.error.code, 'model_forbidden');

  // Active release preview must block locale mutation on non-root staged entries (migration 009 release_id)
  await ok(app, 'POST', '/v1/entries', { id: 'rel-root', model: 'post', data: { title: 'Root' } });
  await ok(app, 'POST', '/v1/entries', { id: 'rel-child', model: 'post', data: { title: 'Child' } });
  await ok(app, 'POST', '/v1/releases', {
    id: 'rel-locale-lock',
    entries: [
      { entry: 'rel-root', revision: 1, expected_published_revision: null },
      { entry: 'rel-child', revision: 1, expected_published_revision: null },
    ],
  });
  await ok(app, 'POST', '/v1/preview-sessions', {
    target: 'web',
    entry: 'rel-root',
    release: 'rel-locale-lock',
    mode: 'snapshot',
  });

  const lockedChild = await req(app, 'PUT', '/v1/entries/rel-child/locale', {
    locale: 'en',
    translation_key: 'tk-rel-child',
    expected_revision: 1,
  });
  assert.equal(lockedChild.status, 409);
  assert.equal(lockedChild.body.error.code, 'preview_active');
});

test('readableSchema recursively redacts combinators, conditionals, and dependentSchemas', async () => {
  const restrictedActor: Principal = {
    id: 'reader',
    scopes: ['content:read'],
    policy: { read_fields: ['title', 'kind'] },
  };
  const schema = {
    type: 'object',
    properties: {
      title: { type: 'string' },
      kind: { type: 'string' },
      secret: { type: 'string' },
    },
    required: ['title', 'secret'],
    allOf: [
      {
        if: { properties: { kind: { const: 'vip' }, secret: { minLength: 1 } }, required: ['kind', 'secret'] },
        then: { properties: { title: { minLength: 3 }, secret: { type: 'string' } }, required: ['secret'] },
        else: { properties: { secret: { type: 'string' } }, required: ['title', 'secret'] },
      },
    ],
    oneOf: [
      { properties: { title: { type: 'string' }, hiddenA: { type: 'string' } }, required: ['hiddenA'] },
      { properties: { kind: { type: 'string' }, hiddenB: { type: 'number' } }, required: ['kind', 'hiddenB'] },
    ],
    dependentSchemas: {
      title: { properties: { kind: { type: 'string' }, secret: { type: 'string' } }, required: ['secret'] },
      secret: { properties: { title: { minLength: 5 } }, required: ['title'] },
    },
  };

  const redacted = readableSchema(restrictedActor, schema);
  assert.deepEqual(Object.keys(redacted.properties), ['title', 'kind']);
  assert.deepEqual(redacted.required, ['title']);
  assert.deepEqual(Object.keys(redacted.allOf[0].if.properties), ['kind']);
  assert.deepEqual(redacted.allOf[0].if.required, ['kind']);
  assert.deepEqual(Object.keys(redacted.allOf[0].then.properties), ['title']);
  assert.deepEqual(redacted.allOf[0].then.required, []);
  assert.deepEqual(Object.keys(redacted.allOf[0].else.properties), []);
  assert.deepEqual(redacted.allOf[0].else.required, ['title']);
  assert.deepEqual(Object.keys(redacted.oneOf[0].properties), ['title']);
  assert.deepEqual(redacted.oneOf[0].required, []);
  assert.deepEqual(Object.keys(redacted.oneOf[1].properties), ['kind']);
  assert.deepEqual(redacted.oneOf[1].required, ['kind']);
  assert.deepEqual(Object.keys(redacted.dependentSchemas), ['title']);
  assert.deepEqual(Object.keys(redacted.dependentSchemas.title.properties), ['kind']);
  assert.deepEqual(redacted.dependentSchemas.title.required, []);
});

test('POST /v1/entries/:id/publish redacts publication link error details under read_fields', async () => {
  await ok(app, 'POST', '/v1/entries', { id: 'unpub-target', model: 'post', data: { title: 'Draft Target' } });
  await ok(app, 'POST', '/v1/entries', {
    id: 'pub-leak-check',
    model: 'post',
    data: {
      title: 'Public Title',
      link: { _type: 'link', kind: 'internal', entry: 'unpub-target' },
    },
  });
  await baseDb.query("UPDATE cms.entries SET owner_actor='hs-field-writer' WHERE id='pub-leak-check'");

  // Restricted actor gets 422 without error.details leaking hidden link target
  const restrictedPub = await req(
    app,
    'POST',
    '/v1/entries/pub-leak-check/publish',
    { revision: 1, expected_published_revision: null },
    fieldWriterToken,
  );
  assert.equal(restrictedPub.status, 422);
  assert.equal(restrictedPub.body.error.code, 'unpublished_reference');
  assert.equal(restrictedPub.body.error.details, undefined);

  // Admin still receives error.details
  const adminPub = await req(
    app,
    'POST',
    '/v1/entries/pub-leak-check/publish',
    { revision: 1, expected_published_revision: null },
    adminToken,
  );
  assert.equal(adminPub.status, 422);
  assert.ok(adminPub.body.error.details);
});

test('permitPatch blocks unset, nested set, move, and insert on fields outside read_fields', async () => {
  const actor: Principal = {
    id: 'write-only-secret',
    scopes: ['content:read', 'content:write'],
    policy: {
      read_fields: ['title'],
      write_fields: ['title', 'secret', 'meta', 'blocks'],
    },
  };

  // Top-level set on write-only field is permitted (no existence/key oracle)
  assert.doesNotThrow(() => permitPatch(actor, [{ op: 'set', path: '/secret', value: 'blind-write' }]));

  // Oracle operations on unreadable fields must fail closed
  for (const op of [
    { op: 'unset', path: '/secret' },
    { op: 'set', path: '/meta/note', value: 'probe' },
    { op: 'move', path: '/blocks', key: 'a', before: 'b' },
    { op: 'insert', path: '/blocks', value: { _key: 'a', text: 'probe' } },
    { op: 'test', path: '/secret', value: 'x' },
  ]) {
    assert.throws(
      () => permitPatch(actor, [op]),
      (e: any) => e instanceof ApiError && e.status === 403 && e.code === 'field_forbidden',
      `Expected field_forbidden for ${JSON.stringify(op)}`,
    );
  }
});

test('POST /v1/identities and PUT /v1/credentials/:id/policy reject non-empty policy on admin credentials', async () => {
  const badIdentity = await req(app, 'POST', '/v1/identities', {
    id: 'bad-admin-id',
    subject: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin'],
    policy: { own_only: true },
  });
  assert.equal(badIdentity.status, 422);
  assert.equal(badIdentity.body.error.code, 'invalid_policy');

  // Ensure invalid policy failed BEFORE creating credential row
  const missingCred = await baseDb.query('SELECT id FROM cms.credentials WHERE id=$1', ['bad-admin-id']);
  assert.equal(missingCred.rows.length, 0);

  // Putting non-empty policy on existing admin credential must fail with 422
  const badPolicy = await req(app, 'PUT', '/v1/credentials/admin/policy', {
    policy: { read_fields: ['title'] },
  });
  assert.equal(badPolicy.status, 422);
  assert.equal(badPolicy.body.error.code, 'invalid_policy');

  // Empty policy on admin credential is still valid
  const okEmpty = await req(app, 'PUT', '/v1/credentials/admin/policy', { policy: {} });
  assert.equal(okEmpty.status, 200);
});

test('int4 overflow returns 422 invalid_integer and malformed JWT subject returns 401', async () => {
  await ok(app, 'POST', '/v1/entries', { id: 'bounds-entry', model: 'post', data: { title: 'Bounds' } });

  const revOverflow = await req(app, 'GET', '/v1/entries/bounds-entry/revisions/2147483648');
  assert.equal(revOverflow.status, 422);
  assert.equal(revOverflow.body.error.code, 'invalid_integer');

  const verOverflow = await req(app, 'GET', '/v1/models/post/versions/2147483648');
  assert.equal(verOverflow.status, 422);
  assert.equal(verOverflow.body.error.code, 'invalid_integer');

  const putOverflow = await req(app, 'PUT', '/v1/entries/bounds-entry', {
    expected_revision: 2147483648,
    data: { title: 'Overflow' },
  });
  assert.equal(putOverflow.status, 422);
  assert.equal(putOverflow.body.error.code, 'invalid_integer');

  // Malformed subjects from verifyIdentity must return 401, not PG 22P02 500
  const badUuid = await req(app, 'GET', '/v1/me', undefined, 'bad.uuid.jwt');
  assert.equal(badUuid.status, 401);
  const allHyphens = await req(app, 'GET', '/v1/me', undefined, 'hyphens.uuid.jwt');
  assert.equal(allHyphens.status, 401);
});

test('POST /v1/preview/version with 20 watched entries uses bounded batched SQL queries', async () => {
  const names: string[] = [];
  for (let i = 0; i < 20; i++) {
    const entryId = `pv-watch-${i}`;
    names.push(entryId);
    await ok(app, 'POST', '/v1/entries', { id: entryId, model: 'post', data: { title: `Item ${i}` } });
    await ok(app, 'POST', `/v1/entries/${entryId}/publish`, {
      revision: 1,
      expected_published_revision: null,
    });
  }

  const session = await ok(app, 'POST', '/v1/preview-sessions', {
    target: 'web',
    entry: names[0],
    mode: 'snapshot',
  });
  const code = new URL(session.launch_url).searchParams.get('code');
  const previewToken = (await ok(app, 'POST', '/v1/preview-exchanges', { code }, null)).token;

  spy.queries = [];
  const versionRes = await ok(
    app,
    'POST',
    '/v1/preview/version',
    { entries: names },
    previewToken,
  );
  assert.equal(typeof versionRes.version, 'string');
  assert.ok(
    spy.queries.length <= 6,
    `Expected <= 6 batched SQL queries for 20 watched entries, got ${spy.queries.length}`,
  );
});

test('POST /v1/maintenance/assets commits succeeded deletions during partial failure', async () => {
  const removeAttempts: string[] = [];
  let failSecond = true;

  const storage: StorageDriver = {
    bucket: 'partial-bucket',
    upload: async path => ({ path, signedUrl: 'https://storage.example/up', token: 'tok' }),
    info: async () => ({ size: 10, mime: 'image/png', etag: 'etag-1' }),
    download: async () => 'https://storage.example/dl',
    remove: async path => {
      removeAttempts.push(path);
      if (path.includes('/partial-b/') && failSecond) {
        throw new ApiError(502, 'storage_error', 'Transient storage failure on B');
      }
    },
  };

  const assetApp = createApp(baseDb, { rateLimit: 0, storage });

  for (const assetId of ['partial-a', 'partial-b']) {
    await ok(assetApp, 'POST', '/v1/assets', { id: assetId, mime_type: 'image/png', size: 10 });
    await ok(assetApp, 'POST', `/v1/assets/${assetId}/abandon`, {});
  }
  // Verify asset.create audit records exist
  const assetAudit = await baseDb.query(
    "SELECT resource FROM cms.audit WHERE action='asset.create' AND resource IN ('partial-a','partial-b') ORDER BY resource",
  );
  assert.deepEqual(
    assetAudit.rows.map(r => r.resource),
    ['partial-a', 'partial-b'],
  );

  await baseDb.query(
    "UPDATE cms.asset_cleanup SET remove_after = now() - interval '5 minutes' WHERE asset_id IN ('partial-a','partial-b')",
  );

  // First maintenance call: partial-a succeeds, partial-b throws 502
  const firstRun = await req(assetApp, 'POST', '/v1/maintenance/assets', {});
  assert.equal(firstRun.status, 502);

  // partial-a MUST already have completed_at committed; partial-b MUST remain NULL
  const states = (
    await baseDb.query(
      "SELECT asset_id, completed_at FROM cms.asset_cleanup WHERE asset_id IN ('partial-a','partial-b') ORDER BY asset_id",
    )
  ).rows;
  assert.notEqual(states[0].completed_at, null, 'succeeded deletion partial-a must be committed');
  assert.equal(states[1].completed_at, null, 'failed deletion partial-b must stay pending');

  // Second maintenance call once storage recovers: must only remove partial-b (not retry partial-a)
  removeAttempts.length = 0;
  failSecond = false;
  const secondRun = await ok(assetApp, 'POST', '/v1/maintenance/assets', {});
  assert.deepEqual(secondRun.removed, ['partial-b']);
  assert.equal(
    removeAttempts.some(p => p.includes('/partial-a/')),
    false,
    'already-deleted partial-a must not be retried',
  );
});

test('GET /ready returns 503 when cms.publication_history is missing', async () => {
  const isolatedDb = await connect();
  try {
    await migrate(isolatedDb);
    const isolatedApp = createApp(isolatedDb, { rateLimit: 0 });
    assert.equal((await isolatedApp.request('/ready')).status, 200);

    // Simulate a database missing migration 009
    await isolatedDb.exec('DROP TABLE cms.publication_history');
    const unready = await isolatedApp.request('/ready');
    assert.equal(unready.status, 503);
    assert.deepEqual(await unready.json(), { status: 'unavailable' });
  } finally {
    await isolatedDb.close();
  }
});

test('429 responses are counted in observability metrics and empty API_RATE_LIMIT_PER_MINUTE defaults to 600', async () => {
  const limitedApp = createApp(baseDb, {
    rateLimit: 1,
    rateLimitStore: 'memory',
    rateLimitWindowMs: 60_000,
  });

  // Delivery bucket: 1st = 200, 2nd = 429
  assert.equal((await limitedApp.request('/v1/content-version')).status, 200);
  const denied = await limitedApp.request('/v1/content-version');
  assert.equal(denied.status, 429);
  assert.equal(denied.headers.get('retry-after'), '60');

  // Management bucket: 1st request reads observability -> sees 2 prior requests and 1 failure (the 429)
  const obs = await ok(limitedApp, 'GET', '/v1/observability');
  assert.equal(obs.requests.requests, 2);
  assert.equal(obs.requests.failures, 1);

  // Empty API_RATE_LIMIT_PER_MINUTE must fall back to 600 (not 0 / disabled)
  const prior = process.env.API_RATE_LIMIT_PER_MINUTE;
  try {
    process.env.API_RATE_LIMIT_PER_MINUTE = '';
    const envApp = createApp(baseDb, { rateLimitStore: 'memory', rateLimitWindowMs: 60_000 });
    let hit429 = false;
    for (let i = 0; i < 601; i++) {
      const r = await envApp.request('/v1/content-version');
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Empty API_RATE_LIMIT_PER_MINUTE should default to 600, not disable rate limiting');
  } finally {
    if (prior === undefined) delete process.env.API_RATE_LIMIT_PER_MINUTE;
    else process.env.API_RATE_LIMIT_PER_MINUTE = prior;
  }
});

test('404 for nonexistent history/usage/deliveries, 403 for forbidden ?model=, and strict request validation', async () => {
  assert.equal((await req(app, 'GET', '/v1/entries/does-not-exist/history')).status, 404);
  assert.equal((await req(app, 'GET', '/v1/assets/does-not-exist/usage')).status, 404);
  assert.equal((await req(app, 'GET', '/v1/webhooks/does-not-exist/deliveries')).status, 404);

  const forbiddenModel = await req(app, 'GET', '/v1/entries?model=secret-model', undefined, ownerAToken);
  assert.equal(forbiddenModel.status, 403);
  assert.equal(forbiddenModel.body.error.code, 'model_forbidden');

  // Empty query params fall back to defaults instead of 422
  assert.equal((await req(app, 'GET', '/v1/entries/bounds-entry/history?before=&limit=')).status, 200);
  assert.equal((await req(app, 'GET', '/v1/release-schedules?status=')).status, 200);
  assert.equal((await req(app, 'GET', '/v1/release-expirations?status=')).status, 200);

  // Strict Content-Type rejects application/json-patch+json
  const badCt = await app.request('/v1/entries', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json-patch+json',
      'Idempotency-Key': 'ct-check',
    },
    body: JSON.stringify({ id: 'ct-entry', model: 'post', data: { title: 'Bad CT' } }),
  });
  assert.equal(badCt.status, 415);

  // Whitespace-only or control-char Idempotency-Key rejected
  const wsKey = await req(
    app,
    'POST',
    '/v1/entries',
    { id: 'ws-key-entry', model: 'post', data: { title: 'WS' } },
    adminToken,
    { 'Idempotency-Key': '   ' },
  );
  assert.equal(wsKey.status, 422);
  assert.equal(wsKey.body.error.code, 'idempotency_key_required');

  const ctrlKey = await req(
    app,
    'POST',
    '/v1/entries',
    { id: 'ctrl-key-entry', model: 'post', data: { title: 'Ctrl' } },
    adminToken,
    { 'Idempotency-Key': 'bad\u0007key' },
  );
  assert.equal(ctrlKey.status, 422);

  // /v1/preview-exchanges requires exact application/json and non-empty code
  const exBadCt = await app.request('/v1/preview-exchanges', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ code: 'abc' }),
  });
  assert.equal(exBadCt.status, 415);
  const exEmpty = await req(app, 'POST', '/v1/preview-exchanges', { code: '' }, null);
  assert.equal(exEmpty.status, 401);

  // Locale chain depth enforced in both directions (ancestor + descendant <= 8)
  await ok(app, 'PUT', '/v1/locales/aa', { fallback: null });
  await ok(app, 'PUT', '/v1/locales/ab', { fallback: 'aa' });
  await ok(app, 'PUT', '/v1/locales/ac', { fallback: 'ab' });
  await ok(app, 'PUT', '/v1/locales/ad', { fallback: 'ac' });
  await ok(app, 'PUT', '/v1/locales/ae', { fallback: 'ad' }); // chain len 5: ae->ad->ac->ab->aa

  await ok(app, 'PUT', '/v1/locales/ba', { fallback: null });
  await ok(app, 'PUT', '/v1/locales/bb', { fallback: 'ba' });
  await ok(app, 'PUT', '/v1/locales/bc', { fallback: 'bb' });
  await ok(app, 'PUT', '/v1/locales/bd', { fallback: 'bc' }); // chain len 4: bd->bc->bb->ba

  // Connecting ba -> ae creates chain of 9 (bd..ba -> ae..aa) -> must fail 422 locale_cycle
  const tooDeep = await req(app, 'PUT', '/v1/locales/ba', { fallback: 'ae' });
  assert.equal(tooDeep.status, 422);
  assert.equal(tooDeep.body.error.code, 'locale_cycle');

  // Connecting ba -> ad creates chain of 8 (bd..ba -> ad..aa) -> allowed
  await ok(app, 'PUT', '/v1/locales/ba', { fallback: 'ad' });

  // Showcase /_dogfood/session security headers + 40001 retry
  let serializationFailures = 0;
  const flakyDb: Database = {
    ...baseDb,
    transaction: async fn => {
      if (serializationFailures < 2) {
        serializationFailures++;
        const err = new Error('could not serialize access') as Error & { code?: string };
        err.code = '40001';
        throw err;
      }
      return baseDb.transaction(fn);
    },
  };
  const showcase = createShowcase(flakyDb, { key: 'x'.repeat(32), sessionsEnabled: true });
  const sessRes = await showcase.request('/_dogfood/session', {
    method: 'POST',
    headers: { 'X-Dogfood-Key': 'x'.repeat(32) },
  });
  assert.equal(sessRes.status, 200);
  assert.equal(serializationFailures, 2);
  assert.equal(sessRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(sessRes.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(sessRes.headers.get('x-request-id'));
});
