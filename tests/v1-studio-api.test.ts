import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { createApp, parseAllowedOrigins } from '../src/app.js';
import { connect, migrate, type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import type { StorageDriver } from '../src/assets.js';

const USER = '11111111-1111-4111-8111-111111111111';
const EDITOR = '22222222-2222-4222-8222-222222222222';
const JWTS: Record<string, string> = { 'user.jwt.valid': USER, 'editor.jwt.valid': EDITOR };
const verifyIdentity = async (token: string) => JWTS[token] ?? null;
const ORIGIN = 'https://studio.example';

let db: Database;
let app: ReturnType<typeof createApp>;
let admin: string;
let reader: string;
let writer: string;
let reviewer: string;
let spec: any;
let sequence = 0;
const validators = new Map<string, any>();
const storage: StorageDriver = {
  bucket: 'private-cms',
  async upload(path) {
    return { path, token: 'upload-token', signedUrl: 'https://storage.example/upload' };
  },
  async info() {
    return { size: 10, mime: 'image/png', etag: 'etag-v1' };
  },
  async download() {
    return 'https://storage.example/signed';
  },
};

type Options = { token?: string | null; headers?: Record<string, string> };

async function send(method: string, path: string, body?: unknown, options: Options = {}) {
  const token = options.token === undefined ? admin : options.token;
  const response = await app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined
        ? {}
        : { 'Content-Type': 'application/json', 'Idempotency-Key': `v1-${++sequence}` }),
      ...options.headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return response;
}

async function req(method: string, path: string, body?: unknown, options: Options = {}) {
  const response = await send(method, path, body, options);
  const value = (await response.json()) as any;
  const route = Object.keys(spec.paths).find(
    p =>
      new RegExp(`^${p.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(path.split('?')[0]) &&
      spec.paths[p][method.toLowerCase()],
  );
  assert.ok(route, `Contract missing ${method} ${path}`);
  const key = `${method}:${route}:${response.ok}`;
  if (!validators.has(key)) {
    const operation = spec.paths[route][method.toLowerCase()];
    validators.set(
      key,
      new Ajv2020({ strict: false }).compile({
        ...operation.responses[response.ok ? '200' : 'default'].content['application/json'].schema,
        components: spec.components,
      }),
    );
  }
  assert.ok(
    validators.get(key)(value),
    `${key}: ${JSON.stringify(validators.get(key).errors)} ${JSON.stringify(value)}`,
  );
  return { status: response.status, body: value, headers: response.headers };
}

async function ok(method: string, path: string, body?: unknown, options: Options = {}) {
  const result = await req(method, path, body, options);
  assert.equal(result.status, 200, `${method} ${path}: ${JSON.stringify(result.body)}`);
  return result.body;
}

async function status(method: string, path: string, body?: unknown, options: Options = {}) {
  return (await req(method, path, body, options)).status;
}

async function model(id: string, token: string | null = admin) {
  const list = await ok('GET', '/v1/models', undefined, { token });
  return list.items.find((item: any) => item.id === id);
}

async function publish(id: string, revision = 1, expected: number | null = null) {
  return ok('POST', `/v1/entries/${id}/publish`, {
    revision,
    expected_published_revision: expected,
  });
}

async function publishedEntry(id: string, model: string, data: unknown) {
  await ok('POST', '/v1/entries', { id, model, data });
  return publish(id);
}

const titled = {
  type: 'object',
  additionalProperties: false,
  properties: { title: { type: 'string' }, body: { type: 'string' } },
  required: ['title'],
};

before(async () => {
  db = await connect();
  await migrate(db);
  admin = await issueToken(db, 'admin', ['admin']);
  reader = await issueToken(db, 'reader', ['content:read']);
  writer = await issueToken(db, 'writer', ['content:read', 'content:write']);
  reviewer = await issueToken(db, 'reviewer', ['content:read', 'content:approve']);
  process.env.WEBHOOK_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.WEBHOOK_ALLOWED_HOSTS = 'hooks.example.com';
  app = createApp(db, { storage, verifyIdentity, rateLimit: 10_000 });
  spec = await (await app.request('/openapi.json')).json();
  await ok('POST', '/v1/models', { id: 'article', schema: titled, delivery: 'public' });
  await ok('POST', '/v1/models', { id: 'member', schema: titled, delivery: 'authenticated' });
  await ok('POST', '/v1/models', { id: 'secret', schema: titled, delivery: 'private' });
  await ok('POST', '/v1/models', {
    id: 'linked',
    schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        related: { type: 'string', 'x-cms-reference': 'secret' },
      },
      required: ['title'],
    },
  });
  await ok('POST', '/v1/models', {
    id: 'settings',
    kind: 'singleton',
    title: 'Site settings',
    schema: titled,
  });
  await ok('POST', '/v1/preview-targets', { id: 'site', url: 'http://localhost:4311/preview' });
  await ok('POST', '/v1/identities', {
    id: 'editor-identity',
    subject: EDITOR,
    scopes: ['content:read'],
  });
});

after(async () => {
  await db.close();
  delete process.env.WEBHOOK_ENCRYPTION_KEY;
  delete process.env.WEBHOOK_ALLOWED_HOSTS;
});

test('models expose kind, title, description, delivery and ui metadata', async () => {
  const settings = await model('settings');
  assert.equal(settings.kind, 'singleton');
  assert.equal(settings.title, 'Site settings');
  assert.equal(settings.delivery, 'public');
  assert.deepEqual(settings.ui, {});
  assert.ok(settings.created_at && settings.updated_at);
  const list = await ok('GET', '/v1/models');
  assert.ok(list.items.some((item: any) => item.id === 'secret' && item.delivery === 'private'));
  assert.equal(
    await status('POST', '/v1/models', { id: 'bad-kind', kind: 'many', schema: titled }),
    422,
  );
  assert.equal(
    await status('POST', '/v1/models', {
      id: 'bad-delivery',
      delivery: 'everyone',
      schema: titled,
    }),
    422,
  );
});

test('PATCH /v1/models/:id updates metadata without creating a schema version', async () => {
  const before = await model('article');
  const patched = await ok('PATCH', '/v1/models/article', {
    title: 'Articles',
    description: 'Long-form posts',
    ui: { title_field: 'title' },
  });
  assert.equal(patched.title, 'Articles');
  assert.equal(patched.description, 'Long-form posts');
  assert.equal(patched.version, before.version);
  assert.deepEqual(patched.ui, { title_field: 'title' });
  assert.equal(await status('PATCH', '/v1/models/article', {}), 422);
  assert.equal(await status('PATCH', '/v1/models/article', { schema: titled }), 422);
  assert.equal(await status('PATCH', '/v1/models/article', { title: 'x' }, { token: writer }), 403);
  const versions = await ok('GET', '/v1/models/article/versions');
  assert.equal(versions.items.length, 1);
  assert.equal(versions.items[0].model, 'article');
});

test('singletons default their id, reject a second live entry and serve fixed routes', async () => {
  const created = await ok('POST', '/v1/entries', { model: 'settings', data: { title: 'Site' } });
  assert.equal(created.id, 'settings');
  assert.equal(created.model, 'settings');
  assert.equal(created.status, 'draft');
  const duplicate = await req('POST', '/v1/entries', {
    id: 'other-settings',
    model: 'settings',
    data: { title: 'Again' },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'singleton_exists');

  const management = await ok('GET', '/v1/singletons/settings');
  assert.equal(management.id, 'settings');
  assert.equal(
    await status('GET', '/v1/content/singletons/settings', undefined, { token: null }),
    404,
  );
  await publish('settings');
  const delivered = await ok('GET', '/v1/content/singletons/settings', undefined, { token: null });
  assert.equal(delivered.data.title, 'Site');
  assert.equal(delivered.status, 'published');
  assert.equal('draft_revision' in delivered, false);

  const collection = await req('GET', '/v1/singletons/article');
  assert.equal(collection.status, 422);
  assert.equal(collection.body.error.code, 'not_singleton');
});

test('singleton conflicts are enforced by changesets and unarchive', async () => {
  await ok('POST', '/v1/models', { id: 'banner', kind: 'singleton', schema: titled });
  await ok('POST', '/v1/entries', { model: 'banner', data: { title: 'One' } });
  const proposal = await ok('POST', '/v1/changesets', {
    title: 'Second banner',
    operations: [
      { action: 'entry.create', entry: 'banner-two', model: 'banner', data: { title: 'Two' } },
    ],
  });
  assert.match(proposal.id, /^cs_[0-9a-f]{16}$/);
  const review = await ok('GET', `/v1/changesets/${proposal.id}/review`);
  assert.equal(review.valid, false);
  assert.match(JSON.stringify(review), /singleton_exists/);
  const commit = await req('POST', `/v1/changesets/${proposal.id}/commit`, {});
  assert.equal(commit.status, 409);
  assert.match(JSON.stringify(commit.body), /singleton_exists/);
  assert.equal(await status('GET', '/v1/entries/banner-two'), 404);

  await ok('POST', '/v1/entries/banner/archive', { expected_revision: 1 });
  await ok('POST', '/v1/entries', {
    id: 'banner-replacement',
    model: 'banner',
    data: { title: 'Two' },
  });
  const unarchive = await req('POST', '/v1/entries/banner/unarchive', { expected_revision: 1 });
  assert.equal(unarchive.status, 409);
  assert.equal(unarchive.body.error.code, 'singleton_exists');
});

test('entries, changesets, releases and assets receive prefixed auto ids', async () => {
  const entry = await ok('POST', '/v1/entries', { model: 'article', data: { title: 'Auto' } });
  assert.match(entry.id, /^article_[0-9a-f]{16}$/);
  assert.equal(entry.status, 'draft');
  assert.equal(entry.locale, 'und');
  assert.ok(entry.created_at && entry.updated_at);
  const release = await ok('POST', '/v1/releases', {
    title: 'Launch',
    entries: [{ entry: entry.id, revision: 1, expected_published_revision: null }],
  });
  assert.match(release.id, /^rel_[0-9a-f]{16}$/);
  assert.equal(release.title, 'Launch');
  assert.equal(typeof release.baseline_version, 'number');
  const asset = await ok('POST', '/v1/assets', { size: 10, mime_type: 'image/png' });
  assert.match(asset.id, /^asset_[0-9a-f]{16}$/);
  const explicit = await ok('POST', '/v1/entries', {
    id: 'explicit-id',
    model: 'article',
    data: { title: 'x' },
  });
  assert.equal(explicit.id, 'explicit-id');
});

test('entry status moves through draft, published, draft_changes and archived', async () => {
  await ok('POST', '/v1/entries', { id: 'lifecycle', model: 'article', data: { title: 'v1' } });
  const published = await publish('lifecycle');
  assert.equal(published.status, 'published');
  assert.ok(published.published_at);
  const edited = await ok('PATCH', '/v1/entries/lifecycle', {
    expected_revision: 1,
    operations: [{ op: 'set', path: '/title', value: 'v2' }],
  });
  assert.equal(edited.status, 'draft_changes');
  assert.equal(edited.draft_revision, 2);
  assert.equal(edited.published_revision, 1);
  const replaced = await ok('PUT', '/v1/entries/lifecycle', {
    expected_revision: 2,
    data: { title: 'v3' },
  });
  assert.equal(replaced.draft_revision, 3);
  assert.equal(
    await status('PATCH', '/v1/entries/lifecycle', {
      expected_revision: 1,
      operations: [{ op: 'set', path: '/title', value: 'stale' }],
    }),
    409,
  );
  const filtered = await ok('GET', '/v1/entries?model=article&status=draft_changes');
  assert.ok(filtered.items.some((item: any) => item.id === 'lifecycle'));
  assert.ok(filtered.items.every((item: any) => item.status === 'draft_changes'));
});

test('entry diff compares published against draft and explicit revisions', async () => {
  await ok('POST', '/v1/entries', { id: 'diffed', model: 'article', data: { title: 'Before' } });
  await publish('diffed');
  await ok('PUT', '/v1/entries/diffed', {
    expected_revision: 1,
    data: { title: 'After', body: 'New' },
  });
  const diff = await ok('GET', '/v1/entries/diffed/diff');
  assert.equal(diff.id, 'diffed');
  assert.equal(diff.from, 1);
  assert.equal(diff.to, 2);
  const paths = diff.changes.map((change: any) => change.path).sort();
  assert.deepEqual(paths, ['/body', '/title']);
  const same = await ok('GET', '/v1/entries/diffed/diff?from=2&to=2');
  assert.deepEqual(same.changes, []);
  assert.equal(await status('GET', '/v1/entries/diffed/diff?from=9'), 404);
});

test('unpublish removes delivery without touching the draft and guards references', async () => {
  await publishedEntry('to-unpublish', 'article', { title: 'Live' });
  assert.equal(await status('GET', '/v1/content/to-unpublish', undefined, { token: null }), 200);
  const conflict = await req('POST', '/v1/entries/to-unpublish/unpublish', {
    expected_published_revision: 2,
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'publication_conflict');
  const result = await ok('POST', '/v1/entries/to-unpublish/unpublish', {
    expected_published_revision: 1,
  });
  assert.equal(result.status, 'draft');
  assert.equal(result.published_revision, null);
  assert.equal(result.published_at, null);
  assert.equal(result.draft_revision, 1);
  assert.equal(await status('GET', '/v1/content/to-unpublish', undefined, { token: null }), 404);

  await publishedEntry('referenced-secret', 'secret', { title: 'Hidden' });
  await publishedEntry('referrer', 'linked', { title: 'Link', related: 'referenced-secret' });
  const guarded = await req('POST', '/v1/entries/referenced-secret/unpublish', {
    expected_published_revision: 1,
  });
  assert.equal(guarded.status, 409);
  assert.equal(guarded.body.error.code, 'referenced_by_published');
});

test('a public model is readable anonymously with a shared ETag', async () => {
  await publishedEntry('public-one', 'article', { title: 'Hello' });
  const response = await send('GET', '/v1/content/public-one', undefined, { token: null });
  assert.equal(response.status, 200);
  const etag = response.headers.get('ETag');
  assert.ok(etag);
  assert.doesNotMatch(response.headers.get('Cache-Control') ?? '', /private/);
  assert.match(response.headers.get('Vary') ?? '', /Authorization/);
  const body = (await response.json()) as any;
  assert.equal(body.id, 'public-one');
  assert.equal(body.status, 'published');
  assert.equal('actor' in body, false);
  assert.equal('published_revision' in body, false);
  const revalidated = await send('GET', '/v1/content/public-one', undefined, {
    token: null,
    headers: { 'If-None-Match': etag! },
  });
  assert.equal(revalidated.status, 304);
});

test('a broken bearer token is rejected even for public content', async () => {
  const response = await req('GET', '/v1/content/public-one', undefined, {
    token: 'not.a.validjwt',
  });
  assert.equal(response.status, 401);
  assert.equal(await status('GET', '/v1/content/public-one', undefined, { token: 'garbage' }), 401);
  const malformed = await send('GET', '/v1/content/public-one', undefined, {
    token: null,
    headers: { Authorization: 'Basic abc' },
  });
  assert.equal(malformed.status, 401);
});

test('authenticated delivery accepts any verified Supabase Auth JWT', async () => {
  await publishedEntry('members-only', 'member', { title: 'Members' });
  assert.equal(await status('GET', '/v1/content/members-only', undefined, { token: null }), 401);
  const response = await req('GET', '/v1/content/members-only', undefined, {
    token: 'user.jwt.valid',
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.title, 'Members');
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.match(response.headers.get('Vary') ?? '', /Authorization/);
  assert.equal(response.headers.get('ETag'), null);
  const anonymousList = await ok('GET', '/v1/content?model=article', undefined, { token: null });
  assert.ok(anonymousList.items.every((item: any) => item.model === 'article'));
  const hidden = await ok('GET', '/v1/content?model=member', undefined, { token: null });
  assert.deepEqual(hidden.items, []);
  const memberList = await ok('GET', '/v1/content?model=member', undefined, {
    token: 'user.jwt.valid',
  });
  assert.deepEqual(
    memberList.items.map((item: any) => item.id),
    ['members-only'],
  );
});

test('private delivery requires a credential with read scope', async () => {
  await publishedEntry('private-one', 'secret', { title: 'Classified' });
  assert.equal(await status('GET', '/v1/content/private-one', undefined, { token: null }), 401);
  assert.equal(
    await status('GET', '/v1/content/private-one', undefined, { token: 'user.jwt.valid' }),
    403,
  );
  const identity = await ok('GET', '/v1/content/private-one', undefined, {
    token: 'editor.jwt.valid',
  });
  assert.equal(identity.data.title, 'Classified');
  const token = await send('GET', '/v1/content/private-one', undefined, { token: reader });
  assert.equal(token.status, 200);
  assert.equal(token.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(
    await status('POST', '/v1/content/query', { model: 'member' }, { token: 'user.jwt.valid' }),
    200,
  );
});

test('content query and expand never leak entries above the caller delivery level', async () => {
  await publishedEntry('hidden-target', 'secret', { title: 'Hidden' });
  await ok('PATCH', '/v1/models/linked', { delivery: 'public' });
  await publishedEntry('public-link', 'linked', { title: 'Link', related: 'hidden-target' });
  const anonymous = await ok(
    'POST',
    '/v1/content/query',
    { model: 'linked', expand: 1 },
    { token: null },
  );
  const item = anonymous.items.find((entry: any) => entry.id === 'public-link');
  assert.ok(item);
  assert.equal(anonymous.included?.['hidden-target'], undefined);
  const privileged = await ok(
    'POST',
    '/v1/content/query',
    { model: 'linked', expand: 1 },
    { token: reader },
  );
  assert.equal(privileged.included['hidden-target'].data.title, 'Hidden');
  assert.equal(
    await status('POST', '/v1/content/query', { model: 'secret' }, { token: null }),
    401,
  );
});

test('management tokens on delivery routes see the published revision, not the draft', async () => {
  await publishedEntry('ahead', 'article', { title: 'Published' });
  await ok('PUT', '/v1/entries/ahead', { expected_revision: 1, data: { title: 'Draft' } });
  const single = await ok('GET', '/v1/content/ahead', undefined, { token: reader });
  assert.equal(single.data.title, 'Published');
  const listed = await ok(
    'POST',
    '/v1/content/query',
    { model: 'article', limit: 100 },
    { token: reader },
  );
  assert.equal(listed.items.find((entry: any) => entry.id === 'ahead').data.title, 'Published');
  const draft = await ok('GET', '/v1/entries/ahead', undefined, { token: reader });
  assert.equal(draft.data.title, 'Draft');
  assert.equal(draft.status, 'draft_changes');
});

test('delivery asset URLs require a permitted published reference', async () => {
  await ok('POST', '/v1/models', {
    id: 'public-gallery',
    schema: { type: 'object', properties: { image: { type: 'string', 'x-cms-asset': true } } },
  });
  await ok('POST', '/v1/models', {
    id: 'private-gallery',
    delivery: 'private',
    schema: { type: 'object', properties: { image: { type: 'string', 'x-cms-asset': true } } },
  });
  for (const id of ['public-img', 'private-img', 'unused-img']) {
    await ok('POST', '/v1/assets', { id, size: 10, mime_type: 'image/png' });
    await ok('POST', `/v1/assets/${id}/finalize`, {});
  }
  await publishedEntry('public-gallery-one', 'public-gallery', { image: 'public-img' });
  await publishedEntry('private-gallery-one', 'private-gallery', { image: 'private-img' });
  const url = await ok('GET', '/v1/content/assets/public-img/url', undefined, { token: null });
  assert.equal(url.url, 'https://storage.example/signed');
  assert.equal(
    await status('GET', '/v1/content/assets/private-img/url', undefined, { token: null }),
    404,
  );
  assert.equal(
    await status('GET', '/v1/content/assets/unused-img/url', undefined, { token: null }),
    404,
  );
  assert.equal(
    await status('GET', '/v1/content/assets/private-img/url', undefined, { token: reader }),
    200,
  );
  await ok('PUT', '/v1/asset-families/hero', { asset: 'public-img', expected_version: 0 });
  await ok('PUT', '/v1/asset-families/hero', { asset: 'unused-img', expected_version: 1 });
  const families = await ok('GET', '/v1/asset-families');
  assert.equal(families.items.find((family: any) => family.id === 'hero').asset_count, 2);
  const ready = await ok('GET', '/v1/assets?state=ready&mime_prefix=image/');
  assert.ok(ready.items.length >= 3);
  assert.equal(ready.items.find((a: any) => a.id === 'public-img').family_id, 'hero');
  assert.equal(ready.items.find((a: any) => a.id === 'private-img').family_id, null);
  assert.equal((await ok('GET', '/v1/assets/unused-img')).family_id, 'hero');
  assert.ok(ready.items.every((asset: any) => asset.state === 'ready'));
});

test('changesets list, filter and reject without changing content', async () => {
  const first = await ok(
    'POST',
    '/v1/changesets',
    {
      title: 'Proposal',
      description: 'Adds an article',
      operations: [
        {
          action: 'entry.create',
          entry: 'proposed-article',
          model: 'article',
          data: { title: 'x' },
        },
      ],
    },
    { token: writer },
  );
  assert.equal(first.title, 'Proposal');
  assert.equal(first.state, 'proposed');
  const listed = await ok('GET', '/v1/changesets?state=proposed', undefined, { token: reader });
  const summary = listed.items.find((item: any) => item.id === first.id);
  assert.equal(summary.operation_count, 1);
  assert.deepEqual(summary.models, ['article']);
  assert.deepEqual(summary.entries, ['proposed-article']);
  assert.equal(
    await status('POST', `/v1/changesets/${first.id}/reject`, { reason: 'no' }, { token: reader }),
    403,
  );
  const rejected = await ok(
    'POST',
    `/v1/changesets/${first.id}/reject`,
    { reason: 'Not now' },
    { token: writer },
  );
  assert.equal(rejected.state, 'rejected');
  assert.equal(rejected.rejection_reason, 'Not now');
  assert.equal(rejected.rejected_by, 'writer');
  const again = await req('POST', `/v1/changesets/${first.id}/reject`, {}, { token: writer });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'changeset_closed');
  const commit = await req('POST', `/v1/changesets/${first.id}/commit`, {});
  assert.equal(commit.status, 409);
  assert.equal(await status('GET', '/v1/entries/proposed-article'), 404);
  const closed = await ok('GET', '/v1/changesets?state=rejected');
  assert.ok(closed.items.some((item: any) => item.id === first.id));
  assert.ok(closed.items.every((item: any) => item.state === 'rejected'));
  for (const legacy of [`/v1/changesets/${first.id}/diff`, `/v1/changesets/${first.id}/validate`]) {
    assert.equal((await send('GET', legacy)).status, 404);
  }
});

test('releases list for content readers with state filter and cursor pagination', async () => {
  for (const n of [1, 2, 3]) {
    await ok('POST', '/v1/entries', {
      id: `paged-${n}`,
      model: 'article',
      data: { title: `${n}` },
    });
    await ok('POST', '/v1/releases', {
      id: `paged-release-${n}`,
      entries: [{ entry: `paged-${n}`, revision: 1, expected_published_revision: null }],
    });
  }
  const page = await ok('GET', '/v1/releases?state=staged&limit=2', undefined, { token: reader });
  assert.equal(page.items.length, 2);
  assert.ok(page.next_cursor);
  assert.ok(page.items.every((item: any) => item.state === 'staged' && item.entry_count === 1));
  const next = await ok(
    'GET',
    `/v1/releases?state=staged&limit=2&after=${page.next_cursor}`,
    undefined,
    {
      token: reader,
    },
  );
  const seen = new Set([...page.items, ...next.items].map((item: any) => item.id));
  assert.equal(seen.size, page.items.length + next.items.length);
  assert.equal(await status('GET', '/v1/releases?after=bogus'), 422);
});

test('entries list filters by model, locale and status with updated_at sorting', async () => {
  const sorted = await ok('GET', '/v1/entries?model=article&sort=updated_at&limit=3');
  assert.equal(sorted.items.length, 3);
  const times = sorted.items.map((item: any) => Date.parse(item.updated_at));
  assert.deepEqual(
    [...times].sort((a, b) => b - a),
    times,
  );
  assert.ok(sorted.next_cursor);
  const next = await ok(
    'GET',
    `/v1/entries?model=article&sort=updated_at&limit=3&after=${sorted.next_cursor}`,
  );
  assert.ok(
    next.items.every((item: any) => !sorted.items.some((seen: any) => seen.id === item.id)),
  );
  const locale = await ok('GET', '/v1/entries?locale=und&limit=100');
  assert.ok(locale.items.every((item: any) => item.locale === 'und'));
  assert.equal(await status('GET', '/v1/entries?status=bogus'), 422);
  const archived = await ok('GET', '/v1/entries?status=archived');
  assert.ok(archived.items.some((item: any) => item.id === 'banner'));
});

test('DELETE routes revoke credentials and preview sessions and abandon assets', async () => {
  const issued = await ok('POST', '/v1/credentials', { id: 'temporary', scopes: ['content:read'] });
  assert.ok(issued.token);
  await ok('DELETE', '/v1/credentials/temporary', {});
  assert.equal(await status('GET', '/v1/entries', undefined, { token: issued.token }), 401);
  assert.equal(
    await status('GET', '/v1/content/public-one', undefined, { token: issued.token }),
    401,
  );

  const credentials = await ok('GET', '/v1/credentials?kind=identity');
  assert.ok(
    credentials.items.some((item: any) => item.id === 'editor-identity' && item.subject === EDITOR),
  );
  assert.ok(credentials.items.every((item: any) => item.kind === 'identity'));
  assert.doesNotMatch(JSON.stringify(credentials), /token_hash/);
  const inactive = await ok('GET', '/v1/credentials?active=false');
  assert.ok(inactive.items.some((item: any) => item.id === 'temporary' && item.revoked === true));

  await ok('POST', '/v1/assets', { id: 'pending-asset', size: 10, mime_type: 'image/png' });
  await ok('DELETE', '/v1/assets/pending-asset', {});
  assert.equal(await status('POST', '/v1/assets/pending-asset/finalize', {}), 409);

  const session = await ok('POST', '/v1/preview-sessions', { target: 'site', entry: 'lifecycle' });
  const sessions = await ok('GET', '/v1/preview-sessions?active=true');
  assert.ok(sessions.items.some((item: any) => item.id === session.id));
  assert.doesNotMatch(JSON.stringify(sessions), /hash/);
  await ok('DELETE', `/v1/preview-sessions/${session.id}`, {});
  const after = await ok('GET', '/v1/preview-sessions?active=true');
  assert.ok(!after.items.some((item: any) => item.id === session.id));

  for (const legacy of ['/v1/credentials/temporary/revoke', '/v1/assets/pending-asset/abandon']) {
    assert.equal((await send('POST', legacy, {})).status, 404);
  }
});

test('x-cms-ui hints and ui metadata never reveal fields hidden by read_fields', async () => {
  await ok('POST', '/v1/models', {
    id: 'profile',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', 'x-cms-ui': { widget: 'text' } },
        salary: { type: 'number', 'x-cms-ui': { widget: 'currency', label: 'Salary' } },
      },
    },
    ui: {
      title_field: 'name',
      subtitle_field: 'salary',
      field_order: ['name', 'salary'],
      list_columns: ['name', 'salary'],
      fields: { name: { help: 'Full name' }, salary: { help: 'Annual pay' } },
      groups: [
        { label: 'Main', fields: ['name'] },
        { label: 'Pay', fields: ['salary'] },
      ],
    },
  });
  await ok('POST', '/v1/credentials', { id: 'redacted', scopes: ['content:read'] });
  const issued = await ok('POST', '/v1/credentials', {
    id: 'redacted-reader',
    scopes: ['content:read'],
  });
  await ok('PUT', '/v1/credentials/redacted-reader/policy', { policy: { read_fields: ['name'] } });
  const visible = await model('profile', issued.token);
  const text = JSON.stringify(visible);
  assert.doesNotMatch(text, /salary|Salary|Annual pay|currency/);
  assert.deepEqual(visible.ui.field_order, ['name']);
  assert.deepEqual(visible.ui.list_columns, ['name']);
  assert.equal(visible.ui.title_field, 'name');
  assert.equal('subtitle_field' in visible.ui, false);
  assert.deepEqual(Object.keys(visible.ui.fields), ['name']);
  assert.deepEqual(visible.ui.groups, [
    { label: 'Main', fields: ['name'] },
    { label: 'Pay', fields: [] },
  ]);
  const versions = await ok('GET', '/v1/models/profile/versions', undefined, {
    token: issued.token,
  });
  assert.doesNotMatch(JSON.stringify(versions), /salary|Salary|currency/);
  assert.deepEqual(Object.keys(versions.items[0].schema.properties), ['name']);
  const full = await model('profile');
  assert.match(JSON.stringify(full), /Annual pay/);
  assert.match(JSON.stringify(full), /currency/);
  await ok('POST', '/v1/entries', {
    id: 'profile-one',
    model: 'profile',
    data: { name: 'Ada', salary: 1 },
  });
  const entry = await ok('GET', '/v1/entries/profile-one', undefined, { token: issued.token });
  assert.deepEqual(entry.data, { name: 'Ada' });
});

test('CORS allows only exact configured origins and answers preflight without the database', async () => {
  const broken = new Proxy({} as Database, {
    get() {
      return () => {
        throw new Error('database touched');
      };
    },
  });
  const cors = createApp(broken, { corsAllowedOrigins: [ORIGIN], storage, rateLimit: 10_000 });
  const preflight = await cors.request('/v1/content/anything', {
    method: 'OPTIONS',
    headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'GET' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /Authorization/);
  assert.match(preflight.headers.get('Access-Control-Allow-Methods') ?? '', /PATCH/);
  assert.match(preflight.headers.get('Vary') ?? '', /Origin/);
  const denied = await cors.request('/v1/content/anything', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null);

  const configured = createApp(db, { corsAllowedOrigins: [ORIGIN], storage, rateLimit: 10_000 });
  const allowed = await configured.request('/v1/content/public-one', {
    headers: { Origin: ORIGIN },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(allowed.headers.get('Access-Control-Expose-Headers') ?? '', /ETag/);
  const foreign = await configured.request('/v1/content/public-one', {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(foreign.headers.get('Access-Control-Allow-Origin'), null);
  const defaults = await app.request('/v1/content/public-one', { headers: { Origin: ORIGIN } });
  assert.equal(defaults.headers.get('Access-Control-Allow-Origin'), null);

  const previous = process.env.CORS_ALLOWED_ORIGINS;
  try {
    process.env.CORS_ALLOWED_ORIGINS = `${ORIGIN}, http://localhost:4321`;
    assert.deepEqual(parseAllowedOrigins(), [ORIGIN, 'http://localhost:4321']);
    for (const bad of [
      '*',
      'https://studio.example/path',
      'ftp://studio.example',
      'studio.example',
    ]) {
      process.env.CORS_ALLOWED_ORIGINS = bad;
      assert.throws(() => parseAllowedOrigins());
    }
  } finally {
    if (previous === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
    else process.env.CORS_ALLOWED_ORIGINS = previous;
  }
});

test('OpenAPI documents delivery security, the new routes and drops legacy verb routes', () => {
  const content = spec.paths['/v1/content/{id}'].get;
  assert.deepEqual(content.security, [{}, { managementToken: [] }, { supabaseAuth: [] }]);
  assert.ok(spec.components.securitySchemes.supabaseAuth);
  for (const [path, method] of [
    ['/v1/singletons/{model}', 'get'],
    ['/v1/content/singletons/{model}', 'get'],
    ['/v1/models/{id}', 'patch'],
    ['/v1/models/{id}/versions', 'get'],
    ['/v1/entries/{id}', 'patch'],
    ['/v1/entries/{id}/diff', 'get'],
    ['/v1/entries/{id}/unpublish', 'post'],
    ['/v1/changesets', 'get'],
    ['/v1/changesets/{id}/reject', 'post'],
    ['/v1/releases', 'get'],
    ['/v1/credentials', 'get'],
    ['/v1/credentials/{id}', 'delete'],
    ['/v1/preview-sessions', 'get'],
    ['/v1/preview-sessions/{id}', 'delete'],
    ['/v1/asset-families', 'get'],
    ['/v1/assets/{id}', 'delete'],
    ['/v1/webhooks/{id}', 'delete'],
  ]) {
    assert.ok(spec.paths[path]?.[method], `missing ${method} ${path}`);
  }
  for (const legacy of [
    '/v1/entries/{id}/patch',
    '/v1/changesets/{id}/diff',
    '/v1/changesets/{id}/validate',
    '/v1/credentials/{id}/revoke',
    '/v1/assets/{id}/abandon',
  ]) {
    assert.equal(spec.paths[legacy], undefined, legacy);
  }
});

test('Studio lists honour model grants, own_only and preview session ownership', async () => {
  const scoped = await issueToken(
    db,
    'article-scope',
    ['content:read', 'content:write', 'preview:create'],
    ['article'],
  );
  const owner = await ok('POST', '/v1/credentials', {
    id: 'owner-only',
    scopes: ['content:read', 'content:write'],
  });
  await ok('PUT', '/v1/credentials/owner-only/policy', { policy: { own_only: true } });

  const create = (entry: string, model: string) => ({
    action: 'entry.create',
    entry,
    model,
    data: { title: entry },
  });
  const mixed = await ok(
    'POST',
    '/v1/changesets',
    { operations: [create('mixed-a', 'article'), create('mixed-s', 'secret')] },
    { token: writer },
  );
  const articleOnly = await ok(
    'POST',
    '/v1/changesets',
    { operations: [create('only-a', 'article')] },
    { token: writer },
  );
  const own = await ok(
    'POST',
    '/v1/changesets',
    { operations: [create('own-a', 'article')] },
    { token: owner.token },
  );
  const scopedIds = (
    await ok('GET', '/v1/changesets?limit=100', undefined, { token: scoped })
  ).items.map((item: any) => item.id);
  assert.ok(scopedIds.includes(articleOnly.id));
  assert.ok(!scopedIds.includes(mixed.id));
  const ownIds = (
    await ok('GET', '/v1/changesets?limit=100', undefined, { token: owner.token })
  ).items.map((item: any) => item.id);
  assert.deepEqual(ownIds, [own.id]);

  await ok('POST', '/v1/entries', { id: 'scope-article', model: 'article', data: { title: 'a' } });
  await ok('POST', '/v1/entries', { id: 'scope-secret', model: 'secret', data: { title: 's' } });
  const item = (entry: string) => ({ entry, revision: 1, expected_published_revision: null });
  await ok('POST', '/v1/releases', {
    id: 'scope-mixed',
    entries: [item('scope-article'), item('scope-secret')],
  });
  await ok('POST', '/v1/releases', { id: 'scope-article-only', entries: [item('scope-article')] });
  const releaseIds = (
    await ok('GET', '/v1/releases?limit=100', undefined, { token: scoped })
  ).items.map((release: any) => release.id);
  assert.ok(releaseIds.includes('scope-article-only'));
  assert.ok(!releaseIds.includes('scope-mixed'));
  assert.deepEqual(
    (await ok('GET', '/v1/releases?limit=100', undefined, { token: owner.token })).items,
    [],
  );

  const mine = await ok(
    'POST',
    '/v1/preview-sessions',
    { target: 'site', entry: 'scope-article' },
    {
      token: scoped,
    },
  );
  const theirs = await ok('POST', '/v1/preview-sessions', {
    target: 'site',
    entry: 'scope-article',
  });
  const visible = (await ok('GET', '/v1/preview-sessions', undefined, { token: scoped })).items.map(
    (session: any) => session.id,
  );
  assert.ok(visible.includes(mine.id));
  assert.ok(!visible.includes(theirs.id));
  const all = (await ok('GET', '/v1/preview-sessions?limit=100')).items.map(
    (session: any) => session.id,
  );
  assert.ok(all.includes(mine.id) && all.includes(theirs.id));
  assert.equal(
    await status('DELETE', `/v1/preview-sessions/${theirs.id}`, {}, { token: scoped }),
    403,
  );
  const stillActive = await ok('GET', '/v1/preview-sessions?active=true&limit=100');
  assert.ok(stillActive.items.some((session: any) => session.id === theirs.id));
});

test('release approval and schedule DELETE routes, webhook DELETE and approval-gated unpublish', async () => {
  await ok('POST', '/v1/entries', { id: 'governed', model: 'article', data: { title: 'g' } });
  await ok('POST', '/v1/releases', {
    id: 'governed-release',
    entries: [{ entry: 'governed', revision: 1, expected_published_revision: null }],
  });
  const approval = await ok(
    'POST',
    '/v1/releases/governed-release/approve',
    { note: 'Looks good' },
    {
      token: reviewer,
    },
  );
  assert.equal(approval.note, 'Looks good');
  await ok('DELETE', '/v1/releases/governed-release/approval', {}, { token: reviewer });
  const scheduled = await ok('POST', '/v1/releases/governed-release/schedule', {
    scheduled_for: new Date(Date.now() + 3_600_000).toISOString(),
    expected_version: 0,
  });
  const cancelled = await ok('DELETE', '/v1/releases/governed-release/schedule', {
    expected_version: scheduled.version,
  });
  assert.equal(cancelled.status, 'cancelled');

  await ok('POST', '/v1/webhooks', {
    id: 'studio-hook',
    url: 'https://hooks.example.com/events',
    topics: ['release.publish'],
  });
  assert.deepEqual(await ok('DELETE', '/v1/webhooks/studio-hook', {}), {
    id: 'studio-hook',
    enabled: false,
  });

  await publishedEntry('gated', 'article', { title: 'Gated' });
  const policy = await ok('GET', '/v1/policy');
  await ok('PUT', '/v1/policy', { require_approval: true, expected_version: policy.version });
  try {
    const gated = await req('POST', '/v1/entries/gated/unpublish', {
      expected_published_revision: 1,
    });
    assert.equal(gated.status, 409);
    assert.equal(gated.body.error.code, 'approval_required');
  } finally {
    await ok('PUT', '/v1/policy', {
      require_approval: false,
      expected_version: policy.version + 1,
    });
  }
  await ok('POST', '/v1/entries/gated/unpublish', { expected_published_revision: 1 });
});

test('unpublish names the referencing entry to model-scoped publishers who can read it', async () => {
  await publishedEntry('scoped-secret', 'secret', { title: 'Hidden' });
  await publishedEntry('scoped-referrer', 'linked', { title: 'Link', related: 'scoped-secret' });
  const visible = await issueToken(
    db,
    'scoped-publisher',
    ['content:read', 'content:publish'],
    ['secret', 'linked'],
  );
  const blind = await issueToken(
    db,
    'blind-publisher',
    ['content:read', 'content:publish'],
    ['secret'],
  );
  const named = await req(
    'POST',
    '/v1/entries/scoped-secret/unpublish',
    { expected_published_revision: 1 },
    { token: visible },
  );
  assert.equal(named.status, 409);
  assert.equal(named.body.error.code, 'referenced_by_published');
  assert.deepEqual(named.body.error.details, { entry: 'scoped-referrer' });
  const hidden = await req(
    'POST',
    '/v1/entries/scoped-secret/unpublish',
    { expected_published_revision: 1 },
    { token: blind },
  );
  assert.equal(hidden.status, 409);
  assert.equal(hidden.body.error.details, undefined);
});

test('bodyless DELETE with Content-Length: 0 and no Content-Type is accepted', async () => {
  await ok('POST', '/v1/credentials', { id: 'zero-length', scopes: ['content:read'] });
  const response = await send('DELETE', '/v1/credentials/zero-length', undefined, {
    headers: { 'Content-Length': '0', 'Idempotency-Key': 'zero-length-delete' },
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { id: 'zero-length', revoked: true });
});

test('programmatic CORS origins are validated like CORS_ALLOWED_ORIGINS', () => {
  for (const bad of [
    '*',
    'https://studio.example/path',
    'ftp://studio.example',
    'studio.example',
  ]) {
    assert.throws(() => createApp(db, { corsAllowedOrigins: [bad], storage }), /CORS/);
  }
  assert.doesNotThrow(() => createApp(db, { corsAllowedOrigins: [ORIGIN], storage }));
});

test('GET /ready fails on a database missing discussion, model or entry columns', async () => {
  const isolated = await connect();
  try {
    await migrate(isolated);
    const ready = createApp(isolated, { rateLimit: 0, storage });
    assert.equal((await ready.request('/ready')).status, 200);
    await isolated.exec('ALTER TABLE cms.discussion_messages RENAME COLUMN version TO old_version');
    assert.equal((await ready.request('/ready')).status, 503);
    await isolated.exec('ALTER TABLE cms.discussion_messages RENAME COLUMN old_version TO version');
    assert.equal((await ready.request('/ready')).status, 200);
    await isolated.exec('ALTER TABLE cms.models RENAME COLUMN kind TO legacy_kind');
    assert.equal((await ready.request('/ready')).status, 503);
    await isolated.exec('ALTER TABLE cms.models RENAME COLUMN legacy_kind TO kind');
    assert.equal((await ready.request('/ready')).status, 200);
    await isolated.exec(
      'ALTER TABLE cms.entries RENAME COLUMN published_at TO legacy_published_at',
    );
    assert.equal((await ready.request('/ready')).status, 503);
  } finally {
    await isolated.close();
  }
});

test('a valid credential without content:read gets 403 on delivery routes', async () => {
  const schemaOnly = await issueToken(db, 'schema-only', ['schema:write']);
  const denied = await req('GET', '/v1/content/public-one', undefined, { token: schemaOnly });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'forbidden');
});

test('agent context and environment bundles carry model kind, delivery and metadata', async () => {
  await ok('POST', '/v1/models', {
    id: 'vault',
    kind: 'singleton',
    delivery: 'private',
    title: 'Vault',
    description: 'Private singleton',
    ui: { icon: 'lock' },
    schema: titled,
  });
  await ok('POST', '/v1/entries', { model: 'vault', data: { title: 'Locked' } });

  const context = await ok('GET', '/v1/agent/context');
  const described = context.models.find((m: any) => m.id === 'vault');
  assert.equal(described.kind, 'singleton');
  assert.equal(described.delivery, 'private');
  assert.equal(described.title, 'Vault');
  assert.equal(described.description, 'Private singleton');

  const bundle = await ok('POST', '/v1/environment/export', { entries: ['vault'] });
  assert.equal(bundle.models.length, 1);
  assert.equal(bundle.models[0].kind, 'singleton');
  assert.equal(bundle.models[0].delivery, 'private');
  assert.equal(bundle.models[0].title, 'Vault');
  assert.equal(bundle.models[0].description, 'Private singleton');
  assert.deepEqual(bundle.models[0].ui, { icon: 'lock' });

  bundle.models[0].id = 'vault-copy';
  bundle.entries[0].id = 'vault-copy';
  bundle.entries[0].model = 'vault-copy';
  await ok('POST', '/v1/environment/import', {
    id: 'import-vault-copy',
    bundle,
    expected_revisions: {},
  });
  const copy = await model('vault-copy');
  assert.equal(copy.kind, 'singleton');
  assert.equal(copy.delivery, 'private');
  assert.equal(copy.title, 'Vault');
  assert.equal(copy.description, 'Private singleton');
  assert.deepEqual(copy.ui, { icon: 'lock' });

  const minimal = {
    format: 'supacms-content-v1',
    models: [{ id: 'legacy-bundle', schema: titled }],
    entries: [{ id: 'legacy-entry', model: 'legacy-bundle', data: { title: 'Old' } }],
  };
  await ok('POST', '/v1/environment/import', {
    id: 'import-legacy',
    bundle: minimal,
    expected_revisions: {},
  });
  const legacy = await model('legacy-bundle');
  assert.equal(legacy.kind, 'collection');
  assert.equal(legacy.delivery, 'public');

  const flipped = structuredClone(bundle);
  flipped.models[0].kind = 'collection';
  const conflict = await req('POST', '/v1/environment/import', {
    id: 'import-vault-flip',
    bundle: flipped,
    expected_revisions: { 'vault-copy': 1 },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'schema_conflict');

  const invalid = structuredClone(minimal);
  invalid.models[0] = { ...invalid.models[0], id: 'bad-import', delivery: 'everyone' } as any;
  invalid.entries[0] = { ...invalid.entries[0], id: 'bad-import-entry', model: 'bad-import' };
  assert.equal(
    await status('POST', '/v1/environment/import', {
      id: 'import-bad',
      bundle: invalid,
      expected_revisions: {},
    }),
    422,
  );
});

test('batch lifecycle preserves links, rejects stale revisions and enforces every model grant', async () => {
  await publishedEntry('batch-ref', 'secret', { title: 'Source' });
  await publishedEntry('batch-page', 'linked', { title: 'Page', related: 'batch-ref' });
  const entries = ['batch-ref', 'batch-page'].map(entry => ({
    entry,
    expected_published_revision: 1,
  }));
  const path = '/v1/bulk/unpublish';
  const limited = await issueToken(db, 'batch-limited', ['content:publish'], ['linked']);
  assert.equal(await status('POST', path, { entries }, { token: limited }), 403);
  assert.equal(await status('POST', path, { entries: [entries[0]] }), 409);
  assert.equal(
    await status('POST', path, {
      entries: [entries[0], { ...entries[1], expected_published_revision: 2 }],
    }),
    409,
  );
  assert.equal(await status('POST', path, { entries: [entries[0], entries[0]] }), 422);
  assert.equal(await status('POST', path, { entries: Array(51).fill(entries[0]) }), 422);
  assert.equal(await status('POST', path, { entries }, { token: writer }), 403);
  for (const { entry } of entries)
    assert.equal((await ok('GET', '/v1/entries/' + entry)).published_revision, 1);
  await ok('POST', path, { entries });
  const drafts = { entries: entries.map(({ entry }) => ({ entry, expected_revision: 1 })) };
  await ok('POST', '/v1/bulk/archive', drafts);
  assert.equal(await status('POST', '/v1/bulk/unarchive', { entries: [drafts.entries[1]] }), 422);
  await ok('POST', '/v1/bulk/unarchive', drafts);
  for (const { entry } of entries)
    assert.equal((await ok('GET', '/v1/entries/' + entry)).status, 'draft');
});

test('entry discussions keep replies, assignments and versioned resolution outside published content', async () => {
  await publishedEntry('discussion-a', 'article', { title: 'For review' });
  await publishedEntry('discussion-b', 'article', { title: 'Elsewhere' });
  const path = '/v1/entries/discussion-a/discussions';
  const start = { revision: 1, message: ' Check this headline. ', assignee: 'reviewer' };
  assert.equal(await status('POST', path, start, { token: reader }), 403);
  assert.equal(await status('POST', path, { ...start, revision: 99 }), 404);
  assert.equal(await status('POST', path, { ...start, assignee: 'reader' }), 422);
  assert.equal(await status('POST', path, { ...start, message: '   ' }), 422);
  const options = { token: writer, headers: { 'Idempotency-Key': 'test-start-discussion' } };
  const thread = await ok('POST', path, start, options);
  assert.deepEqual(await ok('POST', path, start, options), thread);
  assert.equal(thread.messages[0].message, 'Check this headline.');
  assert.equal(thread.messages[0].actor, 'writer');
  const patch = path + '/' + thread.id;
  const inbox = async () =>
    (await ok('GET', '/v1/discussions', undefined, { token: reviewer })).items.map(
      (r: any) => r.id,
    );
  assert.deepEqual(await inbox(), [thread.id]);
  const reply = { expected_version: 1, message: 'Looks good.' };
  assert.equal(await status('PATCH', patch.replace('discussion-a', 'discussion-b'), reply), 404);
  const updated = await ok('PATCH', patch, reply, { token: reviewer });
  assert.equal(updated.messages.length, 2);
  assert.equal(updated.messages[1].actor, 'reviewer');
  assert.equal(await status('PATCH', patch, reply), 409);
  assert.equal(
    (await ok('PATCH', patch, { expected_version: 2, resolved: true }, { token: writer }))
      .resolved_by,
    'writer',
  );
  assert.deepEqual(await inbox(), []);
  assert.equal(await status('PATCH', patch, { expected_version: 3, message: 'Blocked' }), 409);
  await ok('PATCH', patch, { expected_version: 3, resolved: false, assignee: null });
  assert.deepEqual(await inbox(), []);
  const next = await ok('POST', path, { revision: 1, message: 'Second thread' });
  const firstPage = await ok('GET', path + '?limit=1', undefined, { token: reader });
  assert.equal(firstPage.items[0].id, next.id);
  const lastPage = await ok('GET', path + '?limit=1&after=' + firstPage.next_cursor);
  assert.equal(lastPage.items[0].id, thread.id);
  assert.equal(lastPage.items[0].resolved_by, null);
  assert.equal(lastPage.items[0].assignee, null);
  assert.equal(lastPage.items[0].version, 4);
  const entry = await ok('GET', '/v1/entries/discussion-a');
  assert.equal(entry.revision, 1);
  assert.equal(entry.published_revision, 1);
  assert.equal(
    JSON.stringify(
      await ok('GET', '/v1/content/discussion-a', undefined, { token: null }),
    ).includes('Check this headline.'),
    false,
  );
});

test('discussion grants constrain all routes, reassignment and idempotency replays', async () => {
  await ok('POST', '/v1/entries', {
    model: 'secret',
    id: 'restricted-topic',
    data: { title: 'Topic' },
  });
  const path = '/v1/entries/restricted-topic/discussions';
  const limited = await issueToken(
    db,
    'discussion-model',
    ['content:read', 'content:write'],
    ['article'],
  );
  const token = await issueToken(db, 'discussion-owner', ['content:read', 'content:write']);
  const options = { token, headers: { 'Idempotency-Key': 'assignment-test' } };
  const body = { message: 'Restricted comment', revision: 1, assignee: 'discussion-owner' };
  const thread = await ok('POST', path, body, options);
  for (const policy of [{ own_only: true }, { read_fields: ['title'] }]) {
    await ok('PUT', '/v1/credentials/discussion-owner/policy', { policy });
    for (const opts of [options, { token: limited }]) {
      assert.equal(await status('GET', path, undefined, opts), 403);
      assert.equal(await status('POST', path, body, opts), 403);
      assert.equal(
        await status(
          'PATCH',
          path + '/' + thread.id,
          { expected_version: 1, resolved: true },
          opts,
        ),
        403,
      );
    }
    assert.equal(await status('POST', path, body), 422);
    const inbox = await req('GET', '/v1/discussions', undefined, options);
    if (policy.own_only) assert.deepEqual(inbox.body.items, []);
    else assert.equal(inbox.status, 403);
  }
});

test('presence is short-lived, session scoped and restricted to full readers', async () => {
  await publishedEntry('presence-case', 'article', { title: 'Test' });
  const path = '/v1/entries/presence-case/presence';
  const pulse = (session: string, token: string, body = {}) =>
    ok('PUT', path, { session, ...body }, { token });
  assert.equal(await status('PUT', path, { session: 'first', field: 'missing' }), 422);
  assert.equal(await status('PUT', path, { session: 'first' }, { token: null }), 401);
  const restricted = await issueToken(db, 'presence-limited', ['content:read']);
  await ok('PUT', '/v1/credentials/presence-limited/policy', {
    policy: { read_fields: ['title'] },
  });
  assert.equal(await status('PUT', path, { session: 'first' }, { token: restricted }), 403);
  const modelLimited = await issueToken(db, 'presence-model', ['content:read'], ['secret']);
  assert.equal(await status('PUT', path, { session: 'first' }, { token: modelLimited }), 403);
  assert.deepEqual((await pulse('first', writer, { field: 'title' })).viewers, []);
  assert.deepEqual((await pulse('first', reader)).viewers, [{ actor: 'writer', field: 'title' }]);
  await pulse('first', reader, { leave: true });
  assert.deepEqual((await pulse('second', writer)).viewers, [{ actor: 'writer', field: 'title' }]);
  await db.query(
    "UPDATE cms.entry_presence SET expires_at=now()-interval '1 second' WHERE entry_id='presence-case'",
  );
  assert.deepEqual((await pulse('third', writer)).viewers, []);
  assert.equal((await ok('GET', '/v1/entries/presence-case')).revision, 1);
});

test('field discussions validate the saved schema and update open counts', async () => {
  await publishedEntry('field-notes-case', 'article', { title: 'Test' });
  const path = '/v1/entries/field-notes-case/discussions';
  const body = { revision: 1, message: 'Fix tone', field: 'title' };
  const pulse = () => ok('PUT', '/v1/entries/field-notes-case/presence', { session: 'tab' });
  assert.equal(await status('POST', path, { ...body, field: 'missing' }), 422);
  const t = await ok('POST', path, body);
  assert.equal(t.field, 'title');
  await ok('POST', path, { ...body, field: 'body' });
  assert.deepEqual(
    (await ok('GET', path + '?field=title')).items.map((r: any) => r.id),
    [t.id],
  );
  const before = await pulse();
  assert.deepEqual(before.threads, [
    { field: 'body', open: 1 },
    { field: 'title', open: 1 },
  ]);
  await ok('PATCH', path + '/' + t.id, { resolved: true, expected_version: 1 });
  const after = await pulse();
  assert.notEqual(before.version, after.version);
  assert.deepEqual(after.threads, [{ field: 'body', open: 1 }]);
});

test('container discovery respects field access and keyed paths work for a harness', async () => {
  const { blockContainer } = await import('../src/sdk.js');
  const properties = {
    'cards/list': blockContainer({
      allow: [],
      children: { minItems: 1, maxItems: 2, allow: ['quote'] },
    }),
    privateNotes: blockContainer({ allow: ['text'] }),
  };
  await ok('POST', '/v1/models', { id: 'container-test', schema: { type: 'object', properties } });
  const limited = await ok('POST', '/v1/credentials', {
    id: 'container-reader',
    scopes: ['content:read'],
  });
  await ok('PUT', '/v1/credentials/container-reader/policy', {
    policy: { read_fields: ['cards/list'] },
  });
  const context = await ok('GET', '/v1/agent/context', undefined, { token: limited.token });
  const found = context.models.find((m: any) => m.id === 'container-test');
  assert.deepEqual(
    found.containers.map((c: any) => c.path),
    ['/cards~1list', '/cards~1list/@{key}/children'],
  );
  assert.equal(found.containers[1].minItems, 1);
  const quote = { _key: 'first', kind: 'quote', text: 'One' };
  await ok('POST', '/v1/entries', {
    id: 'nested-cards',
    model: 'container-test',
    data: { 'cards/list': [{ _key: 'group1', kind: 'group', text: 'Notes', children: [quote] }] },
  });
  const path = '/cards~1list/@group1/children';
  const patch = (op: object) =>
    req('PATCH', '/v1/entries/nested-cards', { expected_revision: 1, operations: [op] });
  assert.equal((await patch({ op: 'set', path, value: [] })).status, 422);
  assert.equal(
    (await patch({ op: 'insert', path, value: { _key: 'second', kind: 'text', text: 'Bad' } }))
      .status,
    422,
  );
  const saved = await patch({
    op: 'insert',
    path,
    before: 'first',
    value: { ...quote, _key: 'second' },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(
    saved.body.data['cards/list'][0].children.map((b: any) => b._key),
    ['second', 'first'],
  );
});

test('entry structure resolves actual variants, grants and revision-checked proposals', async () => {
  const { createBlockRegistry, defineBlock, blockContainer } = await import('../src/sdk.js');
  const narrow = blockContainer({ allow: ['quote'], maxItems: 1 });
  const wide = blockContainer({ allow: ['text', 'heading'] });
  const registry = createBlockRegistry([
    defineBlock({
      id: 'sidebar',
      name: 'Sidebar',
      fields: { column: narrow, heading: { type: 'string' } },
      required: ['heading'],
    }),
    defineBlock({ id: 'body', name: 'Body', fields: { column: wide }, required: ['column'] }),
    defineBlock({ id: 'rule', name: 'Separator', fields: {} }),
  ]);
  const layout = registry.container({ region: 'story' });
  const schema = { type: 'object', properties: { layout, hidden: wide } };
  await ok('POST', '/v1/models', { id: 'structured-story', schema });
  await ok('POST', '/v1/entries', {
    id: 'draft-tree',
    model: 'structured-story',
    data: {
      layout: [
        { _key: 'a', kind: 'sidebar', heading: 'Intro' },
        { _key: 'b', kind: 'body', column: [{ _key: 'x', kind: 'text', text: 'Original' }] },
        { _key: 'c', kind: 'rule' },
      ],
      hidden: [{ _key: 'private-row', kind: 'text', text: 'Hidden' }],
    },
  });
  await ok('POST', '/v1/models/structured-story/versions', {
    expected_version: 1,
    schema: { ...schema, properties: { ...schema.properties, footer: narrow } },
  });
  const limited = await ok('POST', '/v1/credentials', {
    id: 'tree-author',
    scopes: ['content:read', 'content:write'],
    models: ['structured-story'],
  });
  const opts = { token: limited.token };
  await ok('PUT', '/v1/credentials/tree-author/policy', {
    policy: { read_fields: ['layout', 'footer'], write_fields: ['layout'] },
  });
  const path = '/v1/entries/draft-tree/structure';
  assert.equal(await status('GET', path, undefined, { token: null }), 401);
  const tree = await ok('GET', path, undefined, opts);
  assert.doesNotMatch(JSON.stringify(tree), /hidden|private-row/);
  assert.equal(tree.model_version, 1);
  assert.equal(tree.current_model_version, 2);
  assert.equal(tree.revision, 1);
  const lookup = (p: string) => tree.containers.find((c: any) => c.path === p);
  assert.equal(tree.containers.length, 4);
  assert.equal(lookup('/footer').writable, false);
  assert.equal(lookup('/footer').add_op, null);
  assert.deepEqual(
    lookup('/layout').blocks.map((b: any) => b.key),
    ['a', 'b', 'c'],
  );
  const sidebar = lookup('/layout/@a/column');
  assert.equal(sidebar.present, false);
  assert.equal(sidebar.add_op, 'set');
  assert.deepEqual(sidebar.block_types, ['quote']);
  assert.deepEqual(tree.templates[sidebar.template].parent_kinds, ['sidebar']);
  const body = lookup('/layout/@b/column');
  assert.deepEqual(body.block_types, ['text', 'heading']);
  assert.equal(body.add_op, 'insert');
  assert.equal(body.blocks[0].path, '/layout/@b/column/@x');
  const definitions = tree.templates[lookup('/layout').template].definitions;
  assert.deepEqual(definitions[0].required, ['heading']);
  assert.equal(definitions[0].fields.heading.type, 'string');
  assert.equal(definitions[0].fields.column.maxItems, 1);
  const context = await ok('GET', '/v1/agent/context', undefined, opts);
  assert.deepEqual(context.models[0].containers, tree.templates);
  const operations = [
    {
      op: sidebar.add_op,
      path: sidebar.path,
      value: [{ _key: 'q', kind: 'quote', text: 'An aside' }],
    },
    {
      op: body.add_op,
      path: body.path,
      before: body.blocks[0].key,
      value: { _key: 't', kind: 'heading', text: 'Title' },
    },
    { op: 'set', path: body.blocks[0].path + '/text', value: 'Revised' },
  ];
  const proposal = await ok(
    'POST',
    '/v1/changesets',
    { operations: [{ ...tree.proposal, operations }] },
    opts,
  );
  const review = await ok('GET', '/v1/changesets/' + proposal.id + '/review', undefined, opts);
  assert.equal(review.valid, true);
  assert.equal((await ok('GET', path, undefined, opts)).revision, 1);
  await ok('POST', '/v1/changesets/' + proposal.id + '/commit', {}, opts);
  const updated = await ok('GET', path, undefined, opts);
  assert.equal(updated.revision, 2);
  assert.equal(updated.containers.find((c: any) => c.path === sidebar.path).add_op, null);
  assert.equal(
    await status(
      'PATCH',
      '/v1/entries/draft-tree',
      { expected_revision: tree.revision, operations },
      opts,
    ),
    409,
  );
  const asReader = await ok('GET', path, undefined, { token: reader });
  assert.ok(asReader.containers.every((c: any) => !c.writable && c.add_op === null));
  await ok('PUT', '/v1/credentials/tree-author/policy', { policy: { own_only: true } });
  assert.equal(await status('GET', path, undefined, opts), 403);
});

test('selective approval is complete, revision checked, atomic and replayable', async () => {
  const id = 'visual-article';
  await publishedEntry(id, 'article', { title: 'Old', body: 'Keep' });
  const proposeReview = async () => {
    const proposal = await ok('POST', '/v1/changesets', {
      operations: [
        { action: 'entry.replace', entry: id, expected_revision: 1, data: { title: 'New' } },
        {
          action: 'entry.create',
          entry: 'visual-extra',
          model: 'article',
          data: { title: 'New sibling' },
        },
      ],
    });
    return '/v1/changesets/' + proposal.id;
  };
  const path = await proposeReview(),
    stale = await proposeReview();
  const review = await ok('GET', path + '/review');
  assert.deepEqual(
    review.edits.map((e: any) => [e.kind, e.path]),
    [
      ['remove', '/body'],
      ['replace', '/title'],
      ['create', ''],
    ],
  );
  for (const accepted_edits of [
    null,
    [true],
    [true, 'false', true],
    [false, false, false],
    [true, true, true, true],
  ]) {
    assert.equal(await status('POST', path + '/commit', { accepted_edits }), 422);
  }
  const choices = { accepted_edits: [false, true, false] };
  assert.equal(await status('POST', path + '/commit', choices, { token: reader }), 403);
  const result = await ok('POST', path + '/commit', choices, { token: writer });
  assert.deepEqual(result.accepted_edits, choices.accepted_edits);
  assert.deepEqual(
    result.entries.map((e: any) => e.entry),
    [id],
  );
  assert.deepEqual(await ok('POST', path + '/commit', choices), result);
  assert.equal(await status('POST', path + '/commit', { accepted_edits: [true, true, true] }), 409);
  assert.equal(
    await status('POST', stale + '/commit', { accepted_edits: [false, true, true] }),
    409,
  );
  assert.equal(await status('GET', '/v1/entries/visual-extra'), 404);
  const draft = await ok('GET', '/v1/entries/' + id);
  assert.deepEqual(draft.data, { title: 'New', body: 'Keep' });
  assert.equal(draft.revision, 2);
  assert.equal(draft.published_revision, 1);
  assert.equal((await ok('GET', '/v1/content/' + id)).data.title, 'Old');
  assert.deepEqual((await ok('GET', path + '/review')).receipt, result);
});

test('partial approvals cannot violate container limits', async () => {
  const id = 'review-capacity';
  await ok('POST', '/v1/models', {
    id,
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        cards: {
          type: 'array',
          maxItems: 1,
          items: {
            type: 'object',
            properties: { _key: { type: 'string' } },
            required: ['_key'],
            additionalProperties: false,
          },
        },
      },
    },
  });
  await ok('POST', '/v1/entries', { id, model: id, data: { cards: [{ _key: 'old' }] } });
  const proposal = await ok('POST', '/v1/changesets', {
    operations: [
      {
        action: 'entry.replace',
        entry: id,
        expected_revision: 1,
        data: { cards: [{ _key: 'new' }] },
      },
    ],
  });
  const path = '/v1/changesets/' + proposal.id;
  assert.equal((await ok('GET', path + '/review')).valid, true);
  assert.equal(await status('POST', path + '/commit', { accepted_edits: [false, true] }), 422);
  assert.equal((await ok('GET', path)).state, 'proposed');
  assert.equal((await ok('GET', '/v1/entries/' + id)).revision, 1);
  await ok('POST', path + '/commit', { accepted_edits: [true, true] });
  assert.deepEqual((await ok('GET', '/v1/entries/' + id)).data.cards, [{ _key: 'new' }]);
});
