import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, migrate } from '../src/db.js';
import { createShowcase } from '../src/showcase.js';
import { authenticate } from '../src/auth.js';

test('hosted showcase requires its gateway key and defaults to disabled workspace creation', async () => {
  const db = await connect();
  try {
    await migrate(db);
    const app = createShowcase(db, { key: 'a'.repeat(32) });
    assert.equal((await app.request('/ready')).status, 401);
    assert.equal((await app.request('/ready', { headers: { 'X-Dogfood-Key': 'wrong' } })).status, 401);
    assert.equal((await app.request('/ready', { headers: { 'X-Dogfood-Key': 'a'.repeat(32) } })).status, 200);
    assert.equal((await app.request('/_dogfood/session', { method: 'POST', headers: { 'X-Dogfood-Key': 'a'.repeat(32) } })).status, 503);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM cms.credentials')).rows[0].n, 0);
  } finally { await db.close(); }
});

test('hosted showcase issues expiring owner-scoped identities and enforces capacity', async () => {
  const db = await connect();
  try {
    await migrate(db);
    const app = createShowcase(db, { key: 'a'.repeat(32), sessionsEnabled: true });
    const response = await app.request('/_dogfood/session', { method: 'POST', headers: { 'X-Dogfood-Key': 'a'.repeat(32) } });
    assert.equal(response.status, 200);
    const { token, entry } = await response.json() as { token: string; entry: string };
    const actor = await authenticate(db, `Bearer ${token}`);
    assert.equal(actor.id, entry);
    assert.deepEqual(actor.models, ['playground-page', 'slideshow']);
    assert.equal(actor.policy?.own_only, true);
    assert.deepEqual(actor.scopes, ['content:read', 'content:write', 'content:publish']);
    const row = (await db.query('SELECT expires_at FROM cms.credentials WHERE id=$1', [entry])).rows[0];
    assert.ok(new Date(row.expires_at).getTime() > Date.now());
    assert.ok(new Date(row.expires_at).getTime() <= Date.now() + 3600_000);
    await db.exec("INSERT INTO cms.credentials(id,token_hash,scopes,expires_at) SELECT 'play-capacity-'||n, 'capacity-'||n, ARRAY['content:read'], now()+interval '1 hour' FROM generate_series(1,99) AS n");
    assert.equal((await app.request('/_dogfood/session', { method: 'POST', headers: { 'X-Dogfood-Key': 'a'.repeat(32) } })).status, 503);
  } finally { await db.close(); }
});
