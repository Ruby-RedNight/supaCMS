import assert from 'node:assert/strict';
const base = process.env.FIELDNOTES_URL ?? 'http://localhost:3000';
const get = async (path) => {
  const r = await fetch(base + path, { signal: AbortSignal.timeout(30000) });
  assert.equal(r.status, 200, path);
  return r.text();
};
const home = await get('/demo');
for (const label of [
  'Behind the story',
  'Reader view',
  'Draft preview',
  'Save draft',
  'View data',
  'Reading paths',
])
  assert.ok(home.includes(label), label);
if (home.includes('Sample edition')) {
  const snapshot = JSON.parse(await get('/content/published.json'));
  const edition = snapshot.records.find(
    (row) => row.model_id === 'journal-site',
  );
  const feature = snapshot.records.find(
    (row) => row.entry_id === edition.data.featured,
  );
  assert.ok(home.includes(feature.data.title));
  assert.ok((await get(feature.data.route)).includes('Inspect story data'));
  await get('/demo/library');
  await get('/demo/authors/' + feature.data.author);
  const path = home.match(/href="(\/demo\/collections\/[a-z0-9-]+)"/)?.[1];
  assert.ok(path, 'reading path link');
  await get(path);
  const original = JSON.parse(
    await get('/content/' + feature.entry_id + '.json'),
  );
  assert.equal(original.revision, feature.revision);
  console.log(
    'Sample Fieldnotes cover, record, archive, author and reading path passed.',
  );
} else {
  for (const path of [
    '/demo/library',
    '/demo/authors/fieldnotes-engineering',
    '/demo/authors/fieldnotes-editors',
    '/demo/collections/fieldnotes-start-here',
    '/demo/collections/fieldnotes-for-builders',
    '/demo/links-that-survive-a-redesign',
    '/demo/ask-for-the-content-you-need',
    '/demo/a-publish-button-is-a-promise',
  ])
    await get(path);
  const filtered = await get('/demo/library?category=Engineering');
  assert.ok(filtered.includes('Ask for the content you need.'));
  assert.ok(!filtered.includes('A publish button is a promise.'));
  const empty = await get('/demo/library?q=zzzzunfindableword');
  assert.ok(empty.includes('No stories match yet.'));
  const searched = await get('/demo/library?q=reference&category=Architecture');
  assert.ok(searched.includes('Links that survive a redesign.'));
  const contributor = await get('/demo/authors/fieldnotes-engineering');
  assert.ok(contributor.includes('Links that survive a redesign.'));
  assert.ok(!contributor.includes('A publish button is a promise.'));
  const missing = await fetch(base + '/demo/collections/missing');
  assert.equal(missing.status, 404);
  console.log(
    'Fieldnotes HTTP checks passed: archive search/topics/empty state, contributor references, collection routes, structured articles, and missing collection 404.',
  );
}
