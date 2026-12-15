import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublication } from '../lib/fetch-content.mjs';
void test('content exporter follows public cursors, selects journal models, and sends no credentials', async () => {
  let calls = 0;
  const result = await fetchPublication(
    'https://cms.example',
    async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.ok(init);
      calls++;
      assert.equal(init.headers, undefined);
      assert.equal(init.redirect, 'error');
      assert.equal(url.pathname, '/v1/content');
      if (calls === 1)
        return Response.json({
          items: [
            { entry_id: 'a', model_id: 'journal-article' },
            { entry_id: 'other', model_id: 'unrelated' },
          ],
          next_cursor: 'a',
        });
      assert.equal(url.searchParams.get('after'), 'a');
      return Response.json({
        items: [{ entry_id: 'b', model_id: 'journal-author' }],
        next_cursor: null,
      });
    },
  );
  assert.deepEqual(
    result.records.map((r: { entry_id: string }) => r.entry_id),
    ['a', 'b'],
  );
  assert.equal(calls, 2);
});
void test('content exporter fails closed on API errors', async () => {
  await assert.rejects(
    fetchPublication(
      'https://cms.example',
      async () => new Response('unavailable', { status: 503 }),
    ),
    /503/,
  );
});
void test('content exporter rejects malformed pages', async () => {
  await assert.rejects(
    fetchPublication('https://cms.example', async () =>
      Response.json({ items: null, next_cursor: null }),
    ),
    /invalid content page/,
  );
});
void test('content exporter rejects looping pagination', async () => {
  await assert.rejects(
    fetchPublication('https://cms.example', async () =>
      Response.json({ items: [], next_cursor: 'repeat' }),
    ),
    /repeating/,
  );
});
void test('content exporter refuses embedded credentials', async () => {
  await assert.rejects(
    fetchPublication('https://secret@example.com', async () => {
      throw Error('Must not fetch');
    }),
    /without credentials/,
  );
});
void test('empty publication is returned for the renderer to reject', async () => {
  const result = await fetchPublication('https://cms.example', async () =>
    Response.json({ items: [], next_cursor: null }),
  );
  assert.equal(result.records.length, 0);
});
