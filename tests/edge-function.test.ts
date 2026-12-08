import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { edgeArtifacts } from '../scripts/build-edge.js';
import {
  LOCAL_RUNTIME_PASSWORD,
  resolveEdgeConfig,
  runtimeDatabaseUrl,
} from '../src/edge-config.js';

const read = (name: string) =>
  readFile(new URL(`../supabase/functions/supacms/${name}`, import.meta.url), 'utf8');

test('the Edge Function bundle and import map are generated from the current source', async () => {
  const expected = await edgeArtifacts();
  assert.equal(await read('app.bundle.js'), expected.bundle, 'run npm run edge:build');
  assert.equal(await read('deno.json'), expected.config, 'run npm run edge:build');
  const imports = JSON.parse(expected.config).imports;
  assert.match(imports.hono, /^npm:hono@\d/);
  assert.ok(Object.keys(imports).every(key => !key.startsWith('.')));
  // The Supabase CLI resolves relative imports literally, so the bundle must have none.
  assert.doesNotMatch(expected.bundle, /^import[^\n]*from\s*"\.{1,2}\//m);
});

test('the Edge Function entrypoint resolves its config through resolveEdgeConfig', async () => {
  const source = await read('index.ts');
  assert.match(source, /from '\.\/app\.bundle\.js'/);
  assert.match(source, /resolveEdgeConfig\(Deno\.env\.toObject\(\)\)/);
  assert.match(source, /connect\(config\.databaseUrl/);
  assert.match(source, /parsePoolMax\(Deno\.env\.get\('DATABASE_POOL_MAX'\), 3\)/);
  assert.match(source, /rateLimitStore: 'memory'/);
  assert.match(source, /stripFunctionPrefix/);
  assert.doesNotMatch(source, /LOCAL_RUNTIME_PASSWORD|supacms_local_dev|DATABASE_URL'\)/);
  assert.match(await read('app.bundle.js'), /^export \{[^}]*\bresolveEdgeConfig\b/m);
});

const OWNER_DB_URL = 'postgresql://postgres:postgres@supabase_db_supacms:5432/postgres';
const HOSTED = 'https://proj.supabase.co';

test('hosted Edge config requires DATABASE_URL and never falls back to SUPABASE_DB_URL', () => {
  for (const env of [
    {},
    { SUPABASE_URL: HOSTED },
    { SUPABASE_URL: HOSTED, SUPABASE_DB_URL: OWNER_DB_URL },
    { SUPABASE_URL: `${HOSTED}/`, SUPABASE_DB_URL: OWNER_DB_URL },
    { SUPABASE_URL: 'http://kong:8000/', SUPABASE_DB_URL: OWNER_DB_URL },
    { SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_DB_URL: OWNER_DB_URL },
    { SUPABASE_URL: HOSTED, SUPABASE_DB_URL: OWNER_DB_URL, DATABASE_URL: '' },
  ]) {
    assert.throws(
      () => resolveEdgeConfig(env),
      /DATABASE_URL is required \(Supavisor transaction pooler, port 6543\)/,
      JSON.stringify(env),
    );
  }
});

test('hosted Edge config uses DATABASE_URL and keeps Storage and Realtime opt-in', () => {
  const databaseUrl = 'postgres://supacms_runtime.ref:secret@pooler.supabase.com:6543/postgres';
  assert.deepEqual(
    resolveEdgeConfig({
      SUPABASE_URL: HOSTED,
      SUPABASE_DB_URL: OWNER_DB_URL,
      DATABASE_URL: databaseUrl,
    }),
    { databaseUrl, storageBucket: undefined, realtimeEnabled: false, localSupabase: false },
  );
  const configured = resolveEdgeConfig({
    SUPABASE_URL: HOSTED,
    DATABASE_URL: databaseUrl,
    SUPACMS_STORAGE_BUCKET: 'media',
    SUPABASE_STORAGE_BUCKET: 'ignored',
    SUPACMS_REALTIME_ENABLED: 'true',
  });
  assert.equal(configured.storageBucket, 'media');
  assert.equal(configured.realtimeEnabled, true);
  assert.equal(
    resolveEdgeConfig({ DATABASE_URL: databaseUrl, SUPABASE_REALTIME_ENABLED: 'yes' })
      .realtimeEnabled,
    false,
  );
});

test('local supabase functions serve derives a supacms_runtime URL with zero config', () => {
  const config = resolveEdgeConfig({
    SUPABASE_URL: 'http://kong:8000',
    SUPABASE_DB_URL: OWNER_DB_URL,
  });
  assert.equal(config.localSupabase, true);
  const url = new URL(config.databaseUrl);
  assert.equal(url.username, 'supacms_runtime');
  assert.notEqual(url.username, 'postgres');
  assert.equal(decodeURIComponent(url.password), LOCAL_RUNTIME_PASSWORD);
  assert.equal(url.host, 'supabase_db_supacms:5432');
  assert.equal(url.pathname, '/postgres');
  assert.doesNotMatch(config.databaseUrl, /postgres:postgres@/);
  assert.equal(config.storageBucket, 'cms-assets');
  assert.equal(config.realtimeEnabled, true);

  const tuned = resolveEdgeConfig({
    SUPABASE_URL: 'http://kong:8000',
    SUPABASE_DB_URL: OWNER_DB_URL,
    SUPACMS_STORAGE_BUCKET: 'local-media',
    SUPACMS_REALTIME_ENABLED: 'false',
  });
  assert.equal(tuned.storageBucket, 'local-media');
  assert.equal(tuned.realtimeEnabled, false);

  const explicit = 'postgres://supacms_runtime:other@db:5432/postgres';
  assert.equal(
    resolveEdgeConfig({
      SUPABASE_URL: 'http://kong:8000',
      SUPABASE_DB_URL: OWNER_DB_URL,
      DATABASE_URL: explicit,
    }).databaseUrl,
    explicit,
  );
  assert.throws(
    () => resolveEdgeConfig({ SUPABASE_URL: 'http://kong:8000' }),
    /DATABASE_URL is required/,
  );
});

test('runtimeDatabaseUrl replaces owner credentials and encodes the password', () => {
  const url = new URL(
    runtimeDatabaseUrl('postgres://postgres:own%40er@h:5432/postgres?sslmode=require', 'p@ss/w:rd'),
  );
  assert.equal(url.username, 'supacms_runtime');
  assert.equal(decodeURIComponent(url.password), 'p@ss/w:rd');
  assert.equal(url.search, '?sslmode=require');
});
