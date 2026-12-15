import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestCMS } from '../lib/cms-client.ts';
void test('CMS transport makes an uncached authenticated request to the configured origin', async () => {
  await requestCMS(
    { url: 'https://cms.example', key: 'gateway' },
    '/v1/content/query',
    {
      method: 'POST',
      body: { model: 'article' },
      token: 'scoped',
      idempotencyKey: 'once',
    },
    async (url, init) => {
      assert.equal(
        url instanceof Request ? url.url : url.toString(),
        'https://cms.example/v1/content/query',
      );
      assert.equal(init?.redirect, 'manual');
      assert.equal(init?.cache, 'no-store');
      const h = new Headers(init?.headers);
      assert.equal(h.get('X-Dogfood-Key'), 'gateway');
      assert.equal(h.get('Authorization'), 'Bearer scoped');
      assert.equal(h.get('Idempotency-Key'), 'once');
      assert.equal(init?.body, '{"model":"article"}');
      return Response.json({ items: [] });
    },
  );
});
for (const path of [
  'https://evil.test',
  '//evil.test/v1/',
  '/v1/../admin',
  '/v1/%2e%2e/admin',
  '/v1/content?next=foo',
  '/v1/content#x',
  '/v1/\\evil',
  '/_private',
])
  void test('rejects unsafe API path ' + path, async () => {
    await assert.rejects(
      requestCMS(
        { url: 'https://cms.example', key: 'secret' },
        path,
        {},
        async () => {
          assert.fail('must not fetch');
        },
      ),
    );
  });
void test('does not silently serve stored content on API failure', async () => {
  await assert.rejects(
    requestCMS({ url: 'https://cms.example' }, '/v1/content', {}, async () => {
      throw Error('offline');
    }),
    /offline/,
  );
});
void test('does not follow redirects carrying gateway credentials', async () => {
  await assert.rejects(
    requestCMS(
      { url: 'https://cms.example', key: 'secret' },
      '/v1/content',
      {},
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.test' },
        }),
    ),
    /redirects/,
  );
});
void test('requires configured CMS origin', async () => {
  await assert.rejects(
    requestCMS({ url: '' }, '/v1/content'),
    /not configured/,
  );
});
void test('public requests carry no management bearer', async () => {
  await requestCMS(
    { url: 'https://cms.example' },
    '/v1/content',
    {},
    async (_, init) => {
      assert.equal(new Headers(init?.headers).has('Authorization'), false);
      return Response.json({ items: [] });
    },
  );
});
void test('preserves actual API errors', async () => {
  const r = await requestCMS(
    { url: 'https://cms.example' },
    '/v1/content/missing',
    {},
    async () =>
      Response.json({ error: { code: 'not_found' } }, { status: 404 }),
  );
  assert.equal(r.status, 404);
});
