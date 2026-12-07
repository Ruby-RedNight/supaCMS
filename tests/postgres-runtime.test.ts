import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { connect, migrate, type Database, type Sql } from '../src/db.js';
import { canonicalJson, createApp } from '../src/app.js';
import { issueToken, verifySupabaseToken } from '../src/auth.js';
import { supabaseStorage, type StorageDriver } from '../src/assets.js';
import { createMemoryRateLimiter } from '../src/operations.js';

type SpyCounters = {
  inTransaction: number;
  writeTxCalls: number;
  readTxCalls: number;
  queries: string[];
};

function createSpyDatabase(base: Database): { db: Database; spy: SpyCounters } {
  const spy: SpyCounters = {
    inTransaction: 0,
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
      spy.inTransaction++;
      try {
        return await base.transaction(tx => fn(wrapSql(tx)));
      } finally {
        spy.inTransaction--;
      }
    },
    readTransaction: async fn => {
      spy.readTxCalls++;
      spy.inTransaction++;
      try {
        return await (base.readTransaction
          ? base.readTransaction(tx => fn(wrapSql(tx)))
          : base.transaction(tx => fn(wrapSql(tx))));
      } finally {
        spy.inTransaction--;
      }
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

before(async () => {
  baseDb = await connect();
  await migrate(baseDb);
  adminToken = await issueToken(baseDb, 'admin', ['admin']);
  ({ db: spyDb, spy } = createSpyDatabase(baseDb));
});

after(async () => {
  await baseDb.close();
});

test('read and read-only query routes use readTransaction while writes use transaction', async () => {
  const app = createApp(spyDb, { rateLimit: 0 });
  const headers = (withBody = false) => ({
    Authorization: `Bearer ${adminToken}`,
    ...(withBody
      ? { 'Content-Type': 'application/json', 'Idempotency-Key': `rt-${++sequence}` }
      : {}),
  });

  // Setup model, entry, publish, preview target & session
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  const createModel = await app.request('/v1/models', {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({
      id: 'article',
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          meta: { type: 'object', additionalProperties: true },
          tags: { type: 'array', items: { type: 'string' } },
          image: { type: 'string', 'x-cms-asset': true },
        },
        required: ['title'],
      },
    }),
  });
  assert.equal(createModel.status, 200);
  assert.equal(spy.writeTxCalls, 1);
  assert.equal(spy.readTxCalls, 0);

  const createEntry = await app.request('/v1/entries', {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({ id: 'hello', model: 'article', data: { title: 'Hello' } }),
  });
  assert.equal(createEntry.status, 200);

  const publishEntry = await app.request('/v1/entries/hello/publish', {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({ revision: 1, expected_published_revision: null }),
  });
  assert.equal(publishEntry.status, 200);

  await app.request('/v1/preview-targets', {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({ id: 'web', url: 'https://preview.example/enter' }),
  });
  const sessionRes = await app.request('/v1/preview-sessions', {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({ target: 'web', entry: 'hello', mode: 'snapshot' }),
  });
  const sessionBody = (await sessionRes.json()) as any;
  const code = new URL(sessionBody.launch_url).searchParams.get('code');

  // Preview exchange writes token_hash -> must use write transaction
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  const exchangeRes = await app.request('/v1/preview-exchanges', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  assert.equal(exchangeRes.status, 200);
  const previewToken = ((await exchangeRes.json()) as any).token;
  assert.equal(spy.writeTxCalls, 1);
  assert.equal(spy.readTxCalls, 0);

  // Management GET read() -> readTransaction
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  assert.equal((await app.request('/v1/models', { headers: headers() })).status, 200);
  assert.equal(spy.writeTxCalls, 0);
  assert.equal(spy.readTxCalls, 1);

  // Public GET read() -> readTransaction
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  assert.equal((await app.request('/v1/content/hello')).status, 200);
  assert.equal(spy.writeTxCalls, 0);
  assert.equal(spy.readTxCalls, 1);

  // Preview GET read() -> readTransaction
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  assert.equal(
    (
      await app.request('/v1/preview/content/hello', {
        headers: { Authorization: `Bearer ${previewToken}` },
      })
    ).status,
    200,
  );
  assert.equal(spy.writeTxCalls, 0);
  assert.equal(spy.readTxCalls, 1);

  // Public POST query() -> readTransaction
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  assert.equal(
    (
      await app.request('/v1/content/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'article' }),
      })
    ).status,
    200,
  );
  assert.equal(spy.writeTxCalls, 0);
  assert.equal(spy.readTxCalls, 1);

  // Management POST query() -> readTransaction
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  assert.equal(
    (
      await app.request('/v1/query', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'article' }),
      })
    ).status,
    200,
  );
  assert.equal(spy.writeTxCalls, 0);
  assert.equal(spy.readTxCalls, 1);

  // PUT write() -> transaction
  spy.writeTxCalls = 0;
  spy.readTxCalls = 0;
  assert.equal(
    (
      await app.request('/v1/entries/hello', {
        method: 'PUT',
        headers: headers(true),
        body: JSON.stringify({ expected_revision: 1, data: { title: 'Updated' } }),
      })
    ).status,
    200,
  );
  assert.equal(spy.writeTxCalls, 1);
  assert.equal(spy.readTxCalls, 0);
});

test('verifyIdentity executes outside any open DB transaction and skips opaque tokens', async () => {
  const verifyObservations: { token: string; inTransaction: number }[] = [];
  const subject = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const app = createApp(spyDb, {
    rateLimit: 0,
    verifyIdentity: async token => {
      verifyObservations.push({ token, inTransaction: spy.inTransaction });
      return token === 'header.payload.signature' ? subject : null;
    },
  });

  // Grant the JWT subject CMS scopes
  const grantRes = await app.request('/v1/identities', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `rt-${++sequence}`,
    },
    body: JSON.stringify({
      id: 'jwt-editor',
      subject,
      scopes: ['content:read', 'content:write'],
    }),
  });
  assert.equal(grantRes.status, 200);
  // Opaque admin token must not trigger verifyIdentity
  assert.equal(verifyObservations.length, 0);

  // GET read route with JWT
  const meRes = await app.request('/v1/me', {
    headers: { Authorization: 'Bearer header.payload.signature' },
  });
  assert.equal(meRes.status, 200);
  assert.equal(((await meRes.json()) as any).id, 'jwt-editor');

  // POST query route with JWT
  const queryRes = await app.request('/v1/query', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer header.payload.signature',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'article' }),
  });
  assert.equal(queryRes.status, 200);

  // POST write route with JWT
  const writeRes = await app.request('/v1/entries', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer header.payload.signature',
      'Content-Type': 'application/json',
      'Idempotency-Key': `rt-${++sequence}`,
    },
    body: JSON.stringify({ id: 'jwt-entry', model: 'article', data: { title: 'JWT Created' } }),
  });
  assert.equal(writeRes.status, 200);

  // Invalid JWT still verifies outside transaction and fails closed with 401
  const badRes = await app.request('/v1/me', {
    headers: { Authorization: 'Bearer bad.jwt.token' },
  });
  assert.equal(badRes.status, 401);

  assert.equal(verifyObservations.length, 4);
  for (const obs of verifyObservations) {
    assert.equal(
      obs.inTransaction,
      0,
      `verifyIdentity ran inside an open transaction for token ${obs.token}`,
    );
  }
});

test('storage upload, info, download and remove execute outside any open DB transaction', async () => {
  const storageEvents: { op: string; inTransaction: number; path: string }[] = [];
  const storage: StorageDriver = {
    bucket: 'private-cms',
    async upload(path) {
      storageEvents.push({ op: 'upload', inTransaction: spy.inTransaction, path });
      return { path, signedUrl: 'https://storage.example/upload', token: 'tok' };
    },
    async info(path) {
      storageEvents.push({ op: 'info', inTransaction: spy.inTransaction, path });
      return { size: 42, mime: 'image/png', etag: 'etag-1' };
    },
    async download(path) {
      storageEvents.push({ op: 'download', inTransaction: spy.inTransaction, path });
      return 'https://storage.example/download';
    },
    async remove(path) {
      storageEvents.push({ op: 'remove', inTransaction: spy.inTransaction, path });
    },
  };

  const app = createApp(spyDb, { storage, rateLimit: 0 });
  const req = async (method: string, path: string, body?: unknown, token: string | null = adminToken, key?: string) => {
    const res = await app.request(path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined
          ? { 'Content-Type': 'application/json', 'Idempotency-Key': key ?? `rt-${++sequence}` }
          : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as any };
  };

  // Create asset, get upload-url, finalize
  assert.equal(
    (await req('POST', '/v1/assets', { id: 'hero-img', size: 42, mime_type: 'image/png' })).status,
    200,
  );
  assert.equal((await req('POST', '/v1/assets/hero-img/upload-url', {})).status, 200);

  const finalizeKey = `finalize-${++sequence}`;
  const finalized = await req('POST', '/v1/assets/hero-img/finalize', {}, adminToken, finalizeKey);
  assert.equal(finalized.status, 200);
  assert.equal(finalized.body.state, 'ready');

  // Idempotency replay on finalize must not call storage.info again
  const infoCountBeforeReplay = storageEvents.filter(e => e.op === 'info').length;
  const replayed = await req('POST', '/v1/assets/hero-img/finalize', {}, adminToken, finalizeKey);
  assert.equal(replayed.status, 200);
  assert.deepEqual(replayed.body, finalized.body);
  assert.equal(storageEvents.filter(e => e.op === 'info').length, infoCountBeforeReplay);

  // Management asset URL download
  assert.equal((await req('GET', '/v1/assets/hero-img/url')).status, 200);

  // Reference & publish asset for public + preview download
  assert.equal(
    (
      await req('POST', '/v1/entries', {
        id: 'asset-page',
        model: 'article',
        data: { title: 'Illustrated', image: 'hero-img' },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await req('POST', '/v1/entries/asset-page/publish', {
        revision: 1,
        expected_published_revision: null,
      })
    ).status,
    200,
  );
  assert.equal((await req('GET', '/v1/content/assets/hero-img/url?width=200', undefined, null)).status, 200);

  const previewSession = await req('POST', '/v1/preview-sessions', {
    target: 'web',
    entry: 'asset-page',
    mode: 'snapshot',
  });
  const code = new URL(previewSession.body.launch_url).searchParams.get('code');
  const exchanged = await req('POST', '/v1/preview-exchanges', { code }, null);
  assert.equal(
    (await req('GET', '/v1/preview/assets/hero-img/url', undefined, exchanged.body.token)).status,
    200,
  );

  // Abandon + cleanup maintenance/assets -> storage.remove outside tx
  assert.equal(
    (await req('POST', '/v1/assets', { id: 'stale-img', size: 10, mime_type: 'image/png' })).status,
    200,
  );
  assert.equal((await req('POST', '/v1/assets/stale-img/abandon', {})).status, 200);
  await baseDb.query(
    "UPDATE cms.asset_cleanup SET remove_after = now() - interval '1 minute' WHERE asset_id = 'stale-img'",
  );
  const cleanupKey = `cleanup-${++sequence}`;
  const cleaned = await req('POST', '/v1/maintenance/assets', {}, adminToken, cleanupKey);
  assert.equal(cleaned.status, 200);
  assert.deepEqual(cleaned.body, { removed: ['stale-img'] });

  // Idempotent replay of cleanup returns same result without calling remove again
  const removeCountBeforeReplay = storageEvents.filter(e => e.op === 'remove').length;
  const cleanedReplay = await req('POST', '/v1/maintenance/assets', {}, adminToken, cleanupKey);
  assert.equal(cleanedReplay.status, 200);
  assert.deepEqual(cleanedReplay.body, { removed: ['stale-img'] });
  assert.equal(storageEvents.filter(e => e.op === 'remove').length, removeCountBeforeReplay);

  assert.deepEqual(
    storageEvents.map(e => e.op),
    ['upload', 'info', 'download', 'download', 'download', 'remove'],
  );
  for (const event of storageEvents) {
    assert.equal(
      event.inTransaction,
      0,
      `storage.${event.op} ran inside an open transaction for ${event.path}`,
    );
  }
});

test('canonical JSON idempotency matches reordered object keys and rejects real payload changes', async () => {
  assert.equal(
    canonicalJson({ z: 1, a: { d: 4, c: 3 }, list: [{ b: 2, a: 1 }] }),
    '{"a":{"c":3,"d":4},"list":[{"a":1,"b":2}],"z":1}',
  );

  const app = createApp(spyDb, { rateLimit: 0 });
  const createKey = `canon-create-${++sequence}`;

  const firstCreate = await app.request('/v1/entries', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': createKey,
    },
    body: '{"model":"article","id":"canon-entry","data":{"title":"Canonical","meta":{"b":2,"a":1},"tags":["x","y"]}}',
  });
  assert.equal(firstCreate.status, 200);
  const firstBody = (await firstCreate.json()) as any;

  // Retry with completely reordered top-level and nested keys -> 200 with identical response
  const reorderedCreate = await app.request('/v1/entries', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': createKey,
    },
    body: '{"data":{"tags":["x","y"],"meta":{"a":1,"b":2},"title":"Canonical"},"id":"canon-entry","model":"article"}',
  });
  assert.equal(reorderedCreate.status, 200);
  assert.deepEqual(await reorderedCreate.json(), firstBody);

  // Retry with reordered array elements -> genuinely different payload -> 409 conflict
  const reorderedArray = await app.request('/v1/entries', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': createKey,
    },
    body: '{"data":{"tags":["y","x"],"meta":{"a":1,"b":2},"title":"Canonical"},"id":"canon-entry","model":"article"}',
  });
  assert.equal(reorderedArray.status, 409);

  // Same test for PUT /v1/entries/:id
  const putKey = `canon-put-${++sequence}`;
  const firstPut = await app.request('/v1/entries/canon-entry', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': putKey,
    },
    body: '{"expected_revision":1,"data":{"meta":{"k2":"v2","k1":"v1"},"title":"Updated"}}',
  });
  assert.equal(firstPut.status, 200);
  const firstPutBody = (await firstPut.json()) as any;

  const reorderedPut = await app.request('/v1/entries/canon-entry', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': putKey,
    },
    body: '{"data":{"title":"Updated","meta":{"k1":"v1","k2":"v2"}},"expected_revision":1}',
  });
  assert.equal(reorderedPut.status, 200);
  assert.deepEqual(await reorderedPut.json(), firstPutBody);

  const changedPut = await app.request('/v1/entries/canon-entry', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': putKey,
    },
    body: '{"data":{"title":"Different","meta":{"k1":"v1","k2":"v2"}},"expected_revision":1}',
  });
  assert.equal(changedPut.status, 409);
});

test('memory rateLimitStore enforces per-bucket limits, returns 429 with Retry-After, recovers after window, and never queries cms.rate_limits', async () => {
  const app = createApp(spyDb, {
    rateLimit: 1,
    rateLimitStore: 'memory',
    rateLimitWindowMs: 40,
  });

  spy.queries.length = 0;

  // delivery bucket: 1st succeeds, 2nd returns 429 + dynamic Retry-After (1s for 40ms window)
  const delivery1 = await app.request('/v1/content-version');
  assert.equal(delivery1.status, 200);
  const delivery2 = await app.request('/v1/content-version');
  assert.equal(delivery2.status, 429);
  assert.equal(delivery2.headers.get('retry-after'), '1');

  // preview bucket is independent: 1st reaches route (401 missing token), 2nd is rate limited (429)
  const preview1 = await app.request('/v1/preview/context');
  assert.equal(preview1.status, 401);
  const preview2 = await app.request('/v1/preview/context');
  assert.equal(preview2.status, 429);
  assert.equal(preview2.headers.get('retry-after'), '1');

  // management bucket is independent: 1st succeeds, 2nd is rate limited (429)
  const mgmt1 = await app.request('/v1/me', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(mgmt1.status, 200);
  const mgmt2 = await app.request('/v1/me', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(mgmt2.status, 429);
  assert.equal(mgmt2.headers.get('retry-after'), '1');

  // Wait for window expiry and confirm recovery
  await new Promise(resolve => setTimeout(resolve, 55));
  const recovered = await app.request('/v1/content-version');
  assert.equal(recovered.status, 200);

  // Confirm ZERO queries touched cms.rate_limits
  const rateLimitQueries = spy.queries.filter(q => q.includes('cms.rate_limits'));
  assert.deepEqual(rateLimitQueries, []);

  // Unit test createMemoryRateLimiter deterministic clock & stale cleanup
  let clock = 1000;
  const limiter = createMemoryRateLimiter(100, () => clock);
  assert.equal(limiter('delivery', 2), true);
  assert.equal(limiter('delivery', 2), true);
  assert.equal(limiter('delivery', 2), false);
  assert.equal(limiter('management', 2), true);
  clock += 100;
  assert.equal(limiter('delivery', 2), true);
});

test('supabaseStorage caches privateBucket verification for TTL and re-verifies after expiry', async () => {
  const originalFetch = globalThis.fetch;
  const priorUrl = process.env.SUPABASE_URL;
  const priorKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const priorBucket = process.env.SUPABASE_STORAGE_BUCKET;

  let bucketChecks = 0;
  let clock = 10_000;

  process.env.SUPABASE_URL = 'https://storage.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
  process.env.SUPABASE_STORAGE_BUCKET = 'cms-assets';

  globalThis.fetch = async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/storage/v1/bucket/cms-assets')) {
      bucketChecks++;
      return Response.json({ id: 'cms-assets', public: false, file_size_limit: 52428800 });
    }
    if (url.includes('/object/upload/sign/')) {
      return Response.json({ url: '/object/upload/sign/cms-assets/a?token=t1' });
    }
    if (url.includes('/object/sign/')) {
      return Response.json({ signedURL: '/object/sign/cms-assets/a?token=d1' });
    }
    return Response.json({});
  };

  try {
    const driver = supabaseStorage({ bucketVerifyTtlMs: 60_000, now: () => clock });
    assert.ok(driver);

    await driver.upload('cms/a/1');
    await driver.download('cms/a/1', 60);
    assert.equal(bucketChecks, 1);

    clock += 59_999;
    await driver.download('cms/a/1', 60);
    assert.equal(bucketChecks, 1);

    clock += 1;
    await driver.download('cms/a/1', 60);
    assert.equal(bucketChecks, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (priorUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = priorUrl;
    if (priorKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = priorKey;
    if (priorBucket === undefined) delete process.env.SUPABASE_STORAGE_BUCKET;
    else process.env.SUPABASE_STORAGE_BUCKET = priorBucket;
  }
});

test('verifySupabaseToken refreshes cached client when SUPABASE_URL changes', async () => {
  const originalFetch = globalThis.fetch;
  const priorUrl = process.env.SUPABASE_URL;
  const priorKey = process.env.SUPABASE_PUBLISHABLE_KEY;

  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256', use: 'sig' };
  const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const makeJwt = (iss: string) => {
    const unsigned =
      encode({ alg: 'ES256', typ: 'JWT', kid: jwk.kid }) +
      '.' +
      encode({
        sub: '11111111-1111-4111-8111-111111111111',
        iss,
        role: 'authenticated',
        aud: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 300,
      });
    return (
      unsigned +
      '.' +
      sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString(
        'base64url',
      )
    );
  };

  const fetchedUrls: string[] = [];
  globalThis.fetch = async (input: string | URL | Request) => {
    fetchedUrls.push(String(input));
    return Response.json({ keys: [jwk] });
  };

  try {
    process.env.SUPABASE_URL = 'https://tenant-one.example';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'key-one';
    assert.equal(
      await verifySupabaseToken(makeJwt('https://tenant-one.example/auth/v1')),
      '11111111-1111-4111-8111-111111111111',
    );

    process.env.SUPABASE_URL = 'https://tenant-two.example';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'key-two';
    assert.equal(
      await verifySupabaseToken(makeJwt('https://tenant-two.example/auth/v1')),
      '11111111-1111-4111-8111-111111111111',
    );

    assert.ok(fetchedUrls.includes('https://tenant-one.example/auth/v1/.well-known/jwks.json'));
    assert.ok(fetchedUrls.includes('https://tenant-two.example/auth/v1/.well-known/jwks.json'));
  } finally {
    globalThis.fetch = originalFetch;
    if (priorUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = priorUrl;
    if (priorKey === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
    else process.env.SUPABASE_PUBLISHABLE_KEY = priorKey;
  }
});

test('DATABASE_POOL_MAX rejects out-of-range values when connecting to Postgres', async () => {
  const prior = process.env.DATABASE_POOL_MAX;
  try {
    for (const invalid of ['0', '101', '-5', 'abc', '1.5']) {
      process.env.DATABASE_POOL_MAX = invalid;
      await assert.rejects(
        connect('postgres://user:pass@localhost:5432/db'),
        /Invalid DATABASE_POOL_MAX/,
      );
    }
  } finally {
    if (prior === undefined) delete process.env.DATABASE_POOL_MAX;
    else process.env.DATABASE_POOL_MAX = prior;
  }
});

test('GET /v1/releases/:id/review executes no FOR SHARE / FOR UPDATE locks inside readTransaction', async () => {
  const app = createApp(spyDb, { rateLimit: 0 });
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        Authorization: `Bearer ${adminToken}`,
        ...(body !== undefined
          ? { 'Content-Type': 'application/json', 'Idempotency-Key': `rt-${++sequence}` }
          : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as any };
  };

  assert.equal((await req('PUT', '/v1/policy', { require_approval: true, expected_version: 1 })).status, 200);
  assert.equal(
    (await req('POST', '/v1/entries', { id: 'review-ro', model: 'article', data: { title: 'Review RO' } })).status,
    200,
  );
  assert.equal(
    (
      await req('POST', '/v1/releases', {
        id: 'rel-ro',
        entries: [{ entry: 'review-ro', revision: 1, expected_published_revision: null }],
      })
    ).status,
    200,
  );

  const beforeSqlCount = spy.queries.length;
  const review = await req('GET', '/v1/releases/rel-ro/review');
  assert.equal(review.status, 200);
  assert.equal(review.body.ready, false);
  assert.ok(review.body.blockers.some((b: any) => b.code === 'approval_required'));

  const executed = spy.queries.slice(beforeSqlCount);
  assert.equal(
    executed.some(sql => /\bFOR\s+(SHARE|UPDATE)\b/i.test(sql)),
    false,
    `Read-only review executed a row-locking query: ${executed.join(' | ')}`,
  );

  // Restore default policy so other tests are unaffected
  assert.equal((await req('PUT', '/v1/policy', { require_approval: false, expected_version: 2 })).status, 200);
});
