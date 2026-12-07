import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { connect, migrate, type Database, type Sql } from '../src/db.js';
import { issueToken, type Principal } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { currentDeliveryVersion, save } from '../src/content.js';
import { ApiError } from '../src/errors.js';
import { processExpiration, unpublishRelease } from '../src/expiration.js';
import { expandEntries, queryContent, readEntriesBatch, resolveRoute } from '../src/query.js';
import { drainSchedules } from '../src/scheduling.js';
import { validateChanges } from '../src/workflows.js';

let db: Database;
let app: ReturnType<typeof createApp>;
let adminToken: string;
let seq = 0;

async function req(
  method: string,
  path: string,
  body?: unknown,
  token: string | null = adminToken,
) {
  const response = await app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined
        ? {}
        : {
            'Content-Type': 'application/json',
            'Idempotency-Key': `hardening-${++seq}-${randomUUID()}`,
          }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as any };
}

async function ok(
  method: string,
  path: string,
  body?: unknown,
  token: string | null = adminToken,
) {
  const result = await req(method, path, body, token);
  assert.equal(
    result.status,
    200,
    `${method} ${path} failed (${result.status}): ${JSON.stringify(result.body)}`,
  );
  return result.body;
}

async function publishEntries(releaseId: string, entries: Array<{ entry: string; revision: number; expected_published_revision: number | null }>) {
  await ok('POST', '/v1/releases', { id: releaseId, entries });
  await ok('POST', `/v1/releases/${releaseId}/publish`, {});
}

before(async () => {
  db = await connect();
  await migrate(db);
  adminToken = await issueToken(db, 'admin', ['admin']);
  app = createApp(db);

  await ok('POST', '/v1/preview-targets', {
    id: 'site',
    url: 'https://preview.example.com/launch',
  });

  await ok('POST', '/v1/models', {
    id: 'author',
    schema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        slug: { type: 'string', 'x-cms-path': true },
      },
      additionalProperties: false,
    },
  });

  await ok('POST', '/v1/models', {
    id: 'article',
    schema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        slug: { type: 'string', 'x-cms-path': true },
        secret_code: { type: 'string', minLength: 5 },
        author: { type: 'string', 'x-cms-reference': 'author' },
        related: { 'x-cms-link': true },
      },
      additionalProperties: false,
    },
  });
});

after(async () => {
  await db.close();
});

test('pg.Pool readTransaction uses REPEATABLE READ READ ONLY and ROLLBACK failure preserves original error and destroys client', async () => {
  const origConnect = pg.Pool.prototype.connect;
  const origEnd = pg.Pool.prototype.end;

  const executedSql: string[] = [];
  const releasedFlags: Array<boolean | undefined> = [];
  let failRollback = false;

  (pg.Pool.prototype as any).connect = async function () {
    return {
      async query(sql: string) {
        executedSql.push(sql);
        if (sql === 'ROLLBACK' && failRollback) {
          throw new Error('rollback_connection_lost');
        }
        return { rows: [] };
      },
      release(destroy?: boolean) {
        releasedFlags.push(destroy);
      },
    };
  };
  (pg.Pool.prototype as any).end = async function () {};

  try {
    const pgDb = await connect('postgres://user:pass@127.0.0.1:5432/supacms_test');
    try {
      const value = await pgDb.readTransaction!(async tx => {
        await tx.query('SELECT 1');
        return 'ok';
      });
      assert.equal(value, 'ok');
      assert.equal(executedSql[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      assert.equal(executedSql[1], "SET LOCAL statement_timeout='10s'");
      assert.equal(executedSql[2], 'SELECT 1');
      assert.equal(executedSql[3], 'COMMIT');
      assert.deepEqual(releasedFlags, [false]);

      // When ROLLBACK fails, original error must propagate and client must be destroyed (release(true))
      executedSql.length = 0;
      releasedFlags.length = 0;
      failRollback = true;
      const originalError = new Error('original_query_failure');
      await assert.rejects(
        () =>
          pgDb.transaction(async () => {
            throw originalError;
          }),
        err => err === originalError,
      );
      assert.ok(executedSql.includes('ROLLBACK'));
      assert.deepEqual(releasedFlags, [true]);

      // Same protection inside readTransaction
      executedSql.length = 0;
      releasedFlags.length = 0;
      const readError = new Error('original_read_failure');
      await assert.rejects(
        () =>
          pgDb.readTransaction!(async () => {
            throw readError;
          }),
        err => err === readError,
      );
      assert.ok(executedSql.includes('ROLLBACK'));
      assert.deepEqual(releasedFlags, [true]);
    } finally {
      await pgDb.close();
    }
  } finally {
    pg.Pool.prototype.connect = origConnect;
    pg.Pool.prototype.end = origEnd;
  }
});

test('unpublishRelease rejects a staged release with 409 release_not_published without unpublishing entries published by another release', async () => {
  await ok('POST', '/v1/entries', {
    id: 'staged-guard-entry',
    model: 'article',
    data: { title: 'Published by R1' },
  });
  await publishEntries('rel-published-r1', [
    { entry: 'staged-guard-entry', revision: 1, expected_published_revision: null },
  ]);

  // Stage a second release targeting the same entry@1, but NEVER publish it
  await ok('POST', '/v1/releases', {
    id: 'rel-staged-never-pub',
    entries: [{ entry: 'staged-guard-entry', revision: 1, expected_published_revision: 1 }],
  });

  // Attempting to unpublish the staged release must fail with 409 release_not_published
  const res = await req('POST', '/v1/releases/rel-staged-never-pub/unpublish', {});
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'release_not_published');

  // Direct call also throws 409 release_not_published
  await db.transaction(async tx => {
    await assert.rejects(
      () => unpublishRelease(tx, 'rel-staged-never-pub', 'admin'),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'release_not_published',
    );
  });

  // Entry published by rel-published-r1 MUST remain published!
  const live = await ok('GET', '/v1/content/staged-guard-entry', undefined, null);
  assert.equal(live.revision, 1);
  assert.equal(live.data.title, 'Published by R1');
});

test('transient expiration failure audits release.expiration.retry and subsequent success clears last_error', async () => {
  await ok('POST', '/v1/entries', {
    id: 'exp-retry-entry',
    model: 'article',
    data: { title: 'Expiring' },
  });
  await publishEntries('rel-exp-retry', [
    { entry: 'exp-retry-entry', revision: 1, expected_published_revision: null },
  ]);

  const future = new Date(Date.now() + 60_000).toISOString();
  await ok('POST', '/v1/releases/rel-exp-retry/expiration', {
    scheduled_for: future,
    expected_version: 0,
  });
  await db.query(
    "UPDATE cms.release_expirations SET scheduled_for=now()-interval '1 minute', next_attempt_at=now()-interval '1 minute' WHERE release_id='rel-exp-retry'",
  );

  // Inject a transient non-ApiError DB error during unpublish inside processExpiration
  let failOnce = true;
  const flakyDb: Database = {
    query: (q, p) => db.query(q, p),
    exec: q => db.exec(q),
    close: () => db.close(),
    transaction: fn =>
      db.transaction(tx =>
        fn({
          exec: q => tx.exec(q),
          query: async (q, p) => {
            if (failOnce && q.includes('UPDATE cms.entries SET published_revision=NULL')) {
              failOnce = false;
              throw new Error('transient_io_hiccup');
            }
            return tx.query(q, p);
          },
        }),
      ),
  };

  const firstAttempt = await processExpiration(flakyDb);
  assert.ok(firstAttempt);
  assert.equal(firstAttempt.status, 'scheduled');
  assert.equal(firstAttempt.attempts, 1);
  assert.equal(firstAttempt.last_error.code, 'expiration_error');

  // Audit must record release.expiration.retry and NOT release.expiration.failed
  const audits = (
    await db.query(
      "SELECT action FROM cms.audit WHERE resource='rel-exp-retry' AND action LIKE 'release.expiration.%' ORDER BY id",
    )
  ).rows.map(r => r.action);
  assert.ok(audits.includes('release.expiration.retry'), `Expected retry audit, got ${JSON.stringify(audits)}`);
  assert.ok(!audits.includes('release.expiration.failed'), `Should not emit failed audit on transient retry: ${JSON.stringify(audits)}`);

  // Make next_attempt_at due again and succeed
  await db.query(
    "UPDATE cms.release_expirations SET next_attempt_at=now()-interval '1 second' WHERE release_id='rel-exp-retry'",
  );
  const secondAttempt = await processExpiration(db);
  assert.ok(secondAttempt);
  assert.equal(secondAttempt.status, 'unpublished');
  assert.equal(secondAttempt.attempts, 2);
  assert.equal(secondAttempt.last_error, null);
});

test('expandEntries with depth=0 skips fetching reference targets and only fetches link targets', async () => {
  await ok('POST', '/v1/entries', {
    id: 'exp-author-ref',
    model: 'author',
    data: { name: 'Ref Author', slug: '/authors/ref' },
  });
  await ok('POST', '/v1/entries', {
    id: 'exp-author-link',
    model: 'author',
    data: { name: 'Link Author', slug: '/authors/link' },
  });
  await ok('POST', '/v1/entries', {
    id: 'exp-article-root',
    model: 'article',
    data: {
      title: 'Root Article',
      author: 'exp-author-ref',
      related: { _type: 'link', kind: 'internal', entry: 'exp-author-link', fragment: 'bio' },
    },
  });
  await publishEntries('rel-exp-depth0', [
    { entry: 'exp-author-ref', revision: 1, expected_published_revision: null },
    { entry: 'exp-author-link', revision: 1, expected_published_revision: null },
    { entry: 'exp-article-root', revision: 1, expected_published_revision: null },
  ]);

  await db.transaction(async tx => {
    const queriedEntryBatches: string[][] = [];
    const spyTx: Sql = {
      exec: q => tx.exec(q),
      query: async (q, p) => {
        if (q.includes('FROM cms.entries WHERE id = ANY($1::text[])') && Array.isArray(p?.[0])) {
          queriedEntryBatches.push(p[0] as string[]);
        }
        return tx.query(q, p);
      },
    };

    const rootMap = await readEntriesBatch(tx, ['exp-article-root'], {});
    const root = rootMap.get('exp-article-root');
    assert.ok(root);

    const expanded = await expandEntries(spyTx, [root], {}, 0);
    assert.deepEqual(expanded.included, {});
    assert.deepEqual(expanded.links['exp-article-root']['/related'], {
      entry: 'exp-author-link',
      href: '/authors/link#bio',
      status: 'resolved',
    });

    // Must ONLY fetch link target 'exp-author-link', NEVER reference target 'exp-author-ref'
    const allFetchedIds = queriedEntryBatches.flat();
    assert.ok(allFetchedIds.includes('exp-author-link'));
    assert.ok(
      !allFetchedIds.includes('exp-author-ref'),
      `Reference target should not be fetched at depth=0; fetched: ${JSON.stringify(allFetchedIds)}`,
    );
  });
});

test('resolveRoute returns 404 when read_fields redacts the route field', async () => {
  await ok('POST', '/v1/entries', {
    id: 'hidden-route-entry',
    model: 'article',
    data: { title: 'Public Title', slug: '/secret-landing' },
  });
  await publishEntries('rel-hidden-route', [
    { entry: 'hidden-route-entry', revision: 1, expected_published_revision: null },
  ]);

  const restrictedToken = await issueToken(db, 'route-reader', ['content:read', 'preview:create']);
  await ok('PUT', '/v1/credentials/route-reader/policy', {
    policy: { read_fields: ['title'] },
  });
  const restrictedActor: Principal = {
    id: 'route-reader',
    scopes: ['content:read', 'preview:create'],
    models: null,
    policy: { read_fields: ['title'] },
  };

  // Direct resolveRoute with restricted actor must throw 404 (not confirm hidden route)
  await db.transaction(async tx => {
    await assert.rejects(
      () => resolveRoute(tx, '/secret-landing', { actor: restrictedActor }),
      (err: unknown) => err instanceof ApiError && err.status === 404 && err.code === 'not_found',
    );
  });

  // Also via POST /v1/preview/resolve with preview session created by restricted actor
  const session = await ok(
    'POST',
    '/v1/preview-sessions',
    { target: 'site', entry: 'hidden-route-entry', mode: 'snapshot' },
    restrictedToken,
  );
  const code = new URL(session.launch_url).searchParams.get('code');
  const exchanged = await ok('POST', '/v1/preview-exchanges', { code }, null);
  const resolved = await req(
    'POST',
    '/v1/preview/resolve',
    { path: '/secret-landing' },
    exchanged.token,
  );
  assert.equal(resolved.status, 404);
  assert.equal(resolved.body.error.code, 'not_found');

  // Meanwhile, public (unrestricted) route resolution still succeeds
  const publicResolved = await ok('POST', '/v1/content/resolve', { path: '/secret-landing' }, null);
  assert.equal(publicResolved.entry.entry_id, 'hidden-route-entry');
  assert.equal(publicResolved.path, '/secret-landing');
});

test('save() with data: null under write_fields returns 422 invalid_body and omits details on hidden field validation errors', async () => {
  await issueToken(db, 'field-writer', ['content:read', 'content:write']);
  await ok('PUT', '/v1/credentials/field-writer/policy', {
    policy: {
      read_fields: ['title'],
      write_fields: ['title', 'secret_code'],
    },
  });

  await ok('POST', '/v1/entries', {
    id: 'save-guard-entry',
    model: 'article',
    data: { title: 'Initial', secret_code: 'valid-secret' },
  });

  // 1. data: null under write_fields must throw 422 invalid_body, NOT 500 TypeError
  await db.transaction(async tx => {
    await assert.rejects(
      () =>
        save(
          tx,
          { id: 'save-guard-entry', model_id: 'article', draft_revision: 1 },
          null,
          'field-writer',
        ),
      (err: unknown) => err instanceof ApiError && err.status === 422 && err.code === 'invalid_body',
    );
  });

  // 2. Validation error on hidden field (secret_code minLength 5) under read_fields omits details
  await db.transaction(async tx => {
    await assert.rejects(
      () =>
        save(
          tx,
          { id: 'save-guard-entry', model_id: 'article', draft_revision: 1 },
          { title: 'Updated', secret_code: 'x' },
          'field-writer',
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.code === 'validation_failed' &&
        err.details === undefined,
    );
  });

  // 3. Admin actor still receives validation details
  await db.transaction(async tx => {
    await assert.rejects(
      () =>
        save(
          tx,
          { id: 'save-guard-entry', model_id: 'article', draft_revision: 1 },
          { title: 'Updated', secret_code: 'x' },
          'admin',
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.code === 'validation_failed' &&
        err.details !== undefined,
    );
  });
});

test('validateChanges reports entry_archived for changesets targeting archived entries and preview rejects archived root', async () => {
  await ok('POST', '/v1/entries', {
    id: 'cs-archived-target',
    model: 'article',
    data: { title: 'Active' },
  });
  await ok('POST', '/v1/changesets', {
    id: 'cs-for-archived',
    operations: [
      {
        action: 'entry.replace',
        entry: 'cs-archived-target',
        expected_revision: 1,
        data: { title: 'Edited' },
      },
    ],
  });
  await ok('POST', '/v1/entries/cs-archived-target/archive', { expected_revision: 1 });

  // Direct validateChanges check
  const changesetRow = (await db.query("SELECT * FROM cms.changesets WHERE id='cs-for-archived'"))
    .rows[0];
  const report = await db.transaction(tx => validateChanges(tx, changesetRow));
  assert.equal(report.valid, false);
  assert.ok(
    report.errors.some(e => e.entry === 'cs-archived-target' && e.code === 'entry_archived'),
    `Expected entry_archived in validateChanges errors: ${JSON.stringify(report.errors)}`,
  );

  // HTTP /validate and /review both match
  const validated = await ok('POST', '/v1/changesets/cs-for-archived/validate', {});
  assert.equal(validated.valid, false);
  assert.ok(validated.errors.some((e: any) => e.code === 'entry_archived'));

  const reviewed = await ok('GET', '/v1/changesets/cs-for-archived/review');
  assert.equal(reviewed.valid, false);
  assert.ok(reviewed.errors.some((e: any) => e.code === 'entry_archived'));

  // Preview session creation rejects archived root entry with 409 entry_archived
  const previewRes = await req('POST', '/v1/preview-sessions', {
    target: 'site',
    entry: 'cs-archived-target',
    mode: 'snapshot',
  });
  assert.equal(previewRes.status, 409);
  assert.equal(previewRes.body.error.code, 'entry_archived');
});

test('locale fallback WITH RECURSIVE resolves multi-hop chains accurately and terminates safely on cycles and >8-hop chains', async () => {
  // Multi-hop chain: fr-CA -> fr -> en
  await ok('PUT', '/v1/locales/en', { fallback: null });
  await ok('PUT', '/v1/locales/fr', { fallback: 'en' });
  await ok('PUT', '/v1/locales/fr-CA', { fallback: 'fr' });

  await ok('POST', '/v1/entries', {
    id: 'loc-en',
    model: 'article',
    data: { title: 'Hello EN' },
  });
  await ok('PUT', '/v1/entries/loc-en/locale', {
    locale: 'en',
    translation_key: 'welcome-msg',
    expected_revision: 1,
  });
  await ok('POST', '/v1/entries', {
    id: 'loc-fr',
    model: 'article',
    data: { title: 'Bonjour FR' },
  });
  await ok('PUT', '/v1/entries/loc-fr/locale', {
    locale: 'fr',
    translation_key: 'welcome-msg',
    expected_revision: 1,
  });
  await ok('POST', '/v1/entries', {
    id: 'loc-only-en',
    model: 'article',
    data: { title: 'Only EN' },
  });
  await ok('PUT', '/v1/entries/loc-only-en/locale', {
    locale: 'en',
    translation_key: 'only-en-msg',
    expected_revision: 1,
  });
  await publishEntries('rel-locales-recursive', [
    { entry: 'loc-en', revision: 1, expected_published_revision: null },
    { entry: 'loc-fr', revision: 1, expected_published_revision: null },
    { entry: 'loc-only-en', revision: 1, expected_published_revision: null },
  ]);

  // Query with fr-CA + fallback=true should pick loc-fr for welcome-msg and loc-only-en for only-en-msg in a single recursive locale query
  let localeQueries = 0;
  await db.transaction(async tx => {
    const spyTx: Sql = {
      exec: q => tx.exec(q),
      query: async (q, p) => {
        if (q.includes('cms.locales')) {
          localeQueries++;
        }
        return tx.query(q, p);
      },
    };
    const res = await queryContent(spyTx, { model: 'article', locale: 'fr-CA', fallback: true });
    assert.equal(localeQueries, 1, 'Expected single WITH RECURSIVE query on cms.locales');
    const ids = res.items.map((i: any) => i.entry_id).sort();
    assert.deepEqual(ids, ['loc-fr', 'loc-only-en']);
  });

  // Cycle safety: insert a direct cycle cyc-a <-> cyc-b in cms.locales and verify queryContent terminates
  await db.query("INSERT INTO cms.locales(code, fallback) VALUES ('cyc-a', NULL), ('cyc-b', 'cyc-a')");
  await db.query("UPDATE cms.locales SET fallback='cyc-b' WHERE code='cyc-a'");

  const cycRes = await db.transaction(tx =>
    queryContent(tx, { model: 'article', locale: 'cyc-a', fallback: true }),
  );
  assert.deepEqual(cycRes.items, []);

  // Depth bound safety: 10-hop chain hop-0 -> hop-1 -> ... -> hop-10 (only up to depth 8 included)
  await db.query("INSERT INTO cms.locales(code, fallback) VALUES ('hop-10', NULL)");
  for (let i = 9; i >= 0; i--) {
    await db.query('INSERT INTO cms.locales(code, fallback) VALUES ($1, $2)', [
      `hop-${i}`,
      `hop-${i + 1}`,
    ]);
  }
  await ok('POST', '/v1/entries', {
    id: 'hop-entry-8',
    model: 'article',
    data: { title: 'Depth 8' },
  });
  await db.query(
    "UPDATE cms.entries SET locale='hop-8', translation_key='hop-key-8' WHERE id='hop-entry-8'",
  );
  await ok('POST', '/v1/entries', {
    id: 'hop-entry-10',
    model: 'article',
    data: { title: 'Depth 10' },
  });
  await db.query(
    "UPDATE cms.entries SET locale='hop-10', translation_key='hop-key-10' WHERE id='hop-entry-10'",
  );
  await publishEntries('rel-locales-hops', [
    { entry: 'hop-entry-8', revision: 1, expected_published_revision: null },
    { entry: 'hop-entry-10', revision: 1, expected_published_revision: null },
  ]);

  const hopRes = await db.transaction(tx =>
    queryContent(tx, { model: 'article', locale: 'hop-0', fallback: true }),
  );
  assert.deepEqual(
    hopRes.items.map((i: any) => i.entry_id),
    ['hop-entry-8'],
  );
});

test('advance_delivery_version does not bump version on archived-row no-ops and drainSchedules stops early', async () => {
  await ok('POST', '/v1/entries', {
    id: 'archived-dv-entry',
    model: 'article',
    data: { title: 'Archived DV' },
  });
  await ok('POST', '/v1/entries/archived-dv-entry/archive', { expected_revision: 1 });

  const vBefore = await db.transaction(tx => currentDeliveryVersion(tx));
  // Mutating published_revision on an already-archived entry must not bump delivery_version
  await db.query("UPDATE cms.entries SET published_revision=1 WHERE id='archived-dv-entry'");
  const vAfter = await db.transaction(tx => currentDeliveryVersion(tx));
  assert.equal(vAfter, vBefore);

  // drainSchedules immediately exits when shouldStop() returns true
  const processed = await drainSchedules(db, 25, () => true);
  assert.deepEqual(processed, []);
});
