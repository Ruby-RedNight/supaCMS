import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkNamespace, projectDatabase, run } from '../scripts/cli.js';
import { connect } from '../src/db.js';

test('existing installer pins the database, TLS and owner to the requested project', () => {
  const ref = 'abcdefghijklmnopqrst',
    project = 'https://' + ref + '.supabase.co';
  const pool =
    'postgresql://postgres.' + ref + ':secret@aws-0-us-east-2.pooler.supabase.com:5432/postgres';
  const direct = 'postgresql://postgres:secret@db.' + ref + '.supabase.co/postgres';
  for (const url of [pool, direct])
    assert.equal(projectDatabase(project, url + '?sslmode=disable').search, '?sslmode=verify-full');
  for (const bad of [
    pool.replace('5432', '6543'),
    pool.replace(ref, 'another'),
    pool + '?host=other',
    direct.replace('.co/', '.co.example.org/'),
    direct.replace('postgres:secret', 'another:secret'),
  ]) {
    assert.throws(() => projectDatabase(project, bad), /matching project/);
  }
  assert.throws(() => projectDatabase('http://localhost', pool), /project URL/);
});
test('CLI does not take over an existing schema or unsafe role', async t => {
  const db = await connect();
  t.after(() => db.close());
  await checkNamespace(db, false);
  await db.exec('CREATE SCHEMA cms;');
  await assert.rejects(checkNamespace(db, false), /Conflicting/);
  await assert.rejects(checkNamespace(db, true), /Conflicting/);
  await db.exec(
    'CREATE TABLE cms.credentials(id text); CREATE TABLE public.supacms_migrations(version int); CREATE ROLE supacms_runtime NOINHERIT;',
  );
  await checkNamespace(db, true);
  await db.exec('ALTER ROLE supacms_runtime CREATEDB');
  await assert.rejects(checkNamespace(db, true), /Conflicting/);
});
test('CLI rejects ambiguous targets and incompatible flags before connecting', async () => {
  await assert.rejects(run(['init', '--local', '--free', '--apply']), /one installation/);
  await assert.rejects(run(['init', '--existing', '--schedule']), /editorial layer/);
  await assert.rejects(run(['studio', '--apply']), /editorial layer/);
  await assert.rejects(run(['init', '--free', '--apply']), /org/);
});
test('standalone demo profile is private and never saves ambient secrets', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supacms-profile-'));
  t.after(() => rm(home, { force: true, recursive: true }));
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['bin/supacms.mjs', 'init', '--demo'],
    { env: { ...process.env, HOME: home, SUPABASE_ACCESS_TOKEN: 'test-secret' } },
  );
  assert.ok(!stdout.includes('test-secret'));
  const workspaces = join(home, '.config', 'supacms', 'workspaces');
  const file = join(workspaces, (await readdir(workspaces))[0], 'project.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { target: 'demo' });
});

test('administrator setup requires a confirmed Supabase Auth email', async () => {
  const { confirmedAdmin } = await import('../scripts/init-supabase.js');
  const id = '11111111-1111-4111-8111-111111111111';
  const lookup = (confirmed: boolean) =>
    confirmedAdmin(
      'https://project.supabase.co',
      'sb_secret_example',
      'Editor@example.com',
      async (_input, options) => {
        assert.equal(options?.redirect, 'error');
        return Response.json({
          users: [
            {
              email: 'editor@example.com',
              email_confirmed_at: confirmed ? new Date().toISOString() : null,
              id,
            },
          ],
        });
      },
    );
  await assert.rejects(lookup(false), /Unconfirmed/);
  assert.equal(await lookup(true), id);
});
