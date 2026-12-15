import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { journalQuery } from '../lib/journal-query.ts';
import { readPublication, validateBlock } from '../lib/content-model.ts';
const seed = JSON.parse(
  readFileSync(new URL('../content/published.json', import.meta.url), 'utf8'),
);
test('archive search composes actual CMS search, filtering and ordering', () => {
  assert.deepEqual(
    journalQuery({ q: ' reference ', category: 'Architecture' }),
    {
      model: 'journal-article',
      limit: 6,
      order: [{ path: '/date', direction: 'desc' }],
      search: 'reference',
      where: { path: '/category', op: 'eq', value: 'Architecture' },
    },
  );
});
test('empty and unknown filters do not become API predicates', () => {
  const q = journalQuery({ q: '  ', category: 'unknown' });
  assert.ok(!('where' in q));
  assert.ok(!('search' in q));
});
test('contributor query uses stable author reference', () => {
  assert.deepEqual(journalQuery({ author: 'desk' }).where, {
    path: '/author',
    op: 'eq',
    value: 'desk',
  });
});
test('search and cursor sizes are bounded', () => {
  const q = journalQuery({ q: 'a'.repeat(300), after: 'x'.repeat(5001) });
  assert.equal(q.search?.length, 150);
  assert.ok(!('after' in q));
});
test('pagination keeps filters and returned cursor', () => {
  const q = journalQuery({
    q: 'API',
    category: 'Engineering',
    after: 'cursor',
  });
  assert.equal(q.after, 'cursor');
  assert.equal(q.search, 'API');
});
for (const block of [
  { type: 'code', language: 'json', caption: 'A query', code: '{}' },
  { type: 'comparison', title: 'Changes', before: 'Draft', after: 'Published' },
])
  test('structured ' + block.type + ' block validates', () =>
    assert.equal(validateBlock(block), true),
  );
for (const block of [
  { type: 'code', language: 'json', caption: '', code: '{}' },
  { type: 'code', language: 'json', caption: 'Code', code: 42 },
  { type: 'comparison', title: 'Changes', before: 'Draft', after: null },
])
  test('reject malformed ' + JSON.stringify(block), () =>
    assert.equal(validateBlock(block), false),
  );
function collection(ids: string[]) {
  const data = structuredClone(seed);
  data.records.push({
    entry_id: 'path',
    revision: 1,
    model_id: 'journal-collection',
    data: {
      title: 'Read this',
      description: 'An ordered path',
      route: '/demo/collections/path',
      articles: ids,
    },
  });
  return data;
}
test('reading paths preserve authored order', () => {
  const ids = seed.records
    .filter((r: any) => r.model_id === 'journal-article')
    .map((r: any) => r.entry_id)
    .reverse();
  assert.deepEqual(
    readPublication(collection(ids)).collections[0].data.articles,
    ids,
  );
});
for (const ids of [
  [],
  ['missing'],
  ['content-without-the-chrome', 'content-without-the-chrome'],
])
  test('reject invalid collection references ' + JSON.stringify(ids), () =>
    assert.throws(() => readPublication(collection(ids)), /collection/),
  );
