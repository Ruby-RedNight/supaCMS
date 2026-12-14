import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, migrate, type Database } from '../src/db.js';
import { createApp } from '../src/app.js';
import { readFile } from 'node:fs/promises';

test('readiness rejects an unmigrated database and works with restricted runtime grants', async () => {
  const db = await connect();
  try {
    const app = createApp(db);
    assert.equal((await app.request('/health')).status, 200);
    assert.equal((await app.request('/ready')).status, 503);
    await migrate(db);
    await db.exec(await readFile(new URL('../ops/runtime-role.sql', import.meta.url), 'utf8'));
    await db.exec('SET ROLE supacms_runtime');
    const ready = await app.request('/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await ready.json(), { status: 'ready', version: '1.1.0' });
    await db.exec('RESET ROLE');
    await db.exec('DELETE FROM cms.delivery_version');
    assert.equal((await app.request('/ready')).status, 503);
  } finally { await db.close(); }
});

test('database failure changes readiness without leaking errors or changing liveness', async () => {
  const db = { query: async () => { throw new Error('postgres://private-credential@internal'); } } as unknown as Database;
  const app = createApp(db);
  assert.equal((await app.request('/health')).status, 200);
  const response = await app.request('/ready');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'unavailable' });
});
