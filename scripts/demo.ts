import { startWebhooks } from '../src/webhooks.js';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import { connect, migrate } from '../src/db.js';
import { createApp } from '../src/app.js';
import { issueToken } from '../src/auth.js';
import { readFile } from 'node:fs/promises';
import { startScheduler } from '../src/scheduling.js';

// Ephemeral, loopback-only demonstration. No cloud resources or credentials.
const db = await connect(); await migrate(db);
const api = createApp(db);
const token = await issueToken(db, 'demo', ['admin']);
const port = Number(process.env.PORT || 4311);
async function call(method: string, path: string, data?: unknown, credential: string | null = token) {
  const result = await api.request(path, { method, headers: { ...(credential ? { Authorization: `Bearer ${credential}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  const body = await result.json() as any;
  if (!result.ok) throw Object.assign(new Error(body?.error?.message ?? JSON.stringify(body)), { status: result.status });
  return body;
}
async function published<T>(read: Promise<T>) {
  try { return await read; } catch (error: any) { if (error.status === 404) return null; throw error; }
}
await call('POST', '/v1/models', { id: 'settings', kind: 'singleton', title: 'Studio settings', description: 'Site-wide labels shared by every page.', delivery: 'public', ui: { title_field: 'label' }, schema: { type: 'object', additionalProperties: false, required: ['label', 'edition'], properties: { label: { type: 'string', minLength: 1, maxLength: 60 }, edition: { type: 'string', maxLength: 20 } } } });
const settings = await call('POST', '/v1/entries', { model: 'settings', data: { label: 'FIELDNOTES / STUDIO', edition: 'v1.0' } });
await call('POST', `/v1/entries/${settings.id}/publish`, { revision: settings.revision, expected_published_revision: null });
await call('POST', '/v1/models', { id: 'page', title: 'Page', description: 'A marketing page with a heading and a short description.', delivery: 'public', ui: { title_field: 'heading' }, schema: { type: 'object', additionalProperties: false, required: ['heading', 'description'], properties: { heading: { type: 'string', minLength: 1, maxLength: 120 }, description: { type: 'string', maxLength: 500 } } } });
await call('POST', '/v1/entries', { id: 'homepage', model: 'page', data: { heading: 'Content, on your terms.', description: 'A structured home for your content. Powered by Postgres.' } });
await call('POST', '/v1/entries/homepage/publish', { revision: 1, expected_published_revision: null });
await call('PUT', '/v1/entries/homepage', { expected_revision: 1, data: { heading: 'Built for your next idea.', description: 'Your agent writes. Your application renders. You stay in control.' } });
await call('POST', '/v1/preview-targets', { id: 'demo', url: `http://127.0.0.1:${port}/preview` });
async function session(mode: string) {
  const s = await call('POST', '/v1/preview-sessions', { target: 'demo', entry: 'homepage', mode, expires_in: 3600 });
  const code = new URL(s.launch_url).searchParams.get('code');
  return call('POST', '/v1/preview-exchanges', { code }, null);
}
const live = await session('live'), snapshot = await session('snapshot');
const webhooks = startWebhooks(db);
const scheduler = startScheduler(db);
const demo = new Hono();
demo.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) return c.text('Local demo only', 403);
  if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('Origin') !== url.origin) return c.text('Same-origin browser requests required for this demo', 403);
  c.header('Cache-Control', 'no-store'); c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  await next();
});
demo.onError((error, c) => c.json({ error: error.message }, 400));
const html = await readFile(new URL('./demo.html', import.meta.url), 'utf8');
demo.get('/', c => c.html(html));
demo.get('/demo/state', async c => {
  const [entry, diff, settings, publishedEntry, liveEntry, snapshotEntry] = await Promise.all([
    call('GET', '/v1/entries/homepage'),
    call('GET', '/v1/entries/homepage/diff'),
    call('GET', '/v1/content/singletons/settings', undefined, null),
    published(call('GET', '/v1/content/homepage', undefined, null)),
    call('GET', '/v1/preview/content/homepage', undefined, live.token),
    call('GET', '/v1/preview/content/homepage', undefined, snapshot.token),
  ]);
  return c.json({
    settings: settings.data,
    entry: { status: entry.status, revision: entry.revision, published_revision: entry.published_revision },
    diff: { from: diff.from, to: diff.to, changes: diff.changes },
    published: publishedEntry,
    live: liveEntry,
    snapshot: snapshotEntry,
  });
});
demo.post('/demo/save', async c => {
  const { heading, description } = await c.req.json();
  const current = await call('GET', '/v1/entries/homepage');
  return c.json(await call('PATCH', '/v1/entries/homepage', {
    expected_revision: current.revision,
    operations: [{ op: 'set', path: '/heading', value: heading }, { op: 'set', path: '/description', value: description }],
  }));
});
demo.post('/demo/unpublish', async c => {
  const current = await call('GET', '/v1/entries/homepage');
  if (current.published_revision === null) throw new Error('Already unpublished. Publish the draft to go live again.');
  return c.json(await call('POST', '/v1/entries/homepage/unpublish', { expected_published_revision: current.published_revision }));
});
demo.post('/demo/publish', async c => {
  const current = await call('GET', '/v1/entries/homepage');
  return c.json(await call('POST', '/v1/entries/homepage/publish', { revision: current.revision, expected_published_revision: current.published_revision }));
});
demo.post('/demo/launch', async c => c.json(await call('POST', '/v1/preview-sessions', { target: 'demo', entry: 'homepage', mode: 'snapshot' })));
demo.get('/preview', async c => {
  if (c.req.query('code')) {
    const session = await call('POST', '/v1/preview-exchanges', { code: c.req.query('code') }, null);
    setCookie(c, 'supacms_preview', session.token, { httpOnly: true, sameSite: 'Strict', path: '/preview', maxAge: 1800 });
    return c.redirect('/preview');
  }
  return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>supaCMS snapshot</title><style>body{background:#101714;color:#eef7f0;font:20px system-ui;padding:12vw;max-width:900px}small{color:#70e3aa}h1{font-size:clamp(36px,7vw,80px);letter-spacing:-.06em}p{color:#bbcbc1;line-height:1.6}</style><small>SUPACMS · PRIVATE SNAPSHOT</small><h1 id="heading"></h1><p id="description"></p><small id="revision"></small><script>fetch('/preview/content').then(async r=>{if(!r.ok)throw Error('Preview expired or unavailable');return r.json()}).then(r=>{document.getElementById('heading').textContent=r.data.heading;document.getElementById('heading').dataset.cmsField='/data/heading';document.getElementById('description').textContent=r.data.description;document.getElementById('revision').textContent='Revision '+r.revision}).catch(e=>document.getElementById('heading').textContent=e.message)</script></html>`);
});
demo.get('/preview/content', async c => {
  const credential = getCookie(c, 'supacms_preview');
  const result = await api.request('/v1/preview/content/homepage', { headers: { Authorization: `Bearer ${credential || ''}` } });
  return new Response(result.body, { status: result.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
});
demo.route('/', api);
const server = serve({ fetch: demo.fetch, hostname: '127.0.0.1', port }, () => console.log(`supaCMS preview lab: http://127.0.0.1:${port}\nIn-memory PostgreSQL; data disappears when stopped.`));
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => server.close(async () => { await scheduler.stop(); await webhooks.stop(); await db.close(); process.exit(0); }));
