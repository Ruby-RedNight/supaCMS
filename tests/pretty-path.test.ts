import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { connect, migrate } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { SupaCMS } from '../src/sdk.js';

test('automatic URLs are stable, collision-safe and resolved under normal delivery rules', async t => {
  const db = await connect();
  t.after(() => db.close());
  await migrate(db);
  const app = createApp(db);
  const cms = new SupaCMS(
    'http://cms',
    await issueToken(db, 'admin', ['admin']),
    async (url, init) => app.request(String(url), init),
  );
  const write = (path: string, body: unknown, method = 'post') =>
    cms.raw(method, '/v1/' + path, { body, idempotencyKey: randomUUID() });
  const schema = {
    type: 'object',
    additionalProperties: false,
    properties: { heading: { type: 'string' }, path: { type: 'string', 'x-cms-path': true } },
  };
  await write('models', { id: 'field_notes', ui: { title_field: 'heading' }, schema });
  const create = (id: string, heading: string) =>
    write('entries', { model: 'field_notes', id, data: { heading } });
  const publish = (revision: number) =>
    write('entries/first/publish', { revision, expected_published_revision: revision - 1 || null });
  const content = cms.content();
  const draft = await create('first', 'Café & Crème!');
  assert.equal(draft.url, '/field-notes/cafe-creme');
  assert.deepEqual(draft.data, { heading: 'Café & Crème!' });
  await assert.rejects(content.resolve(draft.url), { status: 404 });
  assert.equal((await create('second', 'Cafe creme')).url, draft.url + '-2');
  assert.equal((await create('third', '東京')).url, '/field-notes/' + encodeURIComponent('東京'));
  assert.equal((await create('no-title', '...')).url, '/field-notes/no-title');
  await publish(1);
  assert.equal((await content.resolve(draft.url)).entry.id, 'first');
  await write('entries/first', { expected_revision: 1, data: { heading: 'New headline' } }, 'put');
  await publish(2);
  assert.equal((await content.get('first')).url, draft.url);
  await write(
    'entries/first',
    { expected_revision: 2, data: { heading: 'New headline', path: '/custom' } },
    'put',
  );
  await publish(3);
  const moved = await content.resolve(draft.url);
  assert.equal(moved.path, '/custom');
  assert.equal(moved.redirect, true);
  assert.equal((await create('fourth', 'Cafe creme')).url, draft.url + '-3');
  await write('models', { id: 'internal', delivery: 'private', schema });
  const hidden = await write('entries', {
    model: 'internal',
    id: 'secret',
    data: { heading: 'Confidential' },
  });
  assert.equal(hidden.url, null);
});
