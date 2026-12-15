import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const site = process.env.SLIDESHOW_SITE_URL ?? 'http://localhost:3000';
const fetchSite = (p, o) =>
  fetch(site + p, { ...o, signal: AbortSignal.timeout(30000) });
async function workspace() {
  const r = await fetchSite('/api/playground/session', { method: 'POST' });
  assert.equal(r.status, 200);
  const d = await r.json();
  return { ...d, cookie: r.headers.get('set-cookie').split(';')[0] };
}
const a = await workspace(),
  b = await workspace();
async function call(method, path, body, cookie = a.cookie) {
  const r = await fetchSite('/api/demo', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, path, body, idempotency_key: randomUUID() }),
  });
  return { status: r.status, data: await r.json() };
}
const source = (await call('GET', '/v1/content/agent-slideshow')).data;
const data = structuredClone(source.data);
data.slides[0].title = 'A real agent-driven presentation';
const proposal = 'slides-' + randomUUID();
assert.equal(
  (await call('GET', '/v1/agent/context')).data.models.some(
    (m) => m.id === 'slideshow',
  ),
  true,
);
const contract = (await call('GET', '/v1/models/slideshow/contract')).data;
assert.equal(
  contract.input_schema.properties.data.properties.slides['x-cms-keyed'],
  true,
);
assert.equal(
  (
    await call('POST', '/v1/changesets', {
      id: proposal,
      operations: [
        { action: 'entry.create', entry: a.entry, model: 'slideshow', data },
      ],
    })
  ).status,
  200,
);
const review = (await call('GET', '/v1/changesets/' + proposal + '/review'))
  .data;
assert.equal(review.valid, true);
assert.equal(review.next.action, 'commit_drafts');
assert.equal((await call('GET', '/v1/entries/' + a.entry)).status, 404);
assert.equal(
  (
    await call(
      'GET',
      '/v1/changesets/' + proposal + '/review',
      undefined,
      b.cookie,
    )
  ).status,
  403,
);
assert.equal(
  (await call('POST', '/v1/changesets/' + proposal + '/commit', {})).status,
  200,
);
assert.equal((await call('GET', '/v1/content/' + a.entry)).status, 404);
const draft = (await call('GET', '/v1/entries/' + a.entry)).data;
assert.equal(draft.data.slides[0].title, data.slides[0].title);
assert.equal(
  (
    await call('POST', '/v1/entries/' + a.entry + '/publish', {
      revision: draft.revision,
      expected_published_revision: null,
    })
  ).status,
  200,
);
assert.equal(
  (await call('GET', '/v1/content/' + a.entry)).data.data.slides[0].title,
  data.slides[0].title,
);
assert.equal(
  (await call('GET', '/v1/content/agent-slideshow')).data.revision,
  source.revision,
);
for (const path of [
  '/demo/slideshow',
  '/docs/content-types',
  '/docs/agents',
  '/llms-full.txt',
  '/reference',
]) {
  const r = await fetchSite(path);
  assert.equal(r.status, 200, path);
}
console.log(
  'Live slideshow verified: discover type, propose, review, isolate, commit, preview draft, publish and read back. Shared example unchanged. Retained entry: ' +
    a.entry,
);
// Exercise a second revision: content and ordering evolve while public delivery stays pinned.
const changed = structuredClone(data);
changed.slides.reverse();
changed.slides[0].title = 'Second revision, reordered';
const edited = await call('PUT', '/v1/entries/' + a.entry, {
  expected_revision: draft.revision,
  data: changed,
});
assert.equal(edited.status, 200);
assert.equal(edited.data.revision, draft.revision + 1);
assert.equal(
  (await call('GET', '/v1/content/' + a.entry)).data.revision,
  draft.revision,
);
const before = await fetchSite('/demo/presentations/' + a.entry);
assert.equal(before.status, 200);
assert.ok(!(await before.text()).includes('Second revision, reordered'));
assert.equal(
  (
    await call('POST', '/v1/entries/' + a.entry + '/publish', {
      revision: edited.data.revision,
      expected_published_revision: draft.revision,
    })
  ).status,
  200,
);
const rendered = await fetchSite('/demo/presentations/' + a.entry);
assert.equal(rendered.status, 200);
assert.ok((await rendered.text()).includes('Second revision, reordered'));
assert.equal(
  (await fetchSite('/demo/presentations/fieldnotes-home')).status,
  404,
);
console.log(
  'Second revision and separate public renderer verified; draft edits did not leak.',
);
