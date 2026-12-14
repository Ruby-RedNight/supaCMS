import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldSource, fieldAttributes, studioLink } from '../dist/preview-dock.js';

test('Studio links preserve field identity and encode special characters', () => {
  const source = fieldSource('article', 'a/b~c & d');
  assert.deepEqual(fieldAttributes(source), {
    'data-cms-entry': 'article',
    'data-cms-field': '/a~1b~0c & d',
  });
  const link = new URL(studioLink('https://cms.example/app/', source));
  assert.equal(link.pathname, '/app/');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(link.hash.slice(1))), source);
  for (const bad of [
    'javascript:alert(1)',
    'https://a:b@example.org',
    'https://example.org/?token=x',
  ]) {
    assert.throws(() => studioLink(bad, source));
  }
});
