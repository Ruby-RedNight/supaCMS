import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { connect, migrate } from '../src/db.js';
import { readDeliveryVersion, REALTIME_EVENT, REALTIME_TOPIC } from '../src/realtime.js';

test('native Realtime emits only the final committed delivery fingerprint', async t => {
  const db = await connect();
  t.after(() => db.close());
  await migrate(db);
  const install = await readFile(new URL('../ops/realtime-delivery.sql', import.meta.url), 'utf8');
  await assert.rejects(db.exec(install), /unavailable/);
  await db.exec(`
    CREATE SCHEMA realtime;
    CREATE TABLE realtime.messages(payload jsonb, event text, topic text, private boolean);
    CREATE FUNCTION realtime.send(jsonb, text, text, boolean) RETURNS void LANGUAGE sql AS
      'INSERT INTO realtime.messages VALUES ($1,$2,$3,$4)';
  `);
  await db.exec(install);
  await db.exec(install);
  await db.exec(await readFile(new URL('../ops/runtime-role.sql', import.meta.url), 'utf8'));
  const changes = 'UPDATE cms.delivery_version SET version=version+1';
  const messages = async () => (await db.query('SELECT * FROM realtime.messages')).rows;
  await db.exec('UPDATE cms.delivery_version SET version=version');
  await assert.rejects(
    db.transaction(async tx => {
      await tx.exec(changes);
      throw new Error('rollback');
    }),
    /rollback/,
  );
  assert.deepEqual(await messages(), []);
  await db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE supacms_runtime');
    await tx.exec(changes);
    await tx.exec(changes);
  });
  assert.deepEqual(await messages(), [
    {
      payload: { version: await readDeliveryVersion(db) },
      event: REALTIME_EVENT,
      topic: REALTIME_TOPIC,
      private: false,
    },
  ]);
  await db.exec('DROP FUNCTION realtime.send(jsonb,text,text,boolean)');
  const before = await readDeliveryVersion(db);
  await db.exec(changes);
  assert.notEqual(await readDeliveryVersion(db), before);
});

test('Cron skips idle, future, leased and disabled work and dispatches once for due rows', async t => {
  const db = await connect();
  t.after(() => db.close());
  const sql = await readFile(new URL('../ops/pg-cron-tick.sql', import.meta.url), 'utf8');
  const command = sql.split('$$')[1];
  await db.exec(`
 CREATE SCHEMA cms;
 CREATE SCHEMA net;
 CREATE SCHEMA vault;
 CREATE TABLE vault.decrypted_secrets (name text, decrypted_secret text);
 CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
 RETURNS int LANGUAGE sql AS 'SELECT 1';
 CREATE TABLE cms.release_schedules(status text, scheduled_for timestamptz, next_attempt_at timestamptz);
 CREATE TABLE cms.release_expirations(LIKE cms.release_schedules);
 CREATE TABLE cms.webhooks(id int, enabled boolean);
 CREATE TABLE cms.deliveries(webhook_id int, state text, next_attempt_at timestamptz, lease_until timestamptz);
 `);
  const requests = async () => (await db.query(command)).rows.length;
  assert.equal(await requests(), 0);
  for (const table of ['release_schedules', 'release_expirations']) {
    await db.exec(
      `INSERT INTO cms.${table} VALUES ('scheduled',now(),now()+interval '1 hour'),('scheduled',now()+interval '1 hour',now()),('cancelled',now(),now())`,
    );
    assert.equal(await requests(), 0);
    await db.exec(`UPDATE cms.${table} SET scheduled_for=now(),next_attempt_at=now()`);
    assert.equal(await requests(), 1);
    await db.exec(`UPDATE cms.${table} SET status='failed'`);
  }
  await db.exec(`INSERT INTO cms.webhooks VALUES (1,false);
 INSERT INTO cms.deliveries VALUES (1,'pending',now(),NULL)`);
  assert.equal(await requests(), 0);
  await db.exec(
    "UPDATE cms.webhooks SET enabled=true; UPDATE cms.deliveries SET lease_until=now()+interval '1 hour'",
  );
  assert.equal(await requests(), 0);
  await db.exec("UPDATE cms.deliveries SET lease_until=now()-interval '1 second'");
  assert.equal(await requests(), 1);
});
