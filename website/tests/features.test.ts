import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { features } from '../lib/features.ts';
import {
  articlePath,
  resolveContentLink,
  validText,
} from '../lib/content-links.ts';
const spec = JSON.parse(
  readFileSync(new URL('../public/openapi.json', import.meta.url), 'utf8'),
);
void test('every advertised API capability has an exported endpoint', () => {
  assert.equal(features.length, 12);
  for (const feature of features)
    for (const endpoint of feature.endpoints)
      assert.ok(spec.paths[endpoint], endpoint);
});
void test('internal content links follow routes rather than entry IDs or stale slugs', () => {
  const records = [
    { entry_id: 'stable', data: { slug: 'old', route: '/demo/new' } },
  ];
  assert.equal(
    resolveContentLink(
      { _type: 'link', kind: 'internal', entry: 'stable' },
      records,
    ),
    '/demo/new',
  );
  assert.equal(
    resolveContentLink(
      { _type: 'link', kind: 'internal', entry: 'missing' },
      records,
    ),
    null,
  );
});
for (const href of [
  'javascript:alert(1)',
  'data:text/html,test',
  'https://user:pass@example.com',
])
  void test(`content renderer rejects unsafe links: ${href}`, () =>
    assert.equal(
      resolveContentLink({ _type: 'link', kind: 'external', href }, []),
      null,
    ));
void test('rich text validates annotations before rendering', () => {
  assert.equal(
    validText([
      {
        _type: 'block',
        _key: 'b',
        children: [
          { _type: 'span', _key: 's', text: 'Link', marks: ['unknown'] },
        ],
        markDefs: [],
      },
    ]),
    false,
  );
});

void test('article routes follow the same CMS route used by internal links', () => {
  assert.equal(articlePath({ slug: 'old', route: '/demo/new' }), '/demo/new');
});
