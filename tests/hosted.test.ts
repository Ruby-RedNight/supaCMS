import { defaultApiKey } from '../src/edge-config.js';
import { issueToken } from '../src/auth.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, connections } from '../scripts/supabase-free.js';
import { verifyHosted } from '../scripts/verify-hosted.js';
import { connect, migrate } from '../src/db.js';
import { createApp, stripFunctionPrefix } from '../src/edge.js';
import { processDueRelease } from '../src/scheduling.js';
import { readDeliveryVersion } from '../src/realtime.js';

const ref = 'abcdefghijklmnopqrst',
  org = 'sandbox',
  name = 'supacms-staging';
const project = { ref, organization_slug: org, name, status: 'ACTIVE_HEALTHY' };
const args = ['--org', org];
test('Free setup refuses unconfirmed billing, existing projects and implicit writes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cms-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let plan: string | undefined,
    projects: unknown[] = [],
    writes = 0;
  const mock: typeof fetch = async (input, init) => {
    if (init?.method === 'POST') {
      writes++;
      return Response.json(project);
    }
    if (String(input).endsWith('/organizations/sandbox')) return Response.json({ id: org, plan });
    if (String(input).endsWith('/projects')) return Response.json(projects);
    return new Response('private details', { status: 503 });
  };
  const apply = () => setup([...args, '--apply'], 'test', mock, root);
  await assert.rejects(apply(), /confirm/);
  plan = 'pro';
  await assert.rejects(apply(), /confirm/);
  plan = 'free';
  projects = [project];
  await assert.rejects(apply(), /conflict/);
  projects = [];
  await setup(args, 'test', mock, root);
  assert.equal(writes, 0);
  await assert.rejects(apply(), /HTTP 503/);
  const file = join(root, org, name, 'state.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).ref, ref);
  projects = [project];
  await assert.rejects(apply(), /HTTP 503/);
  projects = [{ ...project, ref: 'different' }];
  await assert.rejects(apply(), /conflict/);
  assert.equal(writes, 1);
});
test('pooler uses separate roles, ports and verified TLS', () => {
  const secrets = { owner: 'owner-password', runtime: 'runtime-password' };
  const urls = connections(ref, 'aws-0-us-east-2.pooler.supabase.com', secrets);
  assert.equal(new URL(urls.owner).port, '5432');
  assert.equal(new URL(urls.runtime).username, 'supacms_runtime.' + ref);
  assert.equal(new URL(urls.runtime).port, '6543');
  assert.equal(new URL(urls.runtime).searchParams.get('sslmode'), 'verify-full');
  assert.ok(!urls.runtime.includes(secrets.owner));
  assert.throws(() => connections(ref, 'x.pooler.supabase.com.example.org', secrets));
});
test('staging writes require explicit consent and full checks require matching origins', async () => {
  const env = { CMS_URL: 'https://example.com', CMS_TOKEN: 'fake' };
  const fail = async () => {
    throw new Error('unexpected network');
  };
  await assert.rejects(verifyHosted(env, fail), /CMS_VERIFY_STAGING/);
  await assert.rejects(
    verifyHosted({ ...env, CMS_VERIFY_STAGING: 'true', CMS_VERIFY_FULL: 'true' }, fail),
    /matching/,
  );
});
test('hosted verifier exercises local CMS with simulated Supabase services', async t => {
  const db = await connect();
  t.after(() => db.close());
  await migrate(db);
  const url = 'https://' + ref + '.supabase.co',
    user = { id: '11111111-1111-4111-8111-111111111111' };
  let file = '',
    deleted = false,
    closed = false;
  const app = createApp(db, {
    verifyIdentity: async jwt => (jwt === 'a.b.c' ? user.id : null),
    storage: {
      bucket: 'cms-assets',
      async upload(path) {
        return { path, signedUrl: url + '/upload', token: 'test' };
      },
      async info() {
        return { size: file.length, mime: 'text/plain', etag: 'etag' };
      },
      async download() {
        return url + '/download';
      },
    },
  });
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path.startsWith('/functions/')) return app.fetch(stripFunctionPrefix(request));
    if (path.endsWith('/api-keys'))
      return Response.json([{ type: 'secret', name: 'default', api_key: 'service' }]);
    if (path === '/auth/v1/admin/users') return Response.json(user);
    if (path === '/auth/v1/admin/users/' + user.id && request.method === 'DELETE') {
      deleted = true;
      return Response.json(user);
    }
    if (path === '/auth/v1/token')
      return Response.json({
        user,
        access_token: 'a.b.c',
        refresh_token: 'test',
        expires_in: 3600,
        token_type: 'bearer',
      });
    if (path.startsWith('/storage/v1/object/upload/sign/')) {
      file = await request.text();
      return Response.json({ Key: 'file' });
    }
    if (path.startsWith('/storage/v1/object/'))
      return Response.json({ message: 'private' }, { status: 403 });
    if (path === '/download') return new Response(file);
    throw new Error('Unexpected ' + path);
  };
  const env = {
    CMS_URL: url + '/functions/v1/supacms',
    CMS_TOKEN: await issueToken(db, 'admin', ['admin']),
    CMS_VERIFY_STAGING: 'true',
  };
  const basic = await verifyHosted(env, transport);
  assert.equal(basic.requests, 20);
  const versions = new Set<string>();
  const result = await verifyHosted(
    {
      ...env,
      CMS_VERIFY_FULL: 'true',
      SUPABASE_URL: url,
      SUPABASE_PUBLISHABLE_KEY: 'publishable',
      SUPABASE_ACCESS_TOKEN: 'test',
    },
    transport,
    async () => ({
      versions,
      close: async () => {
        closed = true;
      },
    }),
    async () => {
      await db.query(
        "UPDATE cms.release_schedules SET scheduled_for=now()-interval '1 second',next_attempt_at=now()-interval '1 second' WHERE true",
      );
      await processDueRelease(db);
      versions.add(await readDeliveryVersion(db));
    },
  );
  assert.equal(result.requests, 20);
  assert.ok(deleted && closed);
});

test('Free setup provisions private storage, migrates and deploys with runtime credentials only', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cms-setup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const db = await connect();
  t.after(() => db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA realtime;
    CREATE FUNCTION realtime.send(jsonb,text,text,boolean) RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;`);
  const app = createApp(db);
  let deployed = false,
    bucket: unknown,
    owner = '';
  const transport: typeof fetch = async (input, init) => {
    const req = new Request(input, init),
      path = new URL(req.url).pathname;
    if (path.startsWith('/functions/')) {
      assert.ok(deployed);
      return app.fetch(stripFunctionPrefix(req));
    }
    if (path.startsWith('/storage/')) {
      assert.equal(req.headers.get('apikey'), 'sb_secret_service');
      assert.equal(req.headers.get('authorization'), null);
      if (req.method === 'POST') bucket = await req.json();
      return bucket ? Response.json(bucket) : new Response(null, { status: 404 });
    }
    assert.equal(req.headers.get('authorization'), 'Bearer private-access');
    if (path.endsWith('/organizations/sandbox')) return Response.json({ id: org, plan: 'free' });
    if (path.endsWith('/projects')) {
      if (req.method === 'GET') return Response.json([]);
      const body = await req.json();
      owner = body.db_pass;
      assert.equal(body.region_selection.code, 'us-east-2');
      return Response.json(project, { status: 201 });
    }
    if (path.endsWith('/' + ref)) return Response.json(project);
    if (path.endsWith('/pooler'))
      return Response.json([
        {
          database_type: 'PRIMARY',
          connection_string:
            'postgresql://postgres.' + ref + '@aws-0-us-east-2.pooler.supabase.com:5432/postgres',
        },
      ]);
    if (path.endsWith('/api-keys'))
      return Response.json([
        { type: 'secret', name: 'default', api_key: 'sb_secret_service' },
        { type: 'publishable', name: 'default', api_key: 'public' },
      ]);
    if (path.endsWith('/secrets')) {
      const body = await req.text();
      for (const value of [owner, 'sb_secret_service', 'private-access'])
        assert.ok(!body.includes(value));
      const secrets = Object.fromEntries(
        JSON.parse(body).map(({ name, value }: { name: string; value: string }) => [name, value]),
      );
      assert.equal(new URL(secrets.DATABASE_URL).username, 'supacms_runtime.' + ref);
      assert.equal(secrets.SUPACMS_REALTIME_ENABLED, 'false');
      return new Response(null, { status: 201 });
    }
    throw new Error('Unexpected ' + path);
  };
  await setup(
    [...args, '--apply'],
    'private-access',
    transport,
    root,
    async url => {
      assert.equal(new URL(url!).password, owner);
      return { ...db, close: async () => {} };
    },
    async target => {
      assert.equal(target, ref);
      deployed = true;
    },
  );
  assert.equal((bucket as { public: boolean }).public, false);
  const file = join(root, org, name, 'cms.env');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const env = await readFile(file, 'utf8');
  assert.match(env, /CMS_TOKEN=.+/);
  for (const value of [owner, 'sb_secret_service', 'private-access'])
    assert.ok(!env.includes(value));
});

test('Edge keys use only the named default and reject malformed maps', () => {
  assert.equal(defaultApiKey('{"default":"key","other":"other"}'), 'key');
  for (const keys of [undefined, 'invalid', 'null', '{"other":"secret"}', '{"default":42}'])
    assert.equal(defaultApiKey(keys), undefined);
});
