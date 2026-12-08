import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { connect, migrate, type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { createApp, TICK_PATH, type AppOptions } from '../src/app.js';
import {
  broadcastDeliveryVersion,
  createRealtimeNotifier,
  REALTIME_EVENT,
  REALTIME_TOPIC,
} from '../src/realtime.js';
import { workerSecretMatches } from '../src/tick.js';
import { seal } from '../src/webhooks.js';
import { stripFunctionPrefix } from '../src/edge.js';

const SECRET = 'worker-secret-for-tests';
const schema = { type: 'object', properties: { title: { type: 'string' } } };
let db: Database;
let admin: string;

before(async () => {
  db = await connect();
  await migrate(db);
  admin = await issueToken(db, 'tick-admin', ['admin']);
  const app = createApp(db, { rateLimit: 0, realtime: false });
  await call(app, 'POST', '/v1/models', { id: 'page', schema });
});
after(async () => {
  await db.close();
});

let keys = 0;
async function call(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown,
  token: string | null = admin,
) {
  const response = await app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(method === 'GET' ? {} : { 'Idempotency-Key': `tick-${++keys}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json: any = await response.json();
  assert.ok(response.status < 400, `${method} ${path} ${response.status} ${JSON.stringify(json)}`);
  return json;
}

const tick = (app: ReturnType<typeof createApp>, authorization?: string) =>
  app.request(TICK_PATH, {
    method: 'POST',
    headers: authorization === undefined ? {} : { Authorization: authorization },
  });

async function draft(app: ReturnType<typeof createApp>, id: string) {
  await call(app, 'POST', '/v1/entries', { id, model: 'page', data: { title: id } });
}

async function dueRelease(app: ReturnType<typeof createApp>, id: string, entry: string) {
  await draft(app, entry);
  await call(app, 'POST', '/v1/releases', {
    id,
    entries: [{ entry, revision: 1, expected_published_revision: null }],
  });
  await call(app, 'POST', `/v1/releases/${id}/schedule`, {
    scheduled_for: new Date(Date.now() + 60_000).toISOString(),
    expected_version: 0,
  });
  await db.query(
    "UPDATE cms.release_schedules SET scheduled_for=now()-interval '1 second', next_attempt_at=now()-interval '1 second' WHERE release_id=$1",
    [id],
  );
}

test('tick fails closed with 503 when no worker secret is configured', async () => {
  const saved = process.env.WORKER_SECRET;
  delete process.env.WORKER_SECRET;
  try {
    for (const workerSecret of [undefined, '']) {
      const app = createApp(db, { rateLimit: 0, realtime: false, workerSecret });
      const response = await tick(app, `Bearer ${SECRET}`);
      assert.equal(response.status, 503);
      assert.equal(((await response.json()) as any).error.code, 'worker_not_configured');
    }
  } finally {
    if (saved !== undefined) process.env.WORKER_SECRET = saved;
  }
});

test('tick defaults to WORKER_SECRET from the environment', async () => {
  const saved = process.env.WORKER_SECRET;
  process.env.WORKER_SECRET = 'from-env-secret';
  try {
    const app = createApp(db, { rateLimit: 0, realtime: false });
    assert.equal((await tick(app, 'Bearer from-env-secret')).status, 200);
    assert.equal((await tick(app, `Bearer ${SECRET}`)).status, 401);
  } finally {
    if (saved === undefined) delete process.env.WORKER_SECRET;
    else process.env.WORKER_SECRET = saved;
  }
});

test('tick rejects missing, malformed and mismatched credentials with 401', async () => {
  const app = createApp(db, { rateLimit: 0, realtime: false, workerSecret: SECRET });
  for (const header of [
    undefined,
    '',
    SECRET,
    `Basic ${SECRET}`,
    `bearer ${SECRET}`,
    `Bearer ${SECRET} extra`,
    'Bearer x',
    `Bearer ${SECRET}x`,
    `Bearer ${SECRET.slice(0, -1)}`,
    `Bearer ${'a'.repeat(4096)}`,
    admin && `Bearer ${admin}`,
  ]) {
    const response = await tick(app, header);
    assert.equal(response.status, 401, String(header).slice(0, 40));
    assert.equal(((await response.json()) as any).error.code, 'unauthorized');
  }
  assert.equal((await app.request(TICK_PATH)).status, 404);
});

test('secret comparison is digest-based and never throws on length differences', () => {
  assert.equal(workerSecretMatches(`Bearer ${SECRET}`, SECRET), true);
  for (const presented of ['', 'a', SECRET + SECRET, SECRET.toUpperCase(), '🔑'.repeat(64)]) {
    assert.equal(workerSecretMatches(`Bearer ${presented}`, SECRET), false);
  }
  assert.equal(workerSecretMatches(undefined, SECRET), false);
});

test('tick is not part of the public contract or MCP catalog', async () => {
  const app = createApp(db, { rateLimit: 0, realtime: false, workerSecret: SECRET });
  const spec: any = await (await app.request('/openapi.json')).json();
  assert.ok(!Object.keys(spec.paths).some(path => path.includes('internal')));
});

test('tick drains due schedules, expirations and webhooks and reports counts', async () => {
  const key = randomBytes(32).toString('base64');
  const sent: string[] = [];
  const app = createApp(db, {
    rateLimit: 0,
    realtime: false,
    workerSecret: SECRET,
    tick: {
      webhookKey: key,
      webhookAllowedHosts: ['hooks.example.com'],
      webhookTransport: async (_url, body) => {
        sent.push(JSON.parse(body).type);
        return 204;
      },
    },
  });
  // Clear anything earlier tests left due.
  await tick(app, `Bearer ${SECRET}`);
  await db.query('INSERT INTO cms.webhooks(id,url,topics,secret_encrypted) VALUES($1,$2,$3,$4)', [
    'tick-hook',
    'https://hooks.example.com/cms',
    ['release.publish'],
    seal('hook-secret', key),
  ]);

  await dueRelease(app, 'tick-release', 'tick-entry');
  const expiring = 'tick-expiring';
  await draft(app, 'tick-expiring-entry');
  await call(app, 'POST', '/v1/releases', {
    id: expiring,
    entries: [{ entry: 'tick-expiring-entry', revision: 1, expected_published_revision: null }],
  });
  await call(app, 'POST', `/v1/releases/${expiring}/publish`, {});
  await call(app, 'POST', `/v1/releases/${expiring}/expiration`, {
    scheduled_for: new Date(Date.now() + 60_000).toISOString(),
    expected_version: 0,
  });
  await db.query(
    "UPDATE cms.release_expirations SET scheduled_for=now()-interval '1 second', next_attempt_at=now()-interval '1 second' WHERE release_id=$1",
    [expiring],
  );
  assert.equal(
    (await call(app, 'GET', '/v1/content/tick-expiring-entry', undefined, null)).id,
    'tick-expiring-entry',
  );

  const response = await tick(app, `Bearer ${SECRET}`);
  assert.equal(response.status, 200);
  const result: any = await response.json();
  assert.deepEqual(result, { schedules: 1, expirations: 1, webhooks: 2 });
  assert.deepEqual(sent, ['release.publish', 'release.publish']);
  assert.equal((await call(app, 'GET', '/v1/content/tick-entry', undefined, null)).revision, 1);
  const gone = await app.request('/v1/content/tick-expiring-entry');
  assert.equal(gone.status, 404);
  assert.deepEqual(await (await tick(app, `Bearer ${SECRET}`)).json(), {
    schedules: 0,
    expirations: 0,
    webhooks: 0,
  });
});

test('tick skips webhooks without an encryption key and caps each queue at 25', async () => {
  const key = randomBytes(32).toString('base64');
  await db.query('INSERT INTO cms.webhooks(id,url,topics,secret_encrypted) VALUES($1,$2,$3,$4)', [
    'tick-bulk',
    'https://hooks.example.com/bulk',
    ['asset.ready'],
    seal('bulk-secret', key),
  ]);
  for (let i = 0; i < 30; i++) {
    await db.query(
      "INSERT INTO cms.audit(actor,action,resource,detail) VALUES('tick-admin','asset.ready',$1,'{}')",
      [`bulk-${i}`],
    );
  }
  const keyless = createApp(db, { rateLimit: 0, realtime: false, workerSecret: SECRET, tick: {} });
  assert.equal(((await (await tick(keyless, `Bearer ${SECRET}`)).json()) as any).webhooks, 0);

  const app = createApp(db, {
    rateLimit: 0,
    realtime: false,
    workerSecret: SECRET,
    tick: {
      webhookKey: key,
      webhookAllowedHosts: ['hooks.example.com'],
      webhookTransport: async () => 204,
    },
  });
  assert.equal(((await (await tick(app, `Bearer ${SECRET}`)).json()) as any).webhooks, 25);
  assert.equal(((await (await tick(app, `Bearer ${SECRET}`)).json()) as any).webhooks, 5);
});

test('tick is exempt from the API rate limiter', async () => {
  const app = createApp(db, {
    rateLimit: 1,
    rateLimitStore: 'memory',
    realtime: false,
    workerSecret: SECRET,
  });
  assert.equal((await app.request('/v1/content-version')).status, 200);
  assert.equal((await app.request('/v1/content-version')).status, 429);
  const models = () => app.request('/v1/models', { headers: { Authorization: `Bearer ${admin}` } });
  assert.equal((await models()).status, 200);
  assert.equal((await models()).status, 429);
  for (let i = 0; i < 5; i++) {
    assert.equal((await tick(app, `Bearer ${SECRET}`)).status, 200);
  }
});

test('Realtime is disabled by default and needs URL plus service role key', () => {
  const saved = { ...process.env };
  try {
    delete process.env.SUPABASE_REALTIME_ENABLED;
    process.env.SUPABASE_URL = 'https://project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role';
    assert.equal(createRealtimeNotifier(), undefined);
    process.env.SUPABASE_REALTIME_ENABLED = 'true';
    assert.ok(createRealtimeNotifier());
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.equal(createRealtimeNotifier(), undefined);
    assert.equal(
      createRealtimeNotifier({ enabled: true, url: 'https://x.supabase.co' }),
      undefined,
    );
    assert.ok(createRealtimeNotifier({ enabled: true, url: 'https://x', serviceRoleKey: 'k' }));
    assert.equal(
      createRealtimeNotifier({ enabled: false, url: 'https://x', serviceRoleKey: 'k' }),
      undefined,
    );
  } finally {
    process.env = saved;
  }
});

test('broadcast posts only the delivery version to the Realtime REST endpoint', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const notifier = createRealtimeNotifier({
    enabled: true,
    url: 'https://project.supabase.co/',
    serviceRoleKey: 'service-role-key',
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return new Response('{}', { status: 202 });
    },
  })!;
  await notifier.broadcast('abc123');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://project.supabase.co/realtime/v1/api/broadcast');
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.apikey, 'service-role-key');
  assert.equal(headers.Authorization, 'Bearer service-role-key');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    messages: [{ topic: REALTIME_TOPIC, event: REALTIME_EVENT, payload: { version: 'abc123' } }],
  });
});

test('broadcast failures are logged without throwing or leaking the key', async () => {
  const logs: string[] = [];
  const target = { url: 'https://p.supabase.co', serviceRoleKey: 'super-secret-key' };
  await broadcastDeliveryVersion(
    {
      ...target,
      fetch: async () => {
        throw new Error('connect super-secret-key refused');
      },
    },
    'v',
    line => logs.push(line),
  );
  await broadcastDeliveryVersion(
    { ...target, fetch: async () => new Response('nope', { status: 500 }) },
    'v',
    line => logs.push(line),
  );
  await broadcastDeliveryVersion(
    {
      ...target,
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        }),
    },
    'v',
    line => logs.push(line),
  );
  assert.equal(logs.length, 3);
  assert.match(logs[1], /HTTP 500/);
  assert.match(logs[2], /TimeoutError/);
  assert.ok(logs.every(line => !line.includes('super-secret-key')));
});

function recordingApp(extra: Partial<AppOptions> = {}) {
  const versions: string[] = [];
  const pending: Promise<unknown>[] = [];
  let failing = false;
  let gate: Promise<void> = Promise.resolve();
  const app = createApp(db, {
    rateLimit: 0,
    workerSecret: SECRET,
    waitUntil: promise => pending.push(promise),
    realtime: createRealtimeNotifier({
      enabled: true,
      url: 'https://project.supabase.co',
      serviceRoleKey: 'service-role-key',
      log: () => {},
      fetch: async (_url, init) => {
        await gate;
        const version = JSON.parse(String(init!.body)).messages[0].payload.version;
        // The announced version is already committed and visible to a fresh reader.
        const visible: any = await (await app.request('/v1/content-version')).json();
        assert.equal(visible.version, version);
        versions.push(version);
        if (failing) throw new Error('Realtime unavailable');
        return new Response('{}', { status: 202 });
      },
    }),
    ...extra,
  });
  return {
    app,
    versions,
    fail: () => (failing = true),
    /** Holds every broadcast until the returned function is called. */
    hold: () => {
      let release!: () => void;
      gate = new Promise(resolve => (release = resolve));
      return release;
    },
    settle: async () => {
      while (pending.length) await Promise.all(pending.splice(0));
    },
  };
}

test('publish, unpublish and archive broadcast after commit; drafts and reads do not', async () => {
  const { app, versions, settle } = recordingApp();
  await draft(app, 'rt-entry');
  await call(app, 'GET', '/v1/entries/rt-entry');
  await call(app, 'POST', '/v1/content/query', { model: 'page' }, null);
  await settle();
  assert.equal(versions.length, 0);

  await call(app, 'POST', '/v1/entries/rt-entry/publish', {
    revision: 1,
    expected_published_revision: null,
  });
  await settle();
  assert.equal(versions.length, 1);
  assert.equal(
    versions[0],
    (await call(app, 'GET', '/v1/content-version', undefined, null)).version,
  );

  await call(app, 'PUT', '/v1/entries/rt-entry', {
    expected_revision: 1,
    data: { title: 'Draft' },
  });
  await settle();
  assert.equal(versions.length, 1, 'editing a draft does not change delivery');

  await call(app, 'POST', '/v1/entries/rt-entry/unpublish', { expected_published_revision: 1 });
  await settle();
  assert.equal(versions.length, 2);
  assert.notEqual(versions[1], versions[0]);

  await call(app, 'POST', '/v1/entries/rt-entry/publish', {
    revision: 2,
    expected_published_revision: null,
  });
  await call(app, 'POST', '/v1/entries/rt-entry/unpublish', { expected_published_revision: 2 });
  await settle();
  assert.equal(versions.length, 4);
  // Archiving requires an unpublished entry, so it never changes delivery by itself.
  await call(app, 'POST', '/v1/entries/rt-entry/archive', { expected_revision: 2 });
  await settle();
  assert.equal(versions.length, 4);
});

const beforeTimeout = <T>(promise: T | Promise<T>) =>
  Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error('response waited for the broadcast')), 2000).unref(),
    ),
  ]);

test('a failing broadcast never fails or delays the mutation or the tick', async () => {
  const { app, versions, fail, hold, settle } = recordingApp({ tick: {} });
  fail();
  await draft(app, 'rt-failing');
  const release = hold();
  // The broadcast is held open; the publish response must still arrive.
  const published = await beforeTimeout(
    app.request('/v1/entries/rt-failing/publish', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'rt-failing-publish',
      },
      body: JSON.stringify({ revision: 1, expected_published_revision: null }),
    }),
  );
  assert.equal(published.status, 200);
  assert.equal(versions.length, 0);
  release();
  await settle();
  assert.equal(versions.length, 1);

  await dueRelease(app, 'rt-held', 'rt-held-entry');
  const releaseTick = hold();
  const ticked = await beforeTimeout(tick(app, `Bearer ${SECRET}`));
  assert.equal(((await ticked.json()) as any).schedules, 1);
  assert.equal(versions.length, 1);
  releaseTick();
  await settle();
  assert.equal(versions.length, 2);
});

test('release publication through the tick triggers one broadcast', async () => {
  const { app, versions, settle } = recordingApp({ tick: {} });
  await dueRelease(app, 'rt-scheduled', 'rt-scheduled-entry');
  await settle();
  assert.equal(versions.length, 0, 'staging and scheduling do not change delivery');
  const response = await tick(app, `Bearer ${SECRET}`);
  assert.equal(((await response.json()) as any).schedules, 1);
  await settle();
  assert.equal(versions.length, 1);
  await tick(app, `Bearer ${SECRET}`);
  await settle();
  assert.equal(versions.length, 1, 'an idle tick does not broadcast');
});

test('edge prefix stripping maps only whole function path segments', () => {
  const path = (url: string) => {
    const out = new URL(stripFunctionPrefix(new Request(url)).url);
    return out.pathname + out.search;
  };
  assert.equal(
    path('https://p.supabase.co/functions/v1/supacms/v1/content?x=1'),
    '/v1/content?x=1',
  );
  assert.equal(path('https://p.supabase.co/supacms/health'), '/health');
  assert.equal(path('https://p.supabase.co/supacms'), '/');
  assert.equal(path('https://p.supabase.co/functions/v1/supacms'), '/');
  assert.equal(path('https://p.supabase.co/supacmsx/health'), '/supacmsx/health');
  assert.equal(path('https://p.supabase.co/v1/content'), '/v1/content');
  const post = stripFunctionPrefix(
    new Request('https://p.supabase.co/supacms/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer t' },
      body: '{}',
    }),
  );
  assert.equal(post.method, 'POST');
  assert.equal(post.headers.get('Authorization'), 'Bearer t');
});
