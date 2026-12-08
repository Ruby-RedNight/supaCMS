import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { connect, migrate } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { createApp } from '../src/app.js';

// Execute the distributed request bodies, rather than maintaining a second example.
test('portable composition recipe: drafts, keyed sections, references, route moves and frozen publication', async () => {
  const fixture = JSON.parse(await readFile(new URL('../agent-kit/skills/supacms-model-content/assets/composition.json', import.meta.url), 'utf8'));
  const db = await connect(); // Explicitly ephemeral; never consumes DATABASE_URL.
  try {
    await migrate(db);
    const admin = await issueToken(db, 'recipe-admin', ['admin']);
    const writer = await issueToken(db, 'recipe-writer', ['content:read', 'content:write'], ['page']);
    const app = createApp(db, { rateLimit: 0 });
    async function call(path: string, body?: any, token: string | null = admin, status = 200) {
      const patch = path.endsWith('/patch');
      if (patch) path = path.slice(0, -'/patch'.length);
      const response = await app.request(path, {
        method: body === undefined ? 'GET' : patch ? 'PATCH' : 'POST',
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await response.json() as any;
      assert.equal(response.status, status, `${path}: ${JSON.stringify(result)}`);
      return result;
    }
    async function commit(proposal: any) {
      await call('/v1/changesets', proposal);
      assert.equal((await call(`/v1/changesets/${proposal.id}/review`)).valid, true);
      return call(`/v1/changesets/${proposal.id}/commit`, {});
    }
    async function publish(id: string, receipt: any, previous: Record<string, number> = {}) {
      await call('/v1/releases', { id, entries: receipt.entries.map((e: any) => ({ entry: e.entry, revision: e.revision, expected_published_revision: previous[e.entry] ?? null })) });
      assert.equal((await call(`/v1/releases/${id}/review`)).ready, true);
      await call(`/v1/releases/${id}/publish`, {});
    }
    for (const component of fixture.components) await call('/v1/components', component);
    for (const model of fixture.models) await call('/v1/models', model);
    const seeded = await commit(fixture.seed);
    await call('/v1/content/recipe-blog', undefined, null, 404);
    // A page cannot publish ahead of its new explicit targets.
    await call('/v1/entries/recipe-blog/publish', { revision: 1, expected_published_revision: null }, admin, 422);
    await publish('recipe-launch', seeded);
    const inserted = await commit(fixture.insert);
    assert.equal((await call('/v1/content/recipe-blog', undefined, null)).data.sections.length, 4);
    await call('/v1/entries/recipe-blog/publish', { revision: 2, expected_published_revision: 1 }, writer, 403);
    await publish('recipe-gallery', inserted, { 'recipe-blog': 1 });
    const reordered = await commit(fixture.reorder);
    const draft = await call('/v1/entries/recipe-blog');
    assert.deepEqual(draft.data.sections.map((s: any) => s._key), ['intro', 'articles', 'gallery', 'picks', 'notice']);
    assert.equal(draft.data.sections[2].slides[0].title, 'Our people');
    assert.equal((await call('/v1/content/recipe-blog', undefined, null)).data.sections[1].slides[0].title, 'Meet our team');
    await publish('recipe-reordered', reordered, { 'recipe-blog': 2 });
    await call('/v1/entries/recipe-blog/patch', { expected_revision: 2, operations: [{ op: 'set', path: '/title', value: 'Stale' }] }, admin, 409);
    await call('/v1/entries/recipe-blog/patch', { expected_revision: 3, operations: [{ op: 'insert', path: '/sections', value: { _key: 'bad', _type: 'unsupported' } }] }, admin, 422);
    await call('/v1/entries/recipe-blog/patch', { expected_revision: 3, operations: [{ op: 'set', path: '/sections/@gallery/slides/@team/link', value: { _type: 'link', kind: 'internal', entry: 'missing' } }] }, admin, 422);
    const changed = await commit(fixture.routeChange);
    await call('/v1/releases', { id: 'recipe-move', entries: changed.entries.map((e: any) => ({ entry: e.entry, revision: e.revision, expected_published_revision: 1 })) });
    await call('/v1/preview-targets', { id: 'recipe-preview', url: 'http://localhost:4311/preview' });
    const session = await call('/v1/preview-sessions', { target: 'recipe-preview', entry: 'recipe-about', release: 'recipe-move', mode: 'snapshot' });
    const code = new URL(session.launch_url).searchParams.get('code');
    const preview = (await call('/v1/preview-exchanges', { code }, null)).token;
    const publicBefore = await call('/v1/content/query', fixture.navigationQuery, null);
    assert.equal(publicBefore.links['recipe-nav']['/items/1/link'].href, '/about');
    const previewNav = await call('/v1/preview/query', fixture.navigationQuery, preview);
    assert.equal(previewNav.links['recipe-nav']['/items/1/link'].href, '/company');
    await call('/v1/releases/recipe-move/publish', {});
    const publicAfter = await call('/v1/content/query', fixture.navigationQuery, null);
    assert.equal(publicAfter.links['recipe-nav']['/items/1/link'].href, '/company');
    assert.equal(publicAfter.items[0].revision, 1); // Navigation needed no rewrite.
    const old = await call('/v1/content/resolve', { path: '/about' }, null);
    assert.equal(old.redirect, true);
    assert.equal(old.path, '/company');
    assert.equal((await call('/v1/content/query', fixture.latestQuery, null)).items[0].id, 'recipe-story');
    await call('/v1/entries/recipe-about/patch', { expected_revision: 2, operations: [{ op: 'set', path: '/route', value: '/team' }] });
    await call('/v1/entries/recipe-about/publish', { revision: 3, expected_published_revision: 2 });
    assert.equal((await call('/v1/preview/query', fixture.navigationQuery, preview)).links['recipe-nav']['/items/1/link'].href, '/company');
    assert.equal((await call('/v1/content/query', fixture.navigationQuery, null)).links['recipe-nav']['/items/1/link'].href, '/team');
  } finally {
    await db.close();
  }
});
