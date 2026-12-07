import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connect, migrate, type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { SupaCMS, CMSApiError } from '../src/sdk.js';
import { createPreviewSession } from '../src/preview-session.js';

let db: Database, app: ReturnType<typeof createApp>, cms: SupaCMS, token: string;
const write = (path: string, body: unknown, method = 'post') => cms.raw(method, path, { body, idempotencyKey: randomUUID() });
const start = async (entry: string, mode: 'live' | 'snapshot' = 'live', client = cms) => {
  const session = await client.raw('post', '/v1/preview-sessions', { body: { target: 'web', entry, mode } });
  const exchange = await client.raw('post', '/v1/preview-exchanges', { body: { code: new URL(session.launch_url).searchParams.get('code') }, token: null });
  return { ...session, token: exchange.token, content: cms.preview(exchange.token) };
};
const version = (token: string, entries?: string[]) => cms.raw('post', '/v1/preview/version', { body: entries ? { entries } : {}, token });
before(async () => {
  db = await connect(); await migrate(db); token = await issueToken(db, 'admin', ['admin']);
  app = createApp(db, { rateLimit: 0 }); cms = new SupaCMS('https://cms.test', token, async (url, init) => app.request(String(url), init));
  await write('/v1/models', { id: 'page', schema: { type: 'object', properties: { title: { type: 'string' }, secret: { type: 'string' }, route: { type: 'string', 'x-cms-path': true }, related: { type: 'string', 'x-cms-reference': 'page' } }, required: ['title'] } });
  await write('/v1/models', { id: 'hidden', schema: { type: 'object', properties: { title: { type: 'string' } } } });
  await write('/v1/preview-targets', { id: 'web', url: 'https://app.test/preview/enter' });
});
after(async () => { await db.close(); });

test('one loader reads public or preview content, routes and references without leaking management credentials', async () => {
  await write('/v1/entries', { id: 'related', model: 'page', data: { title: 'Published related', route: '/related' } });
  await write('/v1/entries/related/publish', { revision: 1, expected_published_revision: null });
  await write('/v1/entries', { id: 'root', model: 'page', data: { title: 'Draft', route: '/draft-only', related: 'related' } });
  const session = await start('root');
  assert.equal((await session.content.get('root')).data.title, 'Draft');
  await assert.rejects(cms.content().get('root'), (e: any) => e.status === 404);
  assert.equal((await session.content.resolve('/draft-only')).entry.entry_id, 'root');
  const results = await session.content.query({ model: 'page', expand: 1, where: { path: '/title', op: 'eq', value: 'Draft' } });
  assert.equal(results.included.related.data.title, 'Published related');
  assert.equal((await session.content.context()).path, '/draft-only');
  assert.deepEqual((await cms.raw('get', '/v1/preview-targets')).items.map((t: any) => t.id), ['web']);
  assert.equal((await app.request('/v1/preview-targets')).status, 401);
  const headers: (string | null)[] = [];
  const recording = new SupaCMS('https://cms.test', 'management-secret', async (_url, init) => { headers.push(new Headers(init?.headers).get('Authorization')); return Response.json({}); });
  await recording.content().get('root'); await recording.preview('preview-secret').asset('image', { width: 400 });
  assert.deepEqual(headers, [null, 'Bearer preview-secret']);
});

test('live invalidation watches root and explicit published dependencies while frozen previews remain stable', async () => {
  const live = await start('root'), frozen = await start('root', 'snapshot');
  const original = await version(live.token), pinned = await version(frozen.token);
  const related = await version(live.token, ['related']);
  await write('/v1/entries/related', { expected_revision: 1, data: { title: 'Unpublished related', route: '/related' } }, 'put');
  assert.deepEqual(await version(live.token, ['related']), related);
  await write('/v1/entries/related/publish', { revision: 2, expected_published_revision: 1 });
  assert.notDeepEqual(await version(live.token, ['related']), related);
  assert.deepEqual(await version(live.token), original);
  await write('/v1/entries/root', { expected_revision: 1, data: { title: 'Edited draft', route: '/new-route', related: 'related' } }, 'put');
  assert.notDeepEqual(await version(live.token), original); assert.deepEqual(await version(frozen.token), pinned);
  assert.equal((await frozen.content.resolve('/draft-only')).entry.data.title, 'Draft');
  assert.equal((await live.content.resolve('/new-route')).entry.data.title, 'Edited draft');
  await assert.rejects(version(live.token, Array(101).fill('root')), (e: any) => e.status === 422);
});

test('preview versions cannot reveal hidden fields, other models or other owners', async () => {
  const scopedToken = await issueToken(db, 'previewer', ['content:read', 'content:write', 'preview:create'], ['page']);
  await db.query('UPDATE cms.credentials SET policy=$1 WHERE id=$2', [JSON.stringify({ own_only: true, read_fields: ['title'] }), 'previewer']);
  const scoped = new SupaCMS('https://cms.test', scopedToken, async (url, init) => app.request(String(url), init));
  await scoped.raw('post', '/v1/entries', { body: { id: 'owned', model: 'page', data: { title: 'Visible', secret: 'one', route: '/private-route' } }, idempotencyKey: randomUUID() });
  const session = await start('owned', 'live', scoped);
  const original = await version(session.token, ['owned', 'root', 'hidden-entry']);
  await write('/v1/entries/owned', { expected_revision: 1, data: { title: 'Visible', secret: 'two', route: '/changed-private-route' } }, 'put');
  await write('/v1/entries', { id: 'hidden-entry', model: 'hidden', data: { title: 'Hidden' } });
  await write('/v1/entries/hidden-entry/publish', { revision: 1, expected_published_revision: null });
  assert.deepEqual(await version(session.token, ['owned', 'root', 'hidden-entry']), original);
  assert.equal((await session.content.context()).path, null);
  await assert.rejects(session.content.get('root'), (e: any) => e.status === 404);
  assert.deepEqual((await session.content.get('owned')).data, { title: 'Visible' });
});

test('preview cookie adapter exchanges once, redirects to the draft route, exits and fails closed', async () => {
  const adapter = createPreviewSession(cms, { origin: 'https://app.test' });
  const launch = await cms.raw('post', '/v1/preview-sessions', { body: { target: 'web', entry: 'root', mode: 'live' } });
  const response = await adapter.enter(new Request(launch.launch_url));
  assert.equal(response.status, 303); assert.equal(response.headers.get('location'), 'https://app.test/new-route');
  const cookie = response.headers.get('set-cookie')!; assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/); assert.match(cookie, /SameSite=Lax/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const request = new Request('https://app.test/new-route', { headers: { cookie: cookie.split(';')[0] } });
  assert.equal((await adapter.content(request).get('root')).data.title, 'Edited draft');
  assert.equal((await adapter.context(request)).entry, 'root');
  assert.equal(typeof (await adapter.version(request, ['root'])).version, 'string');
  for (const read of [() => adapter.context(new Request('https://app.test/')), () => adapter.version(new Request('https://app.test/')), () => adapter.version(new Request('https://app.test/', {headers:{cookie:'supacms_preview=invalid'}}))]) await assert.rejects(read(), (e: any) => e.status === 401);
  await assert.rejects(adapter.enter(new Request(launch.launch_url)), (e: any) => e.status === 401);
  const bad = new Request('https://app.test/', { headers: { cookie: 'supacms_preview=invalid' } });
  await assert.rejects(adapter.content(bad).get('related'), (e: any) => e.status === 401);
  assert.equal(adapter.exit(new Request('https://app.test/preview/exit', { method: 'POST', headers: { origin: 'https://evil.test' } })).status, 403);
  const exit = adapter.exit(new Request('https://app.test/preview/exit', { method: 'POST', headers: { origin: 'https://app.test' } }));
  assert.match(exit.headers.get('set-cookie')!, /Max-Age=0/);
  assert.throws(() => createPreviewSession(cms, { origin: 'http://public.test' }));
});

test('revoked and expired previews terminate all read paths with actionable errors', async () => {
  for (const reason of ['revoked', 'expired']) {
    const session = await start('root');
    if (reason === 'revoked') await write(`/v1/preview-sessions/${session.id}/revoke`, {});
    else await db.query("UPDATE cms.preview_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [session.id]);
    for (const read of [() => session.content.get('root'), () => session.content.context(), () => session.content.query({ model: 'page' }), () => session.content.resolve('/new-route'), () => session.content.asset('missing'), () => version(session.token)]) {
      await assert.rejects(read(), (e: any) => e.code === `preview_${reason}`);
    }
  }
});

test('SDK live subscription refreshes on a watched edit and stops on abort', async () => {
  const session = await start('root'); const abort = new AbortController(); let calls = 0;
  await session.content.subscribe(async () => {
    calls++;
    if (calls === 1) await write('/v1/entries/root', { expected_revision: 2, data: { title: 'Subscription update', route: '/new-route', related: 'related' } }, 'put');
    else abort.abort();
  }, { signal: abort.signal, intervalMs: 250 });
  assert.equal(calls, 2);
});

test('delivery version is transactional and draft edits do not invalidate public content', async () => {
  const initial = await cms.raw('get', '/v1/content-version', { token: null });
  await write('/v1/entries', { id: 'clock', model: 'page', data: { title: 'Clock' } });
  assert.deepEqual(await cms.raw('get', '/v1/content-version', { token: null }), initial);
  await assert.rejects(db.transaction(async tx => { await tx.query("UPDATE cms.entries SET published_revision=1 WHERE id='clock'"); throw Error('rollback'); }));
  assert.deepEqual(await cms.raw('get', '/v1/content-version', { token: null }), initial);
  await write('/v1/entries/clock/publish', { revision: 1, expected_published_revision: null });
  assert.notDeepEqual(await cms.raw('get', '/v1/content-version', { token: null }), initial);
});

test('public and preview traffic cannot consume the management request budget', async () => {
  const limited = createApp(db, { rateLimit: 1 });
  await db.query('DELETE FROM cms.rate_limits');
  assert.equal((await limited.request('/v1/content/related')).status, 200);
  assert.equal((await limited.request('/v1/content/related')).status, 429);
  assert.equal((await limited.request('/v1/preview/context')).status, 401);
  assert.equal((await limited.request('/v1/me', { headers: { Authorization: `Bearer ${token}` } })).status, 200);
});

test('release review reports existing publication blockers without changing content', async () => {
  await write('/v1/entries/clock', { expected_revision: 1, data: { title: 'Clock', route: '/clock-original' } }, 'put');
  await write('/v1/entries/clock/publish', { revision: 2, expected_published_revision: 1 });
  await write('/v1/entries/clock', { expected_revision: 2, data: { title: 'Clock moved', route: '/clock-new' } }, 'put');
  await write('/v1/releases', { id: 'route-review', entries: [{ entry: 'clock', revision: 3, expected_published_revision: 2 }] });
  const redirectsBefore = (await db.query('SELECT * FROM cms.redirects ORDER BY path')).rows;
  assert.equal((await cms.raw('get', '/v1/releases/route-review/review')).ready, true);
  assert.deepEqual((await db.query('SELECT * FROM cms.redirects ORDER BY path')).rows, redirectsBefore);
  assert.equal((await cms.content().resolve('/clock-original')).entry.revision, 2);
  await write('/v1/releases', { id: 'ready', entries: [{ entry: 'clock', revision: 1, expected_published_revision: 2 }] });
  assert.equal((await cms.raw('get', '/v1/releases/ready/review')).ready, true);
  await write('/v1/policy', { require_approval: true, expected_version: 1 }, 'put');
  const blocked = await cms.raw('get', '/v1/releases/ready/review');
  assert.equal(blocked.ready, false); assert.ok(blocked.blockers.some((b: any) => b.code === 'approval_required'));
  assert.equal((await cms.raw('get', '/v1/releases/ready')).state, 'staged');
  assert.equal((await cms.content().get('clock')).revision, 2);
});

test('SDK subscriptions retry transient failures but stop on invalid preview credentials', async () => {
  const abort = new AbortController(); let attempts = 0, errors = 0;
  const transient = new SupaCMS('https://cms.test', undefined, async () => {
    if (++attempts === 1) return Response.json({ error: { code: 'unavailable', message: 'Try later' } }, { status: 503 });
    return Response.json({ version: 'recovered' });
  });
  await transient.preview('token').subscribe(v => { assert.equal(v, 'recovered'); abort.abort(); }, { signal: abort.signal, intervalMs: 250, onError: () => { errors++; } });
  assert.equal(attempts, 2); assert.equal(errors, 1);
  const invalid = new SupaCMS('https://cms.test', undefined, async () => Response.json({ error: { code: 'preview_expired', message: 'Expired' } }, { status: 401 }));
  await assert.rejects(invalid.preview('expired').subscribe(() => assert.fail('No public fallback'), { signal: new AbortController().signal }), (e: any) => e instanceof CMSApiError && e.code === 'preview_expired');
});
