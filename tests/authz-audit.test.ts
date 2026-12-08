import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connect, migrate, type Database } from '../src/db.js';
import { issueToken, type Principal } from '../src/auth.js';
import { authorizeResource } from '../src/access.js';
import { enforceWritePolicy, permitField, permitPatch } from '../src/policies.js';

let db: Database;
let app: ReturnType<typeof createApp>;
let adminToken: string;
let modelScopedToken: string;
let scopedOwnerAToken: string;
let scopedOwnerBToken: string;
let fieldRestrictedToken: string;
let approverToken: string;
let counter = 0;

async function req(method: string, path: string, body?: unknown, token: string | null = adminToken) {
  const response = await app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined
        ? {}
        : { 'Content-Type': 'application/json', 'Idempotency-Key': `authz-${++counter}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as any };
}

async function ok(method: string, path: string, body?: unknown, token: string | null = adminToken) {
  const result = await req(method, path, body, token);
  assert.equal(result.status, 200, `${method} ${path} failed: ${JSON.stringify(result.body)}`);
  return result.body;
}

const articleSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    secret: { type: 'string' },
    price: { type: 'number' },
    related: { 'x-cms-link': true },
  },
  required: ['title'],
};

const internalSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    classified: { type: 'string' },
  },
  required: ['title'],
};

before(async () => {
  db = await connect();
  await migrate(db);

  adminToken = await issueToken(db, 'admin', ['admin']);
  modelScopedToken = await issueToken(
    db,
    'model-only',
    ['content:read', 'content:write', 'content:publish', 'preview:create'],
    ['article'],
  );
  scopedOwnerAToken = await issueToken(
    db,
    'owner-a',
    ['content:read', 'content:write', 'content:publish', 'preview:create'],
    ['article'],
  );
  scopedOwnerBToken = await issueToken(
    db,
    'owner-b',
    ['content:read', 'content:write', 'content:publish', 'preview:create'],
    ['article'],
  );
  fieldRestrictedToken = await issueToken(
    db,
    'field-editor',
    ['content:read', 'content:write', 'preview:create'],
    ['article'],
  );
  approverToken = await issueToken(db, 'approver', ['content:read', 'content:approve'], ['article']);

  app = createApp(db, { rateLimit: 0 });

  await ok('PUT', '/v1/credentials/owner-a/policy', { policy: { own_only: true } });
  await ok('PUT', '/v1/credentials/owner-b/policy', { policy: { own_only: true } });
  await ok('PUT', '/v1/credentials/field-editor/policy', {
    policy: { own_only: true, read_fields: ['title'], write_fields: ['title'] },
  });

  await ok('POST', '/v1/models', { id: 'article', schema: articleSchema });
  await ok('POST', '/v1/models', { id: 'internal', schema: internalSchema });
  await ok('POST', '/v1/preview-targets', { id: 'web', url: 'http://localhost:4311/preview' });
  await ok('PUT', '/v1/locales/en', { fallback: null });
  await ok('PUT', '/v1/locales/fr', { fallback: 'en' });

  await ok(
    'POST',
    '/v1/entries',
    { id: 'art-a', model: 'article', data: { title: 'A1', secret: 'top-secret-a', price: 10 } },
    scopedOwnerAToken,
  );
  await ok(
    'POST',
    '/v1/entries',
    { id: 'art-b', model: 'article', data: { title: 'B1', secret: 'top-secret-b', price: 20 } },
    scopedOwnerBToken,
  );
  await ok(
    'POST',
    '/v1/entries',
    { id: 'int-1', model: 'internal', data: { title: 'Internal 1', classified: 'eyes-only' } },
    adminToken,
  );
  await ok(
    'POST',
    '/v1/entries',
    { id: 'art-field', model: 'article', data: { title: 'Field 1', secret: 'hidden-val', price: 99 } },
    adminToken,
  );
  await db.query("UPDATE cms.entries SET owner_actor='field-editor' WHERE id='art-field'");
  await ok(
    'POST',
    '/v1/entries',
    { id: 'art-cs', model: 'article', data: { title: 'CS 1', secret: 'cs-hidden', price: 50 } },
    adminToken,
  );
  await db.query("UPDATE cms.entries SET owner_actor='field-editor' WHERE id='art-cs'");
});

after(async () => {
  await db.close();
});

test('model allowlists and read_fields are enforced on /v1/models/types and /v1/models/:id/contract', async () => {
  const typesForScoped = await ok('GET', '/v1/models/types', undefined, modelScopedToken);
  assert.match(typesForScoped.source, /article:/);
  assert.doesNotMatch(typesForScoped.source, /internal:/);

  const forbiddenContract = await req('GET', '/v1/models/internal/contract', undefined, modelScopedToken);
  assert.equal(forbiddenContract.status, 403);
  assert.equal(forbiddenContract.body.error.code, 'model_forbidden');

  // Field-restricted credentials must not see restricted fields in contract or generated types.
  const restrictedContract = await ok('GET', '/v1/models/article/contract', undefined, fieldRestrictedToken);
  assert.deepEqual(Object.keys(restrictedContract.input_schema.properties.data.properties), ['title']);
  assert.deepEqual(restrictedContract.input_schema.properties.data.required, ['title']);

  const restrictedTypes = await ok('GET', '/v1/models/types', undefined, fieldRestrictedToken);
  assert.match(restrictedTypes.source, /title: string/);
  assert.doesNotMatch(restrictedTypes.source, /secret/);
  assert.doesNotMatch(restrictedTypes.source, /price/);
  assert.doesNotMatch(restrictedTypes.source, /internal:/);

  // Admin still gets full model contract and types.
  const fullContract = await ok('GET', '/v1/models/article/contract', undefined, adminToken);
  assert.ok(fullContract.input_schema.properties.data.properties.secret);
  assert.ok(fullContract.input_schema.properties.data.properties.price);
});

test('entry lifecycle routes enforce model allowlists, own_only, and read_fields redaction', async () => {
  // Update art-field so it has multiple revisions in history.
  await ok(
    'PATCH',
    '/v1/entries/art-field',
    { expected_revision: 1, operations: [{ op: 'set', path: '/title', value: 'Field 2' }] },
    fieldRestrictedToken,
  );

  // History redacts restricted fields for field-editor and blocks foreign/other-model entries.
  const history = await ok('GET', '/v1/entries/art-field/history', undefined, fieldRestrictedToken);
  assert.equal(history.items.length, 2);
  for (const rev of history.items) {
    assert.ok(rev.data.title);
    assert.equal(rev.data.secret, undefined);
    assert.equal(rev.data.price, undefined);
  }
  assert.equal((await req('GET', '/v1/entries/art-b/history', undefined, scopedOwnerAToken)).body.error.code, 'record_forbidden');
  assert.equal((await req('GET', '/v1/entries/int-1/history', undefined, modelScopedToken)).body.error.code, 'model_forbidden');

  // References enforce model allowlist and own_only.
  assert.equal((await req('GET', '/v1/entries/art-b/references', undefined, scopedOwnerAToken)).body.error.code, 'record_forbidden');
  assert.equal((await req('GET', '/v1/entries/int-1/references', undefined, modelScopedToken)).body.error.code, 'model_forbidden');

  // Locale assignment enforces model allowlist and own_only.
  assert.equal(
    (await req('PUT', '/v1/entries/art-b/locale', { locale: 'en', translation_key: 'tk-b', expected_revision: 1 }, scopedOwnerAToken))
      .body.error.code,
    'record_forbidden',
  );
  assert.equal(
    (await req('PUT', '/v1/entries/int-1/locale', { locale: 'en', translation_key: 'tk-int', expected_revision: 1 }, modelScopedToken))
      .body.error.code,
    'model_forbidden',
  );
  await ok('PUT', '/v1/entries/art-a/locale', { locale: 'en', translation_key: 'tk-a', expected_revision: 1 }, scopedOwnerAToken);

  // Archive / unarchive enforce model allowlist and own_only.
  assert.equal(
    (await req('POST', '/v1/entries/art-b/archive', { expected_revision: 1 }, scopedOwnerAToken)).body.error.code,
    'record_forbidden',
  );
  assert.equal(
    (await req('POST', '/v1/entries/int-1/archive', { expected_revision: 1 }, modelScopedToken)).body.error.code,
    'model_forbidden',
  );
  await ok('POST', '/v1/entries/art-a/archive', { expected_revision: 1 }, scopedOwnerAToken);
  assert.equal(
    (await req('POST', '/v1/entries/art-a/unarchive', { expected_revision: 1 }, scopedOwnerBToken)).body.error.code,
    'record_forbidden',
  );
  const archivesForB = await ok('GET', '/v1/archives', undefined, scopedOwnerBToken);
  assert.deepEqual(archivesForB.items, []);
  const archivesForA = await ok('GET', '/v1/archives', undefined, scopedOwnerAToken);
  assert.deepEqual(archivesForA.items.map((r: any) => r.id), ['art-a']);
  await ok('POST', '/v1/entries/art-a/unarchive', { expected_revision: 1 }, scopedOwnerAToken);

  // Patch enforces own_only, model allowlist, write_fields, read_fields on test, and redacts response.
  assert.equal(
    (await req('PATCH', '/v1/entries/art-b', { expected_revision: 1, operations: [{ op: 'set', path: '/title', value: 'Hack' }] }, scopedOwnerAToken))
      .body.error.code,
    'record_forbidden',
  );
  assert.equal(
    (await req('PATCH', '/v1/entries/int-1', { expected_revision: 1, operations: [{ op: 'set', path: '/title', value: 'Hack' }] }, modelScopedToken))
      .body.error.code,
    'model_forbidden',
  );
  assert.equal(
    (await req('PATCH', '/v1/entries/art-field', { expected_revision: 2, operations: [{ op: 'set', path: '/secret', value: 'no' }] }, fieldRestrictedToken))
      .body.error.code,
    'field_forbidden',
  );
  assert.equal(
    (await req('PATCH', '/v1/entries/art-field', { expected_revision: 2, operations: [{ op: 'test', path: '/secret', value: 'hidden-val' }] }, fieldRestrictedToken))
      .body.error.code,
    'field_forbidden',
  );
  const patched = await ok(
    'PATCH',
    '/v1/entries/art-field',
    { expected_revision: 2, operations: [{ op: 'set', path: '/title', value: 'Field 3' }] },
    fieldRestrictedToken,
  );
  assert.equal(patched.data.title, 'Field 3');
  assert.equal(patched.data.secret, undefined);
});

test('changeset review, diff, validate, and commit preserve allowed diffs and redact restricted fields and errors', async () => {
  // Propose a valid patch changeset as field-editor.
  const cs = await ok(
    'POST',
    '/v1/changesets',
    {
      id: 'cs-field-ok',
      operations: [
        {
          action: 'entry.patch',
          entry: 'art-cs',
          expected_revision: 1,
          operations: [{ op: 'set', path: '/title', value: 'CS 2' }],
        },
      ],
    },
    fieldRestrictedToken,
  );
  assert.equal(cs.operations[0].data.secret, undefined);
  assert.equal(cs.operations[0].before.secret, undefined);

  // Regression: GET /v1/changesets/:id/review must keep changes[] with allowed diffs (not wipe to []).
  const review = await ok('GET', '/v1/changesets/cs-field-ok/review', undefined, fieldRestrictedToken);
  assert.equal(review.valid, true);
  assert.equal(review.changes.length, 1);
  assert.equal(review.changes[0].entry, 'art-cs');
  assert.deepEqual(review.changes[0].diff, [
    { op: 'replace', path: '/title', before: 'CS 1', after: 'CS 2' },
  ]);

  // GET /v1/entries/:id/diff also shows allowed field diffs and omits hidden fields.
  const diffRes = await ok('GET', '/v1/entries/art-cs/diff', undefined, fieldRestrictedToken);
  assert.ok(diffRes.changes.length >= 1);
  assert.ok(diffRes.changes.every((d: any) => d.path === '/title'), JSON.stringify(diffRes.changes));
  const adminDiff = await ok('GET', '/v1/entries/art-cs/diff');
  assert.ok(adminDiff.changes.some((d: any) => d.path !== '/title'), 'admin diff should include hidden fields');

  // Invalid changeset (invalid type on restricted field via entry.replace) must not leak validation details.
  await ok(
    'POST',
    '/v1/changesets',
    {
      id: 'cs-field-bad',
      operations: [
        {
          action: 'entry.replace',
          entry: 'art-cs',
          expected_revision: 1,
          data: { title: 'Valid', price: 'not-a-number' },
        },
      ],
    },
    fieldRestrictedToken,
  );
  const badReview = await ok('GET', '/v1/changesets/cs-field-bad/review', undefined, fieldRestrictedToken);
  assert.equal(badReview.valid, false);
  assert.equal(badReview.errors[0].code, 'validation_failed');
  assert.equal(badReview.errors[0].details, undefined);
  assert.equal(badReview.changes.length, 1);
  assert.ok(badReview.changes[0].diff.every((d: any) => d.path === '/title'));

  const badCommit = await req('POST', '/v1/changesets/cs-field-bad/commit', {}, fieldRestrictedToken);
  assert.equal(badCommit.status, 422);
  assert.equal(badCommit.body.error.code, 'changeset_invalid');
  assert.equal(badCommit.body.error.details[0].details, undefined);

  // Another own_only actor cannot access cs-field-ok.
  assert.equal((await req('GET', '/v1/changesets/cs-field-ok/review', undefined, scopedOwnerAToken)).body.error.code, 'record_forbidden');
  assert.equal((await req('GET', '/v1/entries/art-cs/diff', undefined, scopedOwnerAToken)).body.error.code, 'record_forbidden');
  assert.equal((await req('POST', '/v1/changesets/cs-field-ok/reject', {}, scopedOwnerAToken)).body.error.code, 'record_forbidden');
});

test('release review, approvals, expirations, schedules, and preview sessions enforce models and own_only', async () => {
  await ok(
    'POST',
    '/v1/releases',
    {
      id: 'rel-b',
      entries: [{ entry: 'art-b', revision: 1, expected_published_revision: null }],
    },
    scopedOwnerBToken,
  );
  await ok(
    'POST',
    '/v1/releases',
    {
      id: 'rel-internal',
      entries: [{ entry: 'int-1', revision: 1, expected_published_revision: null }],
    },
    adminToken,
  );
  await ok(
    'POST',
    '/v1/releases',
    {
      id: 'rel-mixed',
      entries: [
        { entry: 'art-a', revision: 1, expected_published_revision: null },
        { entry: 'art-b', revision: 1, expected_published_revision: null },
      ],
    },
    adminToken,
  );

  const future = new Date(Date.now() + 3_600_000).toISOString();
  await ok('POST', '/v1/releases/rel-b/expiration', { scheduled_for: future, expected_version: 0 }, scopedOwnerBToken);

  // own_only blocks owner-a from rel-b and rel-mixed across all release routes.
  for (const [method, path, body] of [
    ['GET', '/v1/releases/rel-b', undefined],
    ['GET', '/v1/releases/rel-b/review', undefined],
    ['GET', '/v1/releases/rel-b/approval', undefined],
    ['GET', '/v1/releases/rel-b/expiration', undefined],
    ['POST', '/v1/releases/rel-b/expiration', { scheduled_for: future, expected_version: 1 }],
    ['POST', '/v1/releases/rel-b/publish', {}],
    ['GET', '/v1/releases/rel-mixed/review', undefined],
  ] as const) {
    const res = await req(method, path, body, scopedOwnerAToken);
    assert.equal(res.status, 403, `${method} ${path} should fail for own_only`);
    assert.equal(res.body.error.code, 'record_forbidden', `${method} ${path}`);
  }

  // model allowlist blocks model-only and approver from rel-internal.
  assert.equal((await req('GET', '/v1/releases/rel-internal/review', undefined, modelScopedToken)).body.error.code, 'model_forbidden');
  assert.equal((await req('POST', '/v1/releases/rel-internal/approve', {}, approverToken)).body.error.code, 'model_forbidden');
  assert.equal((await req('GET', '/v1/releases/rel-internal/approval', undefined, approverToken)).body.error.code, 'model_forbidden');
  assert.equal((await req('GET', '/v1/releases/rel-internal/expiration', undefined, modelScopedToken)).body.error.code, 'model_forbidden');

  // List endpoints filter by own_only and models.
  const expirationsForA = await ok('GET', '/v1/release-expirations', undefined, scopedOwnerAToken);
  assert.deepEqual(expirationsForA.items, []);
  const expirationsForB = await ok('GET', '/v1/release-expirations', undefined, scopedOwnerBToken);
  assert.deepEqual(expirationsForB.items.map((r: any) => r.release_id), ['rel-b']);

  // Regression: POST /v1/preview-sessions with a release containing another owner's entry must fail own_only.
  const previewMixed = await req(
    'POST',
    '/v1/preview-sessions',
    { target: 'web', entry: 'art-a', release: 'rel-mixed', mode: 'snapshot' },
    scopedOwnerAToken,
  );
  assert.equal(previewMixed.status, 403);
  assert.equal(previewMixed.body.error.code, 'record_forbidden');
});

test('authorizeResource and permitPatch enforce model, ownership, and field checks on /v1/migrations/propose and malformed paths', async () => {
  // HTTP boundary: /v1/migrations/propose, /v1/audit, /v1/releases require admin.
  assert.equal(
    (
      await req(
        'POST',
        '/v1/migrations/propose',
        {
          id: 'mig-unauth',
          entries: [{ entry: 'art-a', revision: 1 }],
          operations: [{ op: 'set', path: '/title', value: 'X' }],
        },
        scopedOwnerAToken,
      )
    ).status,
    403,
  );
  assert.equal((await req('GET', '/v1/audit', undefined, scopedOwnerAToken)).status, 403);
  // Release listing is a content:read Studio route, filtered to the caller's models and records.
  const ownedReleases = await req('GET', '/v1/releases', undefined, scopedOwnerAToken);
  assert.equal(ownedReleases.status, 200);

  // /v1/locales is readable with content:read.
  const locales = await ok('GET', '/v1/locales', undefined, scopedOwnerAToken);
  assert.ok(locales.items.some((l: any) => l.code === 'en'));

  // Defense-in-depth: authorizeResource enforces model_forbidden and own_only on /v1/migrations/propose.
  const modelOnlyPrincipal: Principal = {
    id: 'model-only',
    scopes: ['content:read', 'content:write'],
    models: ['article'],
  };
  const ownerAPrincipal: Principal = {
    id: 'owner-a',
    scopes: ['content:read', 'content:write'],
    models: ['article'],
    policy: { own_only: true },
  };
  await db.transaction(async tx => {
    await assert.rejects(
      authorizeResource(tx, modelOnlyPrincipal, '/v1/migrations/propose', undefined, {
        id: 'm1',
        entries: [{ entry: 'int-1', revision: 1 }],
        operations: [{ op: 'set', path: '/title', value: 'X' }],
      }),
      (e: any) => e.status === 403 && e.code === 'model_forbidden',
    );
    await assert.rejects(
      authorizeResource(tx, ownerAPrincipal, '/v1/migrations/propose', undefined, {
        id: 'm2',
        entries: [{ entry: 'art-b', revision: 1 }],
        operations: [{ op: 'set', path: '/title', value: 'X' }],
      }),
      (e: any) => e.status === 403 && e.code === 'record_forbidden',
    );
    await authorizeResource(tx, ownerAPrincipal, '/v1/migrations/propose', undefined, {
      id: 'm3',
      entries: [{ entry: 'art-a', revision: 1 }],
      operations: [{ op: 'set', path: '/title', value: 'X' }],
    });
  });

  // permitField / permitPatch fail closed on malformed paths lacking a leading slash.
  const restrictedPrincipal: Principal = {
    id: 'field-editor',
    scopes: ['content:read', 'content:write'],
    models: ['article'],
    policy: { own_only: true, read_fields: ['title'], write_fields: ['title'] },
  };
  assert.throws(() => permitField(restrictedPrincipal, 'Xtitle'), (e: any) => e.code === 'field_forbidden');
  assert.throws(() => permitField(restrictedPrincipal, ''), (e: any) => e.code === 'field_forbidden');
  assert.throws(
    () => permitPatch(restrictedPrincipal, [{ op: 'set', path: 'Xtitle', value: 'Bad' }]),
    (e: any) => e.code === 'field_forbidden',
  );
  assert.throws(
    () => permitPatch(restrictedPrincipal, [{ op: 'test', path: '/secret', value: 'x' }]),
    (e: any) => e.code === 'field_forbidden',
  );

  // enforceWritePolicy blocks own_only actor from editing an unowned existing entry.
  await db.transaction(async tx => {
    await assert.rejects(
      enforceWritePolicy(
        tx,
        'owner-a',
        { id: 'art-unowned', model_id: 'article', draft_revision: 1, owner_actor: null },
        { title: 'Hijack' },
      ),
      (e: any) => e.status === 403 && e.code === 'record_forbidden',
    );
  });
});

test('GET /v1/models and /v1/models/:id/versions/:version redact schemas for read_fields actors', async () => {
  const list = await ok('GET', '/v1/models', undefined, fieldRestrictedToken);
  assert.equal(list.items.length, 1);
  assert.deepEqual(Object.keys(list.items[0].schema.properties), ['title']);
  assert.deepEqual(list.items[0].schema.required, ['title']);

  const version = await ok('GET', '/v1/models/article/versions/1', undefined, fieldRestrictedToken);
  assert.deepEqual(Object.keys(version.schema.properties), ['title']);
  assert.deepEqual(version.schema.required, ['title']);
});
