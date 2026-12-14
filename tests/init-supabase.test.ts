import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect, type Database } from '../src/db.js';
import {
  createRedactor,
  initSupabase,
  localSupabaseEnv,
  MAX_BUCKET_BYTES,
  parseArgs,
  parseSupabaseStatusEnv,
  type InitOptions,
  type SupabaseStatus,
} from '../scripts/init-supabase.js';
import { LOCAL_RUNTIME_PASSWORD } from '../src/edge-config.js';

const SUBJECT = '0b5e3c1a-7d2f-4e8b-9a6c-1f2e3d4c5b6a';
const PASSWORD = "it's-$$-a 'tricky' pass$$word";
const SERVICE_KEY = 'service-role-key-never-print-me';
const DATABASE_URL = 'postgres://postgres:owner%40pass@db.example.supabase.co:5432/postgres';
let db: Database;

before(async () => {
  db = await connect();
});
after(async () => {
  await db.close();
});

type Call = { method: string; path: string; body?: any; headers: Record<string, string> };

function supabase(state: { bucket?: any; users?: any[]; missingStyle?: 404 | 400 } = {}) {
  const calls: Call[] = [];
  const transport: typeof fetch = async (url, init) => {
    const target = new URL(String(url));
    const call: Call = {
      method: init?.method ?? 'GET',
      path: target.pathname + target.search,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: init?.headers as Record<string, string>,
    };
    calls.push(call);
    if (target.pathname.startsWith('/storage/v1/bucket/')) {
      if (state.bucket) return Response.json(state.bucket);
      return state.missingStyle === 404
        ? Response.json({ message: 'Bucket not found' }, { status: 404 })
        : Response.json(
            { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' },
            { status: 400 },
          );
    }
    if (target.pathname === '/storage/v1/bucket' && call.method === 'POST') {
      state.bucket = { id: call.body.id, name: call.body.name, ...call.body };
      return Response.json({ name: call.body.name });
    }
    if (target.pathname === '/auth/v1/admin/users') {
      return Response.json({ users: state.users ?? [] });
    }
    return Response.json({ message: 'unexpected' }, { status: 500 });
  };
  return { calls, transport, state };
}

function run(options: InitOptions = {}, env: Record<string, string | undefined> = {}) {
  const lines: string[] = [];
  const result = initSupabase({
    db,
    env: { DATABASE_URL, SUPACMS_RUNTIME_PASSWORD: PASSWORD, ...env },
    log: line => lines.push(line),
    ...options,
  });
  return { lines, result };
}

const storageEnv = {
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  SUPABASE_STORAGE_BUCKET: 'cms-assets',
};

function assertNoSecrets(lines: string[]) {
  const output = lines.join('\n');
  for (const secret of [PASSWORD, SERVICE_KEY, DATABASE_URL, 'owner%40pass', 'owner@pass']) {
    assert.ok(!output.includes(secret), `leaked ${secret}`);
  }
}

test('repeat runs migrate, apply the runtime role and set its password idempotently', async () => {
  for (let i = 0; i < 2; i++) {
    const { lines, result } = run();
    const summary = await result;
    assert.equal(summary.ready, true);
    assert.equal(summary.runtimeRole.passwordUpdated, true);
    assert.deepEqual(summary.bucket, { status: 'skipped' });
    assertNoSecrets(lines);
  }
  const versions = await db.query('SELECT version FROM public.supacms_migrations ORDER BY version');
  assert.deepEqual(
    versions.rows.map(r => r.version),
    [1, 2, 3],
  );
  const role = await db.query(
    "SELECT rolbypassrls, rolsuper, rolpassword IS NOT NULL AS has_password FROM pg_authid WHERE rolname='supacms_runtime'",
  );
  assert.deepEqual(role.rows[0], { rolbypassrls: false, rolsuper: false, has_password: true });
  const leftover = await db.query("SELECT current_setting('supacms.runtime_password', true) AS v");
  assert.ok(!leftover.rows[0].v);
});

test('--admin-subject maps a Supabase Auth user to an admin identity once', async () => {
  const first = run({ adminSubject: SUBJECT });
  assert.deepEqual((await first.result).admin, {
    id: 'supabase-admin',
    subject: SUBJECT,
    status: 'created',
  });
  const second = run({ adminSubject: SUBJECT });
  assert.equal((await second.result).admin?.status, 'exists');
  const rows = await db.query('SELECT id, scopes, subject FROM cms.credentials WHERE subject=$1', [
    SUBJECT,
  ]);
  assert.deepEqual(rows.rows, [{ id: 'supabase-admin', scopes: ['admin'], subject: SUBJECT }]);
  const audit = await db.query(
    "SELECT actor FROM cms.audit WHERE action='identity.grant' AND resource='supabase-admin'",
  );
  assert.equal(audit.rows.length, 1);
  await assert.rejects(run({ adminSubject: 'not-a-uuid' }).result, /UUID/);
  await assert.rejects(
    run({ adminSubject: '4a3b2c1d-0e9f-4a8b-8c7d-6e5f4a3b2c1d', adminId: 'supabase-admin' }).result,
    /already belongs/,
  );
});

test('--admin-email resolves exactly one user through the Auth Admin API', async () => {
  const other = '9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f';
  const api = supabase({
    users: [
      { id: other, email: 'Editor@Example.com' },
      { id: SUBJECT, email: 'someone@example.com' },
    ],
  });
  const { lines, result } = run(
    { adminEmail: 'editor@example.com', adminId: 'editor-admin', fetch: api.transport },
    { SUPABASE_URL: storageEnv.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY },
  );
  assert.deepEqual((await result).admin, { id: 'editor-admin', subject: other, status: 'created' });
  const lookup = api.calls.find(c => c.path.startsWith('/auth/v1/admin/users'))!;
  assert.equal(lookup.headers.apikey, SERVICE_KEY);
  assertNoSecrets(lines);

  const env = { SUPABASE_URL: storageEnv.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY };
  await assert.rejects(
    run({ adminEmail: 'nobody@example.com', fetch: api.transport }, env).result,
    /No Supabase Auth user/,
  );
  const duplicate = supabase({
    users: [
      { id: other, email: 'dup@example.com' },
      { id: SUBJECT, email: 'DUP@example.com' },
    ],
  });
  await assert.rejects(
    run({ adminEmail: 'dup@example.com', fetch: duplicate.transport }, env).result,
    /Multiple/,
  );
  await assert.rejects(run({ adminEmail: 'x@example.com' }).result, /SUPABASE_URL/);
  await assert.rejects(
    run({ adminEmail: 'x@example.com', adminSubject: SUBJECT }, env).result,
    /either/,
  );
});

test('--issue-token prints the token only when it is first created', async () => {
  const first = run({ issueToken: 'deploy-bot', tokenScopes: ['content:read', 'content:write'] });
  const summary = await first.result;
  assert.equal(summary.token?.status, 'created');
  assert.match(summary.token!.token!, /^[A-Za-z0-9_-]{40,}$/);
  assert.equal(first.lines.filter(line => line === summary.token!.token).length, 1);

  const second = run({ issueToken: 'deploy-bot' });
  const again = await second.result;
  assert.deepEqual(again.token, { id: 'deploy-bot', status: 'exists' });
  assert.ok(!second.lines.join('\n').includes(summary.token!.token!));
  const row = await db.query("SELECT scopes FROM cms.credentials WHERE id='deploy-bot'");
  assert.deepEqual(row.rows[0].scopes, ['content:read', 'content:write']);
  await assert.rejects(run({ issueToken: 'x', tokenScopes: ['root'] }).result, /token-scopes/);
});

test('storage bucket is verified, created on request, and rejected when unsafe', async () => {
  for (const missingStyle of [400, 404] as const) {
    const missing = supabase({ missingStyle });
    await assert.rejects(
      run({ fetch: missing.transport }, storageEnv).result,
      /does not exist; rerun with --create-bucket/,
    );
    assert.ok(!missing.calls.some(c => c.method === 'POST'));
  }

  const creating = supabase();
  const { lines, result } = run({ fetch: creating.transport, createBucket: true }, storageEnv);
  assert.deepEqual((await result).bucket, { name: 'cms-assets', status: 'created' });
  const created = creating.calls.find(c => c.method === 'POST')!;
  assert.equal(created.path, '/storage/v1/bucket');
  assert.deepEqual(created.body, {
    id: 'cms-assets',
    name: 'cms-assets',
    public: false,
    file_size_limit: MAX_BUCKET_BYTES,
  });
  assert.equal(created.headers.Authorization, `Bearer ${SERVICE_KEY}`);
  assertNoSecrets(lines);

  const verified = supabase({ bucket: { public: false, file_size_limit: 1_000_000 } });
  assert.deepEqual((await run({ fetch: verified.transport }, storageEnv).result).bucket, {
    name: 'cms-assets',
    status: 'verified',
  });

  for (const bucket of [
    { public: true, file_size_limit: 1000 },
    { public: false, file_size_limit: null },
    { public: false, file_size_limit: MAX_BUCKET_BYTES + 1 },
    { public: false, file_size_limit: 0 },
  ]) {
    const unsafe = supabase({ bucket });
    await assert.rejects(
      run({ fetch: unsafe.transport, createBucket: true }, storageEnv).result,
      /must be private|file_size_limit/,
      JSON.stringify(bucket),
    );
    assert.ok(!unsafe.calls.some(c => c.method === 'POST'));
  }
});

test('redaction scrubs passwords, service keys and connection strings', () => {
  const redact = createRedactor({
    DATABASE_URL,
    SUPACMS_RUNTIME_PASSWORD: PASSWORD,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  });
  const text = redact(
    `connect ${DATABASE_URL} failed for owner@pass; key=${SERVICE_KEY}; runtime=${PASSWORD}`,
  );
  assertNoSecrets([text]);
  assert.match(text, /\[redacted\]/);
});

test('the CLI requires DATABASE_URL and parses its flags strictly', async () => {
  await assert.rejects(initSupabase({ env: {}, log: () => {} }), /DATABASE_URL/);
  assert.deepEqual(
    parseArgs([
      '--create-bucket',
      '--admin-subject',
      SUBJECT,
      '--issue-token',
      'bot',
      '--token-scopes',
      'content:read,content:write',
    ]),
    {
      createBucket: true,
      adminSubject: SUBJECT,
      issueToken: 'bot',
      tokenScopes: ['content:read', 'content:write'],
    },
  );
  assert.throws(() => parseArgs(['--issue-token']), /requires a value/);
  assert.throws(() => parseArgs(['--admin-email', '--create-bucket']), /requires a value/);
  assert.throws(() => parseArgs(['--bogus']), /Unknown option/);
  assert.deepEqual(parseArgs(['--local', '--workdir', 'local-stack']), {
    local: true,
    workdir: 'local-stack',
  });
  assert.deepEqual(parseArgs([]), {});
  assert.throws(() => parseArgs(['--workdir']), /requires a value/);
});

const LOCAL_SERVICE_KEY = 'local-service-role-jwt-never-print-me';
const STATUS_STDOUT = [
  'Stopped services: [supabase_imgproxy_supacms]',
  'ANON_KEY="local-anon-jwt"',
  'API_URL="http://127.0.0.1:54321"',
  'DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"',
  'PUBLISHABLE_KEY="sb_publishable_local"',
  'SECRET_KEY="sb_secret_local"',
  `SERVICE_ROLE_KEY="${LOCAL_SERVICE_KEY}"`,
  "STUDIO_URL='http://127.0.0.1:54323'",
  'EMPTY=""',
  'lowercase=ignored',
  '',
].join('\n');

test('parseSupabaseStatusEnv reads quoted KEY=value lines and skips everything else', () => {
  const status = parseSupabaseStatusEnv(STATUS_STDOUT.replace(/\n/g, '\r\n'));
  assert.deepEqual(status, {
    ANON_KEY: 'local-anon-jwt',
    API_URL: 'http://127.0.0.1:54321',
    DB_URL: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    PUBLISHABLE_KEY: 'sb_publishable_local',
    SECRET_KEY: 'sb_secret_local',
    SERVICE_ROLE_KEY: LOCAL_SERVICE_KEY,
    STUDIO_URL: 'http://127.0.0.1:54323',
    EMPTY: '',
  });
  assert.deepEqual(parseSupabaseStatusEnv('supabase local development setup is running.\n'), {});
  assert.equal(
    localSupabaseEnv({ ...status, SERVICE_ROLE_KEY: '' }).SUPABASE_SERVICE_ROLE_KEY,
    'sb_secret_local',
  );
  assert.throws(() => localSupabaseEnv({ API_URL: 'http://127.0.0.1:54321' }), /DB_URL/);
});

function discovery(status: SupabaseStatus | null) {
  const calls: (string | undefined)[] = [];
  const discover = async (workdir?: string) => {
    calls.push(workdir);
    return status;
  };
  return { calls, discover };
}

function hostRecorder(api: ReturnType<typeof supabase>) {
  const hosts: string[] = [];
  const transport: typeof fetch = (url, init) => {
    hosts.push(new URL(String(url)).host);
    return api.transport(url, init);
  };
  return { hosts, transport };
}

function recordParams(target: Database) {
  const params: unknown[] = [];
  const spy = <T extends object>(object: T): T =>
    new Proxy(object, {
      get(obj, key) {
        const value = Reflect.get(obj, key);
        if (key === 'query') {
          return (sql: string, values?: unknown[]) => {
            params.push(...(values ?? []));
            return (value as Function).call(obj, sql, values);
          };
        }
        if (key === 'transaction') {
          return (fn: (tx: any) => unknown) =>
            (value as Function).call(obj, (tx: object) => fn(spy(tx)));
        }
        return typeof value === 'function' ? value.bind(obj) : value;
      },
    });
  return { params, db: spy(target) };
}

test('--local configures the discovered stack over ambient hosted settings', async () => {
  const local = discovery(parseSupabaseStatusEnv(STATUS_STDOUT));
  const recordedDb = recordParams(db);
  const api = supabase();
  const recorded = hostRecorder(api);
  const lines: string[] = [];
  const summary = await initSupabase({
    db: recordedDb.db,
    local: true,
    workdir: 'local-stack',
    localDiscovery: local.discover,
    fetch: recorded.transport,
    log: line => lines.push(line),
    env: {
      DATABASE_URL,
      SUPACMS_RUNTIME_PASSWORD: PASSWORD,
      ...storageEnv,
      SUPABASE_STORAGE_BUCKET: 'hosted',
    },
  });
  assert.deepEqual(local.calls, ['local-stack']);
  assert.ok(recorded.hosts.length && recorded.hosts.every(host => host === '127.0.0.1:54321'));
  assert.deepEqual(summary.bucket, { name: 'cms-assets', status: 'created' });
  assert.equal(api.calls.find(c => c.method === 'POST')!.headers.apikey, LOCAL_SERVICE_KEY);
  assert.equal(summary.runtimeRole.passwordUpdated, true);
  assert.ok(recordedDb.params.includes(LOCAL_RUNTIME_PASSWORD));
  assert.ok(!recordedDb.params.includes(PASSWORD));
  assert.equal(summary.token?.id, 'local-admin');
  assert.equal(summary.token?.status, 'created');
  assert.ok(lines.includes('✓ Local Supabase stack found at http://127.0.0.1:54321'));
  const output = lines.join('\n');
  for (const secret of [LOCAL_SERVICE_KEY, LOCAL_RUNTIME_PASSWORD, PASSWORD, SERVICE_KEY]) {
    assert.ok(!output.includes(secret), `leaked ${secret}`);
  }

  const again = await initSupabase({
    db,
    local: true,
    localDiscovery: local.discover,
    fetch: hostRecorder(supabase({ bucket: { public: false, file_size_limit: MAX_BUCKET_BYTES } }))
      .transport,
    issueToken: 'local-editor',
    tokenScopes: ['content:read'],
    log: () => {},
    env: {},
  });
  assert.deepEqual(again.bucket, { name: 'cms-assets', status: 'verified' });
  assert.equal(again.token?.id, 'local-editor');
});

test('local discovery runs only without DATABASE_URL unless --local is explicit', async () => {
  const local = discovery(parseSupabaseStatusEnv(STATUS_STDOUT));
  const hosted = await initSupabase({
    db,
    localDiscovery: local.discover,
    log: () => {},
    env: { DATABASE_URL, SUPACMS_RUNTIME_PASSWORD: PASSWORD },
  });
  assert.deepEqual(local.calls, []);
  assert.deepEqual(hosted.bucket, { status: 'skipped' });
  assert.equal(hosted.token, undefined);

  const auto = await initSupabase({
    db,
    localDiscovery: local.discover,
    fetch: supabase({ bucket: { public: false, file_size_limit: MAX_BUCKET_BYTES } }).transport,
    log: () => {},
    env: {},
  });
  assert.deepEqual(local.calls, [undefined]);
  assert.equal(auto.bucket.status, 'verified');
  assert.deepEqual(auto.token, { id: 'local-admin', status: 'exists' });

  const none = discovery(null);
  await assert.rejects(
    initSupabase({ localDiscovery: none.discover, log: () => {}, env: {} }),
    /DATABASE_URL/,
  );
  await assert.rejects(
    initSupabase({
      local: true,
      localDiscovery: none.discover,
      log: () => {},
      env: { DATABASE_URL },
    }),
    /No running local Supabase stack/,
  );
  assert.equal(none.calls.length, 2);
});
