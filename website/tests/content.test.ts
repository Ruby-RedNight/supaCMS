import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  readPublication,
  validateBlock,
  displayDate,
} from '../lib/content-model.ts';
type ArticleFixture = {
  model_id: 'journal-article';
  revision: number;
  data: {
    body: { blocks: unknown[] };
    slug: string;
    author: string;
    date: string;
    read_minutes: number;
  };
};
type Fixture = {
  generated_at?: string;
  records: Array<
    | ArticleFixture
    | { model_id: 'journal-site'; data: { featured: string } }
    | { model_id: 'journal-author'; data: unknown }
  >;
};
const snapshot: Fixture = JSON.parse(
  readFileSync(new URL('../content/published.json', import.meta.url), 'utf8'),
);
function changed(fn: (copy: Fixture) => void) {
  const copy = structuredClone(snapshot);
  fn(copy);
  return copy;
}
const article = (copy: Fixture) =>
  copy.records.find((r) => r.model_id === 'journal-article')!;
void test('published CMS snapshot resolves the home, all articles and shared author', () => {
  const p = readPublication(snapshot);
  assert.equal(p.articles.length, 3);
  assert.equal(p.authors.length, 1);
  assert.equal(p.recordCount, 5);
  assert.ok(p.articles.some((a) => a.entry_id === p.home.data.featured));
});
void test('publication rejects duplicate CMS IDs', () =>
  assert.throws(() =>
    readPublication(changed((c) => c.records.push(c.records[0]))),
  ));
void test('publication rejects unresolvable authors', () =>
  assert.throws(() =>
    readPublication(changed((c) => (article(c).data.author = 'missing'))),
  ));
void test('publication rejects unavailable featured content', () =>
  assert.throws(() =>
    readPublication(
      changed(
        (c) =>
          (c.records.find((r) => r.model_id === 'journal-site')!.data.featured =
            'missing'),
      ),
    ),
  ));
void test('publication rejects duplicate article routes', () =>
  assert.throws(() =>
    readPublication(
      changed((c) => {
        const a = c.records.filter((r) => r.model_id === 'journal-article');
        a[1].data.slug = a[0].data.slug;
      }),
    ),
  ));
for (const slug of ['../admin', 'a/b', '<script>', 'with space', ''])
  void test(`publication rejects unsafe article slug ${JSON.stringify(slug)}`, () =>
    assert.throws(() =>
      readPublication(changed((c) => (article(c).data.slug = slug))),
    ));
void test('publication rejects invalid revision numbers', () =>
  assert.throws(() =>
    readPublication(changed((c) => (article(c).revision = 0))),
  ));
void test('publication rejects unknown content blocks', () =>
  assert.throws(() =>
    readPublication(
      changed((c) =>
        article(c).data.body.blocks.push({
          type: 'raw-html',
          html: '<script>bad</script>',
        }),
      ),
    ),
  ));
void test('publication rejects empty articles', () =>
  assert.throws(() =>
    readPublication(changed((c) => (article(c).data.body.blocks = []))),
  ));
void test('publication rejects missing export timestamp', () =>
  assert.throws(() => readPublication(changed((c) => delete c.generated_at))));
void test('publication rejects malformed dates and reading times', () => {
  assert.throws(() =>
    readPublication(changed((c) => (article(c).data.date = 'not-a-date'))),
  );
  assert.throws(() =>
    readPublication(changed((c) => (article(c).data.read_minutes = -1))),
  );
});
for (const block of [
  { type: 'paragraph', text: 'A paragraph' },
  { type: 'heading', text: 'A heading' },
  { type: 'quote', text: 'An idea', attribution: 'Editor' },
  { type: 'callout', title: 'Note', text: 'A detail' },
  { type: 'flow', steps: ['Draft', 'Publish'] },
])
  void test(`renderer accepts the structured ${block.type} block`, () =>
    assert.ok(validateBlock(block)));
for (const block of [
  null,
  { type: 'quote', text: 'Missing attribution' },
  { type: 'callout', text: 'Missing title' },
  { type: 'flow', steps: ['Only one'] },
  { type: 'paragraph', text: 42 },
])
  void test(`renderer rejects malformed block ${JSON.stringify(block)}`, () =>
    assert.equal(validateBlock(block), false));
void test('editorial dates are stable across server timezones', () =>
  assert.equal(displayDate('2026-09-07'), 'September 7, 2026'));
void test('bootstrap articles have stable IDs and published revisions', () => {
  for (const entry of readPublication(snapshot).articles) {
    assert.match(entry.entry_id, /^[a-zA-Z0-9_-]+$/);
    assert.ok(entry.revision > 0);
  }
});
void test('editorial seed feature references resolve to complete backing pages', () => {
  const seed: {
    entries: Array<{
      id: string;
      data: {
        features?: string[];
        body?: string;
        route?: string;
        guide?: string;
      };
    }>;
  } = JSON.parse(
    readFileSync(
      new URL('../content/editorial-seed.json', import.meta.url),
      'utf8',
    ),
  );
  const home = seed.entries.find((e) => e.id === 'site-home');
  assert.ok(home?.data.features);
  for (const id of home.data.features) {
    const entry = seed.entries.find((e) => e.id === id);
    assert.ok(entry?.data.body && entry.data.route && entry.data.guide);
    assert.ok(entry.data.body.length > 400);
    assert.ok(entry.data.route.startsWith('/features/'));
    assert.ok(seed.entries.some((e) => e.id === entry.data.guide));
  }
});
