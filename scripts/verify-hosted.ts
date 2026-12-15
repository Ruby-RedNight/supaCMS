import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { parseArgs, parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { SupaCMS } from '../src/sdk.js';

export async function listen(project: string, key: string) {
  const supabase = createClient(project, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const versions = new Set<string>();
  const channel = supabase
    .channel('supacms:delivery')
    .on('broadcast', { event: 'delivery_version' }, ({ payload }) => {
      // realtime.send may append its generated message UUID.
      if (
        typeof payload?.version === 'string' &&
        Object.keys(payload).every(k => k === 'version' || k === 'id') &&
        (payload.id === undefined ||
          /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(payload.id))
      )
        versions.add(payload.version);
    });
  const close = async () => {
    await supabase.removeChannel(channel);
    supabase.realtime.disconnect();
  };
  try {
    await new Promise<void>((resolve, reject) =>
      channel.subscribe(status => {
        if (status === 'SUBSCRIBED') resolve();
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED')
          reject(new Error('Subscription failed'));
      }, 15000),
    );
    return { versions, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function hostedServiceKey(project: string, accessToken: string, transport: typeof fetch) {
  const ref = new URL(project).hostname.split('.')[0];
  const response = await transport(
    'https://api.supabase.com/v1/projects/' + ref + '/api-keys?reveal=true',
    {
      headers: { Authorization: 'Bearer ' + accessToken },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    },
  );
  assert.ok(response.ok);
  const keys: { type: string; name: string; api_key: string }[] = await response.json();
  return (
    keys.find(k => k.type === 'secret' && k.name === 'default')?.api_key ||
    keys.find(k => k.name === 'service_role')?.api_key
  );
}

export async function verifyHosted(
  env: NodeJS.ProcessEnv,
  transport = fetch,
  subscribe = listen,
  pause = (ms: number) => sleep(ms),
) {
  const {
    CMS_URL: url,
    CMS_TOKEN: token,
    SUPABASE_URL: project,
    SUPABASE_PUBLISHABLE_KEY: key,
  } = env;
  if (!url || !token)
    throw new Error('Set CMS_URL and CMS_TOKEN for a disposable hosted staging project');
  if (env.CMS_VERIFY_STAGING !== 'true')
    throw new Error('Set CMS_VERIFY_STAGING=true; this test creates retained staging content');
  const local =
    !!project && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(project) && !!env.CMS_LOCAL_SERVICE_KEY;
  const full = env.CMS_VERIFY_FULL === 'true';
  if (
    full &&
    (!project ||
      !key ||
      (!local &&
        (!/^https:\/\/[a-z]{20}\.supabase\.co$/.test(project) || !env.SUPABASE_ACCESS_TOKEN)) ||
      url !== project + '/functions/v1/supacms')
  )
    throw new Error('Full checks require matching project settings and SUPABASE_ACCESS_TOKEN');
  const client = new SupaCMS(url, token, transport),
    suffix = randomUUID().slice(0, 8),
    model = 'verify-' + suffix,
    entry = 'content-' + suffix,
    asset = 'asset-' + suffix;
  const write = (path: string, body: unknown) =>
    client.raw('post', path, { body, idempotencyKey: randomUUID() });
  const read = () => client.raw('get', '/v1/content/' + entry, { token: null });
  const download = () => client.raw('get', '/v1/content/assets/' + asset + '/url', { token: null });
  const bytes = 'supaCMS ' + suffix;
  console.log('Checking readiness and management access');
  const ready = await transport(url + '/ready', {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  assert.ok(ready.ok);
  assert.equal((await ready.json()).status, 'ready');
  await client.raw('get', '/v1/me');
  await assert.rejects(client.raw('get', '/v1/me', { token: null }), { status: 401 });
  await write('/v1/models', {
    id: model,
    schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        ...(full ? { file: { type: 'string', 'x-cms-asset': true } } : {}),
      },
      required: ['title'],
    },
  });
  if (full) {
    console.log('Checking Supabase Auth login, grant and revocation');
    const service = local
      ? env.CMS_LOCAL_SERVICE_KEY
      : await hostedServiceKey(project!, env.SUPABASE_ACCESS_TOKEN!, transport);
    assert.ok(service);
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          transport(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) }),
      },
    };
    const admin = createClient(project!, service, options).auth.admin;
    const credentials = {
      email: 'verify-' + randomUUID() + '@example.com',
      password: randomUUID() + '!Aa7',
    };
    const {
      data: { user },
    } = await admin.createUser({ ...credentials, email_confirm: true });
    assert.ok(user);
    const identity = 'reader-' + suffix;
    try {
      const {
        data: { session },
      } = await createClient(project!, key!, options).auth.signInWithPassword(credentials);
      assert.ok(session);
      const me = () => client.raw('get', '/v1/me', { token: session.access_token });
      await assert.rejects(me(), { status: 401 });
      await write('/v1/identities', {
        id: identity,
        subject: user.id,
        scopes: ['content:read'],
        models: [model],
      });
      try {
        assert.equal((await me()).id, identity);
      } finally {
        await client.raw('delete', '/v1/credentials/' + identity, { idempotencyKey: randomUUID() });
      }
      await assert.rejects(me(), { status: 401 });
    } finally {
      assert.ok(!(await admin.deleteUser(user.id)).error, 'Test user cleanup failed');
    }
    console.log('Checking signed upload and draft privacy');
    await write('/v1/assets', { id: asset, size: bytes.length, mime_type: 'text/plain' });
    const upload = await write('/v1/assets/' + asset + '/upload-url', {});
    const storage = createClient(project!, key!, options).storage.from('cms-assets');
    assert.ok(
      !(
        await storage.uploadToSignedUrl(upload.path, upload.token, Buffer.from(bytes), {
          contentType: 'text/plain',
        })
      ).error,
    );
    assert.equal((await write('/v1/assets/' + asset + '/finalize', {})).state, 'ready');
    await assert.rejects(write('/v1/assets/' + asset + '/upload-url', {}), { status: 409 });
    assert.ok((await storage.download(upload.path)).error);
  }
  const data = (title: string) => ({ title, ...(full ? { file: asset } : {}) });
  await write('/v1/entries', { id: entry, model, data: data('Initial') });
  await assert.rejects(read(), { status: 404 });
  if (full) await assert.rejects(download(), { status: 404 });
  console.log('Checking eight concurrent edits');
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      client.raw('put', '/v1/entries/{id}', {
        path: { id: entry },
        body: { expected_revision: 1, data: data('Concurrent ' + i) },
        idempotencyKey: randomUUID(),
      }),
    ),
  );
  assert.equal(
    results.filter(r => r.status === 'fulfilled').length,
    1,
    'Exactly one concurrent revision must win',
  );
  for (const result of results)
    if (result.status === 'rejected') assert.equal(result.reason.status, 409);
  assert.equal((await client.raw('get', '/v1/entries/{id}', { path: { id: entry } })).revision, 2);
  if (full) {
    console.log('Waiting for scheduled publication via cron');
    const stream = await subscribe(project!, key!);
    try {
      const release = 'release-' + suffix;
      await write('/v1/releases', {
        id: release,
        entries: [{ entry, revision: 2, expected_published_revision: null }],
      });
      await write('/v1/releases/' + release + '/schedule', {
        scheduled_for: new Date(Date.now() + 10000).toISOString(),
        expected_version: 0,
      });
      await assert.rejects(read(), { status: 404 });
      for (let i = 0; i < 30; i++) {
        await pause(5000);
        try {
          await read();
          break;
        } catch (error) {
          if ((error as { status: number }).status !== 404) throw error;
        }
      }
      assert.equal((await read()).revision, 2, 'Scheduled release did not publish');
      console.log('Checking Realtime version');
      const { version } = await client.raw('get', '/v1/content-version', { token: null });
      for (let i = 0; i < 10 && !stream.versions.has(version); i++) await pause(500);
      assert.ok(stream.versions.has(version), 'Missing Realtime delivery version');
    } finally {
      await stream.close();
    }
    const signed = new URL((await download()).url);
    // Local Edge uses the Docker network name for Storage URLs.
    if (local && signed.origin === 'http://kong:8000') signed.host = new URL(project!).host;
    assert.ok(signed.origin === project);
    const file = await transport(signed, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.ok(file.ok && (await file.text()) === bytes);
  } else
    await write('/v1/entries/' + entry + '/publish', {
      revision: 2,
      expected_published_revision: null,
    });
  const timings = await Promise.all(
    Array.from({ length: 20 }, async () => {
      const start = performance.now();
      const result = await read();
      assert.equal(result.revision, 2);
      return performance.now() - start;
    }),
  );
  timings.sort((a, b) => a - b);
  return {
    verified: full
      ? 'Auth, Storage, scheduling, Realtime, contention and published reads'
      : 'contention and published reads',
    requests: 20,
    p95_ms: Math.round(timings[18]),
    retained_entry: entry,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { env: { type: 'string' }, full: { type: 'boolean' } } });
  const settings = values.env ? parseEnv(readFileSync(values.env, 'utf8')) : process.env;
  verifyHosted({
    ...settings,
    SUPABASE_ACCESS_TOKEN: process.env.SUPABASE_ACCESS_TOKEN,
    CMS_VERIFY_STAGING: process.env.CMS_VERIFY_STAGING,
    CMS_VERIFY_FULL: values.full ? 'true' : process.env.CMS_VERIFY_FULL,
  })
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => {
      console.error(
        'Hosted verification failed. Check staging consent, configuration and the last step.',
        error.status ?? error.code ?? '',
      );
      process.exitCode = 1;
    });
}
