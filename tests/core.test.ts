import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connect, migrate, type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { processDueRelease, startScheduler } from '../src/scheduling.js';

let db: Database, app: ReturnType<typeof createApp>, admin: string, writer: string;
let counter = 0;
let apiSpec: any;
const responseValidators = new Map<string, any>();
const schema = { type: 'object', additionalProperties: false, required: ['heading'], properties: { heading: { type: 'string', minLength: 1 }, related: { type: 'string' } } };
async function req(method: string, path: string, body?: unknown, token: string | null = admin, key?: string) {
  const response = await app.request(path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json', 'Idempotency-Key': key ?? `test-${++counter}` }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const parsed = await response.json() as any;
  if (apiSpec && path !== '/openapi.json') {
    const route = Object.keys(apiSpec.paths).find(route => new RegExp(`^${route.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(path.split('?')[0]) && apiSpec.paths[route][method.toLowerCase()]);
    assert.ok(route, `Missing contract for ${method} ${path}`);
    const key = `${method} ${route} ${response.ok ? '200' : 'default'}`;
    if (!responseValidators.has(key)) {
      const selected = apiSpec.paths[route][method.toLowerCase()].responses[response.ok ? '200' : 'default'].content['application/json'].schema;
      responseValidators.set(key, new Ajv2020({ strict: false }).compile({ ...selected, components: apiSpec.components }));
    }
    const validate = responseValidators.get(key);
    assert.ok(validate(parsed), `${key} response violates OpenAPI: ${JSON.stringify(validate.errors)}`);
  }
  return { status: response.status, body: parsed, headers: response.headers };
}
async function entry(name: string, heading = 'Original') {
  const result = await req('POST', '/v1/entries', { id: name, model: 'page', data: { heading } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
}
async function publish(name: string, revision = 1, expected: number | null = null) {
  const r = await req('POST', `/v1/entries/${name}/publish`, { revision, expected_published_revision: expected });
  assert.equal(r.status, 200, JSON.stringify(r.body)); return r;
}
async function preview(name: string, mode = 'snapshot') {
  const created = await req('POST', '/v1/preview-sessions', { target: 'site', entry: name, mode });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const code = new URL(created.body.launch_url).searchParams.get('code');
  const exchanged = await req('POST', '/v1/preview-exchanges', { code }, null);
  assert.equal(exchanged.status, 200);
  return { ...created.body, ...exchanged.body, code };
}
before(async () => {
  db = await connect(); await migrate(db);
  admin = await issueToken(db, 'admin', ['admin']);
  writer = await issueToken(db, 'writer', ['content:read', 'content:write']);
  app = createApp(db);
  apiSpec = await (await app.request('/openapi.json')).json();
  assert.equal((await req('POST', '/v1/models', { id: 'page', schema })).status, 200);
  assert.equal((await req('POST', '/v1/preview-targets', { id: 'site', url: 'http://localhost:4311/preview' })).status, 200);
});
after(async () => { await db.close(); });

test('migration is repeatable and all private tables have RLS enabled', async () => {
  await migrate(db);
  const { rows } = await db.query("SELECT relname,relrowsecurity FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace WHERE n.nspname='cms' AND relkind='r'");
  assert.deepEqual(rows.map(r => r.relname).sort(), ['audit', 'changesets', 'credentials', 'discussion_messages', 'discussions', 'entry_presence', 'entries', 'idempotency', 'model_versions', 'models', 'preview_sessions', 'preview_targets', 'publication_history', 'release_entries', 'release_schedules', 'releases', 'revisions', 'assets', 'components', 'deliveries', 'events', 'policy', 'release_approvals', 'release_expirations', 'revision_assets', 'revision_references', 'webhooks','revision_routes','redirects','locales','rate_limits','asset_families','asset_family_members','asset_cleanup','delivery_version'].sort());
  assert.ok(rows.every(r => r.relrowsecurity));
});
test('missing authentication and insufficient scopes are rejected', async () => {
  assert.equal((await req('GET', '/v1/models', undefined, null)).status, 401);
  assert.equal((await req('POST', '/v1/models', { id: 'forbidden', schema }, writer)).status, 403);
  await entry('scoped');
  assert.equal((await req('POST', '/v1/entries/scoped/publish', { revision: 1, expected_published_revision: null }, writer)).status, 403);
});
test('validation errors identify fields and failed creation rolls back', async () => {
  const r = await req('POST', '/v1/entries', { id: 'invalid', model: 'page', data: { heading: 12 } });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.details[0].instancePath, '/heading');
  assert.equal((await req('GET', '/v1/entries/invalid')).status, 404);
});
test('unpublished entries are hidden; edits do not change public delivery', async () => {
  await entry('isolation');
  assert.equal((await req('GET', '/v1/content/isolation', undefined, null)).status, 404);
  await publish('isolation');
  await req('PUT', '/v1/entries/isolation', { expected_revision: 1, data: { heading: 'Private draft' } });
  const r = await req('GET', '/v1/content/isolation', undefined, null);
  assert.equal(r.body.data.heading, 'Original');
  assert.equal(r.body.actor, undefined);
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate');
});
test('stale edits and stale publications are rejected', async () => {
  await entry('race');
  const edits = await Promise.all(['A', 'B'].map(heading => req('PUT', '/v1/entries/race', { expected_revision: 1, data: { heading } })));
  assert.deepEqual(edits.map(r => r.status).sort(), [200, 409]);
  await publish('race', 2);
  assert.equal((await req('POST', '/v1/entries/race/publish', { revision: 1, expected_published_revision: null })).status, 409);
});
test('idempotent retries return the same revision and reject changed requests', async () => {
  await entry('retry');
  const b = { expected_revision: 1, data: { heading: 'Once' } };
  const first = await req('PUT', '/v1/entries/retry', b, admin, 'retry-once');
  const second = await req('PUT', '/v1/entries/retry', b, admin, 'retry-once');
  assert.equal(first.status, 200); assert.deepEqual(first.body, second.body);
  assert.equal((await req('PUT', '/v1/entries/retry', { ...b, data: { heading: 'Different' } }, admin, 'retry-once')).status, 409);
  assert.equal((await req('GET', '/v1/entries/retry')).body.revision, 2);
});
test('schema versions preserve old revisions and govern future writes', async () => {
  await req('POST', '/v1/models', { id: 'evolving', schema });
  await req('POST', '/v1/entries', { id: 'evolution', model: 'evolving', data: { heading: 'Old' } });
  const next = { ...schema, required: ['heading', 'subtitle'], properties: { ...schema.properties, subtitle: { type: 'string' } } };
  assert.equal((await req('POST', '/v1/models/evolving/versions', { expected_version: 1, schema: next })).status, 200);
  assert.equal((await req('PUT', '/v1/entries/evolution', { expected_revision: 1, data: { heading: 'Incomplete' } })).status, 422);
  assert.equal((await req('GET', '/v1/entries/evolution/revisions/1')).body.model_version, 1);
});
test('snapshot freezes root and referenced published baseline; live follows saves', async () => {
  await entry('related', 'Related original'); await publish('related');
  await entry('preview-root', 'Draft original');
  const frozen = await preview('preview-root'); const live = await preview('preview-root', 'live');
  await req('PUT', '/v1/entries/preview-root', { expected_revision: 1, data: { heading: 'Draft changed' } });
  await req('PUT', '/v1/entries/related', { expected_revision: 1, data: { heading: 'Related changed' } });
  await publish('related', 2, 1);
  assert.equal((await req('GET', '/v1/preview/content/preview-root', undefined, frozen.token)).body.data.heading, 'Draft original');
  assert.equal((await req('GET', '/v1/preview/content/preview-root', undefined, live.token)).body.data.heading, 'Draft changed');
  assert.equal((await req('GET', '/v1/preview/content/related', undefined, frozen.token)).body.data.heading, 'Related original');
  assert.equal((await req('GET', '/v1/preview/content/related', undefined, live.token)).body.data.heading, 'Related changed');
  assert.equal((await req('GET', '/v1/preview/content/preview-root', undefined, frozen.token)).body.source.field_base, '/data');
});
test('preview credentials cannot read unrelated drafts or call management API', async () => {
  await entry('secret-draft');
  const session = await preview('preview-root');
  assert.equal((await req('GET', '/v1/preview/content/secret-draft', undefined, session.token)).status, 404);
  assert.equal((await req('GET', '/v1/models', undefined, session.token)).status, 401);
  assert.equal((await req('GET', '/v1/preview/content/preview-root', undefined, admin)).status, 401);
});
test('launch codes are one-use, including simultaneous exchange', async () => {
  const r = await req('POST', '/v1/preview-sessions', { target: 'site', entry: 'preview-root' });
  const code = new URL(r.body.launch_url).searchParams.get('code');
  const results = await Promise.all([req('POST', '/v1/preview-exchanges', { code }, null), req('POST', '/v1/preview-exchanges', { code }, null)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
});
test('revocation and expiration are enforced on every preview read', async () => {
  const revoked = await preview('preview-root');
  assert.equal((await req('DELETE', `/v1/preview-sessions/${revoked.id}`, {})).status, 200);
  assert.equal((await req('GET', '/v1/preview/content/preview-root', undefined, revoked.token)).status, 401);
  const expired = await preview('preview-root');
  await db.query("UPDATE cms.preview_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [expired.id]);
  assert.equal((await req('GET', '/v1/preview/content/preview-root', undefined, expired.token)).status, 401);
});
test('expired launch codes cannot be exchanged', async () => {
  const r = await req('POST', '/v1/preview-sessions', { target: 'site', entry: 'preview-root' });
  await db.query("UPDATE cms.preview_sessions SET code_expires_at=now()-interval '1 second' WHERE id=$1", [r.body.id]);
  const code = new URL(r.body.launch_url).searchParams.get('code');
  assert.equal((await req('POST', '/v1/preview-exchanges', { code }, null)).status, 401);
});
test('restoration creates a new draft and leaves the published pointer alone', async () => {
  await entry('restore', 'First'); await publish('restore');
  await req('PUT', '/v1/entries/restore', { expected_revision: 1, data: { heading: 'Second' } });
  const r = await req('POST', '/v1/entries/restore/restore', { expected_revision: 2, source_revision: 1 });
  assert.equal(r.status, 200); assert.equal(r.body.revision, 3); assert.equal(r.body.data.heading, 'First');
  assert.equal((await req('GET', '/v1/content/restore', undefined, null)).body.revision, 1);
});
test('revision and audit immutability are enforced by PostgreSQL', async () => {
  await assert.rejects(db.query("UPDATE cms.revisions SET data='{}' WHERE entry_id='restore'"), /immutable_record/);
  await assert.rejects(db.query('DELETE FROM cms.audit'), /immutable_record/);
  await assert.rejects(db.query("UPDATE cms.model_versions SET schema='{}' WHERE model_id='page'"), /immutable_record/);
});
test('unsafe preview targets, external schemas, and unknown fields fail clearly', async () => {
  assert.equal((await req('POST', '/v1/preview-targets', { id: 'bad', url: 'javascript:alert(1)' })).status, 422);
  assert.equal((await req('POST', '/v1/models', { id: 'external', schema: { type: 'object', $ref: 'https://example.com/schema' } })).status, 422);
  assert.equal((await req('POST', '/v1/entries', { id: 'typo', model: 'page', data: { heading: 'A' }, publish: true })).body.error.code, 'unknown_fields');
});
test('OpenAPI describes every core operation and credential boundary', async () => {
  const spec = (await req('GET', '/openapi.json', undefined, null)).body;
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/v1/models'].post.requestBody);
  assert.deepEqual(spec.paths['/v1/content/{id}'].get.security, [{}, { managementToken: [] }, { supabaseAuth: [] }]);
  for (const legacy of ['/v1/changesets/{id}/diff', '/v1/changesets/{id}/validate', '/v1/entries/{id}/patch', '/v1/credentials/{id}/revoke', '/v1/assets/{id}/abandon']) assert.equal(spec.paths[legacy], undefined, legacy);
  assert.deepEqual(spec.paths['/v1/preview/content/{id}'].get.security, [{ previewToken: [] }]);
});

test('changesets expose a stable diff, validate without writes, and commit once', async () => {
  await entry('batch-existing', 'Before');
  const operations = [
    { action: 'entry.replace', entry: 'batch-existing', expected_revision: 1, data: { heading: 'After' } },
    { action: 'entry.create', entry: 'batch-new', model: 'page', data: { heading: 'New entry' } },
  ];
  assert.equal((await req('POST', '/v1/changesets', { id: 'batch-success', operations })).status, 200);
  const review = await req('GET', '/v1/changesets/batch-success/review');
  assert.deepEqual(review.body.changes[0].diff, [{ op: 'replace', path: '/heading', before: 'Before', after: 'After' }]);
  assert.equal(review.body.valid, true);
  assert.equal((await req('GET', '/v1/entries/batch-new')).status, 404);
  assert.equal((await req('GET', '/v1/entries/batch-existing')).body.revision, 1);
  const committed = await req('POST', '/v1/changesets/batch-success/commit', {});
  assert.equal(committed.status, 200, JSON.stringify(committed.body));
  assert.deepEqual(committed.body.entries.map((e: any) => e.revision), [2, 1]);
  assert.deepEqual((await req('POST', '/v1/changesets/batch-success/commit', {})).body, committed.body);
  assert.equal((await req('GET', '/v1/content/batch-new', undefined, null)).status, 404);
});
test('invalid changeset data rejects every operation without partial writes', async () => {
  await entry('batch-valid'); await entry('batch-invalid');
  await req('POST', '/v1/changesets', { id: 'invalid-batch', operations: [
    { action: 'entry.replace', entry: 'batch-valid', expected_revision: 1, data: { heading: 'Should roll back' } },
    { action: 'entry.replace', entry: 'batch-invalid', expected_revision: 1, data: { heading: 123 } },
  ] });
  const validated = await req('GET', '/v1/changesets/invalid-batch/review');
  assert.equal(validated.body.valid, false);
  assert.equal(validated.body.errors[0].index, 1);
  assert.equal((await req('POST', '/v1/changesets/invalid-batch/commit', {})).status, 422);
  assert.equal((await req('GET', '/v1/entries/batch-valid')).body.revision, 1);
  assert.equal((await req('GET', '/v1/entries/batch-invalid')).body.revision, 1);
});
test('commit rechecks concurrency even after successful validation', async () => {
  await entry('batch-race');
  await req('POST', '/v1/changesets', { id: 'stale-batch', operations: [
    { action: 'entry.create', entry: 'must-not-create', model: 'page', data: { heading: 'Absent' } },
    { action: 'entry.replace', entry: 'batch-race', expected_revision: 1, data: { heading: 'Stale edit' } },
  ] });
  assert.equal((await req('GET', '/v1/changesets/stale-batch/review')).body.valid, true);
  await req('PUT', '/v1/entries/batch-race', { expected_revision: 1, data: { heading: 'Other writer' } });
  assert.equal((await req('POST', '/v1/changesets/stale-batch/commit', {})).status, 409);
  assert.equal((await req('GET', '/v1/entries/must-not-create')).status, 404);
  assert.equal((await req('GET', '/v1/changesets/stale-batch/review')).body.changes[1].diff[0].before, 'Original');
});
test('schema changes invalidate a proposed batch even if still compatible', async () => {
  await req('POST', '/v1/models', { id: 'batch-schema', schema });
  await req('POST', '/v1/changesets', { id: 'schema-batch', operations: [{ action: 'entry.create', entry: 'schema-batch-entry', model: 'batch-schema', data: { heading: 'One' } }] });
  await req('POST', '/v1/models/batch-schema/versions', { expected_version: 1, schema });
  const r = await req('POST', '/v1/changesets/schema-batch/commit', {});
  assert.equal(r.status, 409); assert.equal(r.body.error.details[0].code, 'schema_conflict');
});
test('release preview pins all selected entries and publishes exact revisions together', async () => {
  await entry('release-a', 'A public'); await publish('release-a');
  await entry('release-b', 'B public'); await publish('release-b');
  await req('PUT', '/v1/entries/release-a', { expected_revision: 1, data: { heading: 'A launch' } });
  await req('PUT', '/v1/entries/release-b', { expected_revision: 1, data: { heading: 'B launch' } });
  const r = await req('POST', '/v1/releases', { id: 'launch', entries: [
    { entry: 'release-a', revision: 2, expected_published_revision: 1 },
    { entry: 'release-b', revision: 2, expected_published_revision: 1 },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const created = await req('POST', '/v1/preview-sessions', { target: 'site', entry: 'release-a', release: 'launch' });
  assert.equal(created.status, 200);
  const code = new URL(created.body.launch_url).searchParams.get('code');
  const exchange = await req('POST', '/v1/preview-exchanges', { code }, null);
  const previewToken = exchange.body.token;
  await req('PUT', '/v1/entries/release-b', { expected_revision: 2, data: { heading: 'B unreviewed' } });
  assert.equal((await req('GET', '/v1/preview/content/release-b', undefined, previewToken)).body.data.heading, 'B launch');
  assert.equal((await req('GET', '/v1/content/release-a', undefined, null)).body.data.heading, 'A public');
  assert.equal((await req('POST', '/v1/releases/launch/publish', {})).status, 200);
  assert.equal((await req('GET', '/v1/content/release-a', undefined, null)).body.revision, 2);
  assert.equal((await req('GET', '/v1/content/release-b', undefined, null)).body.revision, 2);
  assert.equal((await req('GET', '/v1/entries/release-b')).body.revision, 3);
  assert.equal((await req('GET', '/v1/preview/content/release-b', undefined, previewToken)).body.revision, 2);
  assert.equal((await req('POST', '/v1/releases/launch/publish', {})).status, 200);
});
test('one stale publication pointer rejects the entire release', async () => {
  await entry('release-c'); await publish('release-c');
  await entry('release-d'); await publish('release-d');
  for (const e of ['release-c', 'release-d']) await req('PUT', `/v1/entries/${e}`, { expected_revision: 1, data: { heading: 'Updated' } });
  await req('POST', '/v1/releases', { id: 'stale-release', entries: [
    { entry: 'release-c', revision: 2, expected_published_revision: 1 },
    { entry: 'release-d', revision: 2, expected_published_revision: 1 },
  ] });
  await publish('release-d', 2, 1);
  assert.equal((await req('POST', '/v1/releases/stale-release/publish', {})).status, 409);
  assert.equal((await req('GET', '/v1/content/release-c', undefined, null)).body.revision, 1);
  assert.equal((await req('GET', '/v1/releases/stale-release')).body.state, 'staged');
});
test('release preview rejects moving modes and out-of-scope roots', async () => {
  assert.equal((await req('POST', '/v1/preview-sessions', { target: 'site', entry: 'release-a', release: 'launch', mode: 'live' })).status, 422);
  assert.equal((await req('POST', '/v1/preview-sessions', { target: 'site', entry: 'secret-draft', release: 'launch' })).status, 422);
  assert.equal((await req('POST', '/v1/releases/launch/publish', {}, writer)).status, 403);
});
test('immutable workflow payloads cannot be changed after review', async () => {
  await assert.rejects(db.query("UPDATE cms.changesets SET operations='[]' WHERE id='stale-batch'"), /immutable_workflow/);
  await assert.rejects(db.query("UPDATE cms.releases SET baseline_version=0 WHERE id='stale-release'"), /immutable_workflow/);
  await assert.rejects(db.query("UPDATE cms.release_entries SET revision=1 WHERE release_id='stale-release'"), /immutable_record/);
});
test('batch limits, duplicate entries and recursive schemas are rejected', async () => {
  assert.equal((await req('POST', '/v1/changesets', { id: 'empty', operations: [] })).status, 422);
  const op = { action: 'entry.create', entry: 'duplicate', model: 'page', data: { heading: 'One' } };
  assert.equal((await req('POST', '/v1/changesets', { id: 'duplicate', operations: [op, op] })).status, 422);
  assert.equal((await req('POST', '/v1/models', { id: 'recursive', schema: { type: 'object', $defs: { loop: { $ref: '#/$defs/loop' } }, properties: { child: { $ref: '#/$defs/loop' } } } })).status, 422);
});
test('paginated delivery lists omit drafts and provide usable cursors', async () => {
  const first = await req('GET', '/v1/content?limit=2', undefined, null);
  assert.equal(first.status, 200); assert.equal(first.body.items.length, 2);
  const second = await req('GET', `/v1/content?limit=2&after=${first.body.next_cursor}`, undefined, null);
  assert.ok(second.body.items.every((e: any) => e.id > first.body.next_cursor));
  assert.equal((await req('GET', '/v1/content?limit=101', undefined, null)).status, 422);
});

test('a database failure midway through commit rolls back prior writes and audit rows', async () => {
  await entry('rollback-a'); await entry('rollback-b');
  await req('POST', '/v1/changesets', { id: 'rollback-batch', operations: ['rollback-a', 'rollback-b'].map(entry => ({ action: 'entry.replace', entry, expected_revision: 1, data: { heading: 'Must be atomic' } })) });
  await db.exec(`CREATE FUNCTION cms.test_reject_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.entry_id='rollback-b' AND NEW.revision=2 THEN RAISE EXCEPTION 'injected_test_failure'; END IF;
    RETURN NEW; END; $$;
    CREATE TRIGGER test_reject_revision BEFORE INSERT ON cms.revisions FOR EACH ROW EXECUTE FUNCTION cms.test_reject_revision();`);
  try {
    assert.equal((await req('POST', '/v1/changesets/rollback-batch/commit', {})).status, 500);
    assert.equal((await req('GET', '/v1/entries/rollback-a')).body.revision, 1);
    assert.equal((await req('GET', '/v1/entries/rollback-b')).body.revision, 1);
    assert.equal((await req('GET', '/v1/changesets/rollback-batch')).body.state, 'proposed');
    assert.equal((await db.query("SELECT * FROM cms.audit WHERE detail->>'changeset'='rollback-batch'")).rows.length, 0);
  } finally { await db.exec('DROP TRIGGER test_reject_revision ON cms.revisions; DROP FUNCTION cms.test_reject_revision();'); }
});

test('a database failure midway through release publication rolls back every pointer', async () => {
  for (const e of ['publish-rollback-a', 'publish-rollback-b']) {
    await entry(e); await publish(e);
    await req('PUT', `/v1/entries/${e}`, { expected_revision: 1, data: { heading: 'Atomic publication' } });
  }
  await req('POST', '/v1/releases', { id: 'rollback-release', entries: ['publish-rollback-a', 'publish-rollback-b'].map(entry => ({ entry, revision: 2, expected_published_revision: 1 })) });
  await db.exec(`CREATE FUNCTION cms.test_reject_publication() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.id='publish-rollback-b' AND NEW.published_revision=2 THEN RAISE EXCEPTION 'injected_test_failure'; END IF;
    RETURN NEW; END; $$;
    CREATE TRIGGER test_reject_publication BEFORE UPDATE ON cms.entries FOR EACH ROW EXECUTE FUNCTION cms.test_reject_publication();`);
  try {
    assert.equal((await req('POST', '/v1/releases/rollback-release/publish', {})).status, 500);
    for (const e of ['publish-rollback-a', 'publish-rollback-b']) assert.equal((await req('GET', `/v1/content/${e}`, undefined, null)).body.revision, 1);
    assert.equal((await req('GET', '/v1/releases/rollback-release')).body.state, 'staged');
  } finally { await db.exec('DROP TRIGGER test_reject_publication ON cms.entries; DROP FUNCTION cms.test_reject_publication();'); }
});

const futureTime = () => new Date(Date.now() + 3_600_000).toISOString();
async function staged(name: string) {
  await entry(name); await publish(name);
  await req('PUT', `/v1/entries/${name}`, { expected_revision: 1, data: { heading: 'Scheduled edition' } });
  const result = await req('POST', '/v1/releases', { id: name, entries: [{ entry: name, revision: 2, expected_published_revision: 1 }] });
  assert.equal(result.status, 200); return name;
}
async function schedule(name: string, token = admin, when = futureTime(), expected_version = 0) {
  return req('POST', `/v1/releases/${name}/schedule`, { scheduled_for: when, expected_version }, token);
}
async function makeDue(name: string) {
  // Advance persisted due times instead of sleeping or adding a production clock override.
  await db.query("UPDATE cms.release_schedules SET scheduled_for=now()-interval '1 second',next_attempt_at=now()-interval '1 second' WHERE release_id=$1", [name]);
}
test('scheduling normalizes offsets, requires permission, and never publishes early', async () => {
  const name = await staged('schedule-offset');
  assert.equal((await schedule(name, writer)).status, 403);
  const utc = new Date(Date.now() + 3_600_000);
  const local = new Date(utc.getTime() - 5 * 3_600_000).toISOString().replace('Z', '-05:00');
  const r = await schedule(name, admin, local);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(new Date(r.body.scheduled_for).toISOString(), utc.toISOString());
  assert.equal(r.body.requested_time, local); assert.equal(r.body.version, 1);
  assert.equal(await processDueRelease(db), null);
  assert.equal((await req('GET', `/v1/content/${name}`, undefined, null)).body.revision, 1);
});
test('invalid dates, missing offsets and past times fail without a schedule', async () => {
  const name = await staged('schedule-invalid');
  for (const when of ['2030-02-30T10:00:00Z', '2030-01-01T25:00:00Z', '2030-01-01T10:00:00', '2030-01-01T10:00:00-00:00', '2030-01-01T10:00:00+14:30', '2020-01-01T10:00:00Z']) {
    assert.equal((await schedule(name, admin, when)).status, 422, when);
  }
  assert.equal((await req('GET', `/v1/releases/${name}/schedule`)).status, 404);
});
test('schedules support idempotent creation, versioned rescheduling and cancellation', async () => {
  const name = await staged('schedule-change');
  const body = { scheduled_for: futureTime(), expected_version: 0 };
  const first = await req('POST', `/v1/releases/${name}/schedule`, body, admin, 'schedule-replay');
  assert.equal(first.status, 200);
  assert.deepEqual((await req('POST', `/v1/releases/${name}/schedule`, body, admin, 'schedule-replay')).body, first.body);
  assert.equal((await schedule(name)).status, 409);
  const changed = await schedule(name, admin, futureTime(), 1);
  assert.equal(changed.body.version, 2);
  assert.equal((await req('DELETE', `/v1/releases/${name}/schedule`, { expected_version: 1 })).status, 409);
  const cancelled = await req('DELETE', `/v1/releases/${name}/schedule`, { expected_version: 2 });
  assert.equal(cancelled.body.status, 'cancelled'); assert.equal(cancelled.body.version, 3);
  await makeDue(name);
  assert.equal(await processDueRelease(db), null);
  assert.equal((await req('GET', `/v1/content/${name}`, undefined, null)).body.revision, 1);
  assert.equal((await schedule(name, admin, futureTime(), 3)).body.version, 4);
});
test('overdue jobs publish pinned revisions once even when multiple workers run', async () => {
  const name = await staged('schedule-overdue');
  await schedule(name);
  await req('PUT', `/v1/entries/${name}`, { expected_revision: 2, data: { heading: 'Unreviewed edit' } });
  await makeDue(name);
  const results = await Promise.all([processDueRelease(db), processDueRelease(db)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((await req('GET', `/v1/content/${name}`, undefined, null)).body.revision, 2);
  const result = await req('GET', `/v1/releases/${name}/schedule`);
  assert.equal(result.body.status, 'published'); assert.equal(result.body.attempts, 1);
  assert.equal((await db.query("SELECT * FROM cms.audit WHERE action='release.schedule.executed' AND resource=$1", [name])).rows.length, 1);
});
test('scheduled conflicts fail visibly and never overwrite intervening publications', async () => {
  const name = await staged('schedule-conflict'); await schedule(name);
  await publish(name, 2, 1);
  await makeDue(name);
  const result = await processDueRelease(db);
  assert.equal(result?.status, 'failed'); assert.equal(result?.last_error.code, 'publication_conflict');
  assert.equal((await req('GET', `/v1/releases/${name}`)).body.state, 'staged');
  const failures = await req('GET', '/v1/release-schedules?status=failed');
  assert.ok(failures.body.items.some((s: any) => s.release_id === name));
});
test('revoking the scheduling identity prevents later automatic publication', async () => {
  const name = await staged('schedule-revoked');
  const grant = await issueToken(db, 'temporary-publisher', ['content:publish']);
  assert.equal((await schedule(name, grant)).status, 200);
  await db.query("UPDATE cms.credentials SET revoked=true WHERE id='temporary-publisher'");
  await makeDue(name);
  const result = await processDueRelease(db);
  assert.equal(result?.status, 'failed'); assert.equal(result?.last_error.code, 'publication_authority_revoked');
  assert.equal((await req('GET', `/v1/content/${name}`, undefined, null)).body.revision, 1);
});
test('manual early release publication resolves its schedule', async () => {
  const name = await staged('schedule-early'); await schedule(name);
  assert.equal((await req('POST', `/v1/releases/${name}/publish`, {})).status, 200);
  assert.equal((await req('GET', `/v1/releases/${name}/schedule`)).body.status, 'published');
  assert.equal((await schedule(name, admin, futureTime(), 2)).status, 409);
  await makeDue(name);
  assert.equal(await processDueRelease(db), null);
});
test('database errors roll back publication, back off and stop after five attempts', async () => {
  const name = await staged('schedule-retry'); await schedule(name);
  await db.exec(`CREATE FUNCTION cms.test_schedule_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.id='schedule-retry' AND NEW.published_revision=2 THEN RAISE EXCEPTION 'injected_schedule_failure'; END IF;
    RETURN NEW; END; $$;
    CREATE TRIGGER test_schedule_failure BEFORE UPDATE ON cms.entries FOR EACH ROW EXECUTE FUNCTION cms.test_schedule_failure();`);
  try {
    for (let attempt = 1; attempt <= 5; attempt++) {
      await makeDue(name);
      const r = await processDueRelease(db);
      assert.equal(r?.attempts, attempt); assert.equal(r?.status, attempt === 5 ? 'failed' : 'scheduled');
      assert.equal((await req('GET', `/v1/content/${name}`, undefined, null)).body.revision, 1);
      assert.equal((await req('GET', `/v1/releases/${name}`)).body.state, 'staged');
      assert.equal(await processDueRelease(db), null);
    }
  } finally { await db.exec('DROP TRIGGER test_schedule_failure ON cms.entries; DROP FUNCTION cms.test_schedule_failure();'); }
  const failed = (await req('GET', `/v1/releases/${name}/schedule`)).body;
  assert.equal((await schedule(name, admin, futureTime(), failed.version)).body.attempts, 0);
  await makeDue(name);
  assert.equal((await processDueRelease(db))?.status, 'published');
});
test('the running scheduler automatically publishes when the requested time arrives', async () => {
  const name = await staged('schedule-automatic');
  const result = await schedule(name, admin, new Date(Date.now() + 400).toISOString());
  assert.equal(result.status, 200);
  const worker = startScheduler(db, 100);
  try {
    const deadline = Date.now() + 5000;
    let state;
    do {
      await new Promise(resolve => setTimeout(resolve, 50));
      state = (await req('GET', `/v1/releases/${name}/schedule`)).body.status;
    } while (state === 'scheduled' && Date.now() < deadline);
    assert.equal(state, 'published');
    assert.equal((await req('GET', `/v1/content/${name}`, undefined, null)).body.revision, 2);
  } finally { await worker.stop(); }
});
