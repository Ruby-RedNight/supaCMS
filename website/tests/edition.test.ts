import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  editionWebsite,
  publication,
  sampleStories,
  deck,
} from '../lib/edition.ts';
import { slideshowData } from '../lib/slideshow.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
void test('the release has Studio docs, resolvable stories and a working presentation', () => {
  const site = editionWebsite();
  assert.ok(
    site.guides
      .find((g) => g.slug === 'studio')
      ?.body.includes('npm run preview'),
  );
  assert.ok(site.guides.every((g) => g.body && g.title));
  assert.ok(site.features.every((f) => f.body && f.route));
  assert.equal(publication.collections.length, 1);
  assert.equal(
    sampleStories({ author: publication.authors[0].entry_id }).total,
    3,
  );
  assert.equal(sampleStories({ q: 'impossibletextstring' }).total, 0);
  assert.equal(slideshowData(deck.data).slides.length, 3);
});
void test('all downloads match the release checksums and API reference', () => {
  for (const line of readFileSync('public/downloads/SHA256SUMS', 'utf8')
    .trim()
    .split('\n')) {
    const [hash, file] = line.split('  ');
    assert.equal(
      createHash('sha256')
        .update(readFileSync('public/downloads/' + file))
        .digest('hex'),
      hash,
      file,
    );
  }
  assert.deepEqual(
    readFileSync('public/openapi.json'),
    readFileSync('public/downloads/openapi.json'),
  );
});
