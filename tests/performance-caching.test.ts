import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, migrate, type Sql } from '../src/db.js';
import { ApiError } from '../src/errors.js';
import {
  clearSchemaCache,
  compileSchema,
  getSchemaCacheStats,
  validateData,
} from '../src/validation.js';
import {
  collectLinks,
  storeLinks,
  validateLinks,
  validatePublicationLinks,
} from '../src/structure.js';
import { expandEntries, type ReadContext } from '../src/query.js';
import type { Principal } from '../src/auth.js';

function createCountingSql(inner: Sql) {
  const queries: string[] = [];
  const wrapped: Sql = {
    query(sql, params) {
      queries.push(sql);
      return inner.query(sql, params);
    },
    exec(sql) {
      return inner.exec(sql);
    },
  };
  return {
    sql: wrapped,
    get count() {
      return queries.length;
    },
    get queries() {
      return queries;
    },
    reset() {
      queries.length = 0;
    },
  };
}

async function seedModel(
  tx: Sql,
  id: string,
  schema: Record<string, unknown>,
  version = 1,
) {
  await tx.query('INSERT INTO cms.models (id, current_version) VALUES ($1, $2)', [id, version]);
  await tx.query(
    'INSERT INTO cms.model_versions (model_id, version, schema) VALUES ($1, $2, $3)',
    [id, version, JSON.stringify(schema)],
  );
}

async function seedEntry(
  tx: Sql,
  opts: {
    id: string;
    modelId: string;
    schema: Record<string, unknown>;
    data: Record<string, unknown>;
    actor?: string;
    publish?: boolean;
    archived?: boolean;
    revision?: number;
  },
) {
  const rev = opts.revision ?? 1;
  const actor = opts.actor ?? 'admin';
  const links = collectLinks(opts.schema, opts.data);

  if (rev === 1) {
    await tx.query(
      `INSERT INTO cms.entries (id, model_id, draft_revision, published_revision, owner_actor, archived_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        opts.id,
        opts.modelId,
        rev,
        opts.publish ? rev : null,
        actor,
        opts.archived ? new Date().toISOString() : null,
      ],
    );
  } else {
    await tx.query(
      'UPDATE cms.entries SET draft_revision=$2, published_revision=COALESCE($3, published_revision) WHERE id=$1',
      [opts.id, rev, opts.publish ? rev : null],
    );
  }

  await tx.query(
    `INSERT INTO cms.revisions (entry_id, revision, model_id, model_version, data, actor)
     VALUES ($1, $2, $3, 1, $4, $5)`,
    [opts.id, rev, opts.modelId, JSON.stringify(opts.data), actor],
  );
  await storeLinks(tx, opts.id, rev, links);
}

async function seedAsset(tx: Sql, id: string, state: 'ready' | 'pending') {
  await tx.query(
    `INSERT INTO cms.assets (id, bucket, path, mime_type, size, metadata, state, actor)
     VALUES ($1, 'media', $2, 'image/png', 1024, '{}', $3, 'admin')`,
    [id, `uploads/${id}.png`, state],
  );
}

test('validateData and conditional collectLinks hit the bounded LRU validator cache', () => {
  clearSchemaCache();

  const schema = {
    type: 'object',
    properties: {
      enabled: { type: 'boolean' },
      title: { type: 'string' },
      author: { type: 'string' },
      page: { type: 'string' },
      tags: {
        type: 'array',
        contains: { type: 'string', const: 'featured' },
        items: { type: 'string' },
      },
    },
    required: ['title'],
    if: { properties: { enabled: { const: true } }, required: ['enabled'] },
    then: { properties: { author: { type: 'string', 'x-cms-reference': 'author' } } },
    else: { properties: { page: { type: 'string', 'x-cms-reference': 'page' } } },
  };

  for (let i = 0; i < 20; i++) {
    validateData(schema, { title: `Post ${i}`, enabled: i % 2 === 0 });
  }
  const afterValidate = getSchemaCacheStats();
  assert.equal(afterValidate.misses, 1);
  assert.equal(afterValidate.hits, 19);
  assert.equal(afterValidate.size, 1);

  for (let i = 0; i < 15; i++) {
    const links = collectLinks(schema, {
      title: `Post ${i}`,
      enabled: i % 2 === 0,
      author: 'alice',
      page: 'home',
      tags: ['news', 'featured', 'extra'],
    });
    assert.equal(links.length, 1);
  }
  const afterCollect = getSchemaCacheStats();
  // Only the root schema + the distinct branch wrappers (`if` + `contains`) should miss.
  assert.ok(afterCollect.misses <= 4, `expected <= 4 cache misses, got ${afterCollect.misses}`);
  assert.ok(afterCollect.hits >= 40, `expected >= 40 cache hits, got ${afterCollect.hits}`);

  // Still validates invalid data on cached validators
  assert.throws(
    () => validateData(schema, { enabled: true }),
    (err: unknown) => err instanceof ApiError && err.code === 'validation_failed',
  );
});

test('validator LRU cache evicts least-recently-used schemas cleanly at capacity and keeps security checks', () => {
  clearSchemaCache();
  const { maxSize } = getSchemaCacheStats();
  assert.ok(maxSize > 0 && maxSize <= 512);

  const makeSchema = (idx: number) => ({
    type: 'object',
    properties: { [`field_${idx}`]: { type: 'string' } },
  });

  // Fill cache to exact capacity: schemas 0 .. maxSize-1
  for (let i = 0; i < maxSize; i++) {
    compileSchema(makeSchema(i));
  }
  assert.equal(getSchemaCacheStats().size, maxSize);
  assert.equal(getSchemaCacheStats().evictions, 0);

  // Touch schema 0 so schema 1 becomes least recently used
  compileSchema(makeSchema(0));
  const beforeEvict = getSchemaCacheStats();
  assert.equal(beforeEvict.hits, 1);

  // Insert one more schema -> should evict schema 1, keeping schema 0 cached
  compileSchema(makeSchema(maxSize));
  const afterEvict = getSchemaCacheStats();
  assert.equal(afterEvict.size, maxSize);
  assert.equal(afterEvict.evictions, 1);

  // Schema 0 must still be a cache hit
  const hitsBeforeZero = afterEvict.hits;
  compileSchema(makeSchema(0));
  assert.equal(getSchemaCacheStats().hits, hitsBeforeZero + 1);

  // Schema 1 was evicted, so it must be a miss
  const missesBeforeOne = getSchemaCacheStats().misses;
  compileSchema(makeSchema(1));
  assert.equal(getSchemaCacheStats().misses, missesBeforeOne + 1);
  assert.equal(getSchemaCacheStats().size, maxSize);

  // Security checks remain intact
  assert.throws(
    () => compileSchema({ type: 'array' }),
    (err: unknown) => err instanceof ApiError && err.code === 'invalid_schema',
  );
  assert.throws(
    () => compileSchema({ type: 'object', properties: { a: { type: 'string', pattern: '.*' } } }),
    (err: unknown) => err instanceof ApiError && err.code === 'unsupported_schema_keyword',
  );
  assert.throws(
    () => compileSchema({ type: 'object', properties: { a: { $ref: 'https://evil.test/s.json' } } }),
    (err: unknown) => err instanceof ApiError && err.code === 'invalid_schema',
  );
  assert.throws(
    () =>
      compileSchema({
        type: 'object',
        $defs: { loop: { type: 'object', properties: { next: { $ref: '#/$defs/loop' } } } },
        properties: { root: { $ref: '#/$defs/loop' } },
      }),
    (err: unknown) => err instanceof ApiError && err.code === 'invalid_schema',
  );
  assert.throws(
    () =>
      compileSchema({
        type: 'object',
        properties: { huge: { type: 'string', description: 'x'.repeat(33_000) } },
      }),
    (err: unknown) => err instanceof ApiError && err.code === 'invalid_schema',
  );
});

test('validateLinks batches 10 entry refs + 5 asset refs into <= 2 queries while preserving exact errors', async () => {
  const db = await connect();
  try {
    await migrate(db);

    const authorSchema = {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    };
    const otherSchema = {
      type: 'object',
      properties: { label: { type: 'string' } },
      required: ['label'],
    };
    const pageSchema = {
      type: 'object',
      properties: {
        authors: { type: 'array', items: { type: 'string', 'x-cms-reference': 'author' } },
        images: { type: 'array', items: { type: 'string', 'x-cms-asset': true } },
      },
    };

    await db.transaction(async tx => {
      await seedModel(tx, 'author', authorSchema);
      await seedModel(tx, 'other', otherSchema);
      await seedModel(tx, 'page', pageSchema);

      for (let i = 1; i <= 10; i++) {
        await seedEntry(tx, {
          id: `author-${i}`,
          modelId: 'author',
          schema: authorSchema,
          data: { name: `Author ${i}` },
          publish: true,
        });
      }
      await seedEntry(tx, {
        id: 'author-archived',
        modelId: 'author',
        schema: authorSchema,
        data: { name: 'Archived' },
        archived: true,
      });
      await seedEntry(tx, {
        id: 'other-1',
        modelId: 'other',
        schema: otherSchema,
        data: { label: 'Wrong Model' },
      });

      for (let i = 1; i <= 5; i++) {
        await seedAsset(tx, `asset-${i}`, 'ready');
      }
      await seedAsset(tx, 'asset-pending', 'pending');
    });

    const validData = {
      authors: Array.from({ length: 10 }, (_, i) => `author-${i + 1}`),
      images: Array.from({ length: 5 }, (_, i) => `asset-${i + 1}`),
    };

    await db.transaction(async tx => {
      const counter = createCountingSql(tx);
      const links = await validateLinks(counter.sql, pageSchema, validData);
      assert.equal(links.length, 15);
      assert.ok(counter.count <= 2, `expected <= 2 SQL queries for 15 links, got ${counter.count}`);

      // Missing reference
      counter.reset();
      await assert.rejects(
        () =>
          validateLinks(counter.sql, pageSchema, {
            authors: ['author-1', 'author-missing', 'author-2'],
            images: ['asset-1'],
          }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 422 &&
          err.code === 'invalid_reference' &&
          (err.details as any)?.path === '/authors/1' &&
          (err.details as any)?.target === 'author-missing' &&
          (err.details as any)?.model === 'author',
      );
      assert.ok(counter.count <= 2);

      // Archived reference
      await assert.rejects(
        () =>
          validateLinks(counter.sql, pageSchema, {
            authors: ['author-archived'],
            images: [],
          }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.code === 'invalid_reference' &&
          (err.details as any)?.path === '/authors/0' &&
          (err.details as any)?.target === 'author-archived',
      );

      // Wrong-model reference
      await assert.rejects(
        () =>
          validateLinks(counter.sql, pageSchema, {
            authors: ['other-1'],
            images: [],
          }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.code === 'invalid_reference' &&
          (err.details as any)?.path === '/authors/0' &&
          (err.details as any)?.target === 'other-1' &&
          (err.details as any)?.model === 'author',
      );

      // Pending (unfinalized) asset
      await assert.rejects(
        () =>
          validateLinks(counter.sql, pageSchema, {
            authors: ['author-1'],
            images: ['asset-1', 'asset-pending'],
          }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 422 &&
          err.code === 'invalid_asset' &&
          (err.details as any)?.path === '/images/1' &&
          (err.details as any)?.asset === 'asset-pending',
      );

      // Missing asset
      await assert.rejects(
        () =>
          validateLinks(counter.sql, pageSchema, {
            authors: [],
            images: ['asset-missing'],
          }),
        (err: unknown) =>
          err instanceof ApiError &&
          err.code === 'invalid_asset' &&
          (err.details as any)?.path === '/images/0' &&
          (err.details as any)?.asset === 'asset-missing',
      );
    });
  } finally {
    await db.close();
  }
});

test('validatePublicationLinks batches multi-entry checks and preserves conflicts and redirects', async () => {
  const db = await connect();
  try {
    await migrate(db);

    const pageSchema = {
      type: 'object',
      properties: {
        slug: { type: 'string', 'x-cms-path': true },
        related: { type: 'string', 'x-cms-reference': 'page' },
      },
      required: ['slug'],
    };

    await db.transaction(async tx => {
      await seedModel(tx, 'page', pageSchema);

      // Existing published entry whose route will move to create a redirect
      await seedEntry(tx, {
        id: 'page-0',
        modelId: 'page',
        schema: pageSchema,
        data: { slug: '/old-zero' },
        publish: true,
        revision: 1,
      });
      await seedEntry(tx, {
        id: 'page-0',
        modelId: 'page',
        schema: pageSchema,
        data: { slug: '/new-zero' },
        publish: false,
        revision: 2,
      });

      // 5 new draft pages forming a valid release batch
      for (let i = 1; i <= 5; i++) {
        await seedEntry(tx, {
          id: `page-${i}`,
          modelId: 'page',
          schema: pageSchema,
          data: { slug: `/page-${i}`, related: 'page-0' },
          publish: false,
        });
      }

      // Separate published entry outside the release for collision testing
      await seedEntry(tx, {
        id: 'published-other',
        modelId: 'page',
        schema: pageSchema,
        data: { slug: '/taken' },
        publish: true,
      });

      // Unpublished entry not included in the release
      await seedEntry(tx, {
        id: 'draft-orphan',
        modelId: 'page',
        schema: pageSchema,
        data: { slug: '/orphan' },
        publish: false,
      });

      await seedEntry(tx, {
        id: 'bad-ref-page',
        modelId: 'page',
        schema: pageSchema,
        data: { slug: '/bad-ref', related: 'draft-orphan' },
        publish: false,
      });

      await seedEntry(tx, {
        id: 'conflict-page',
        modelId: 'page',
        schema: pageSchema,
        data: { slug: '/taken' },
        publish: false,
      });
    });

    await db.transaction(async tx => {
      const counter = createCountingSql(tx);
      const selected = new Map<string, number>([
        ['page-0', 2],
        ['page-1', 1],
        ['page-2', 1],
        ['page-3', 1],
        ['page-4', 1],
        ['page-5', 1],
      ]);

      await validatePublicationLinks(counter.sql, selected, true);
      // 6 entries would have been 25+ queries previously; batched is <= 5 queries
      assert.ok(counter.count <= 5, `expected <= 5 queries for 6 release entries, got ${counter.count}`);

      const redirect = (
        await tx.query('SELECT target_id FROM cms.redirects WHERE path=$1', ['/old-zero'])
      ).rows[0];
      assert.equal(redirect?.target_id, 'page-0');

      // Route conflict against another published entry
      await assert.rejects(
        () => validatePublicationLinks(counter.sql, new Map([['conflict-page', 1]])),
        (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'route_conflict',
      );

      // Unpublished reference outside release
      await assert.rejects(
        () => validatePublicationLinks(counter.sql, new Map([['bad-ref-page', 1]])),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 422 &&
          err.code === 'unpublished_reference' &&
          (err.details as any)?.entry === 'bad-ref-page' &&
          (err.details as any)?.path === '/related' &&
          (err.details as any)?.target === 'draft-orphan',
      );
    });
  } finally {
    await db.close();
  }
});

test('expandEntries batches multi-entry graph expansion and preserves cycles, limits, own_only, read_fields, and links', async () => {
  const db = await connect();
  try {
    await migrate(db);

    const authorSchema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        secret: { type: 'string' },
        slug: { type: 'string', 'x-cms-path': true },
        mentor: { type: 'string', 'x-cms-reference': 'author' },
        homepage: { 'x-cms-link': true },
      },
      required: ['name'],
    };
    const articleSchema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        slug: { type: 'string', 'x-cms-path': true },
        authors: { type: 'array', items: { type: 'string', 'x-cms-reference': 'author' } },
        cta: { 'x-cms-link': true },
      },
      required: ['title'],
    };

    // Resolve linkSchema inline for collectLinks on 'x-cms-link' fields
    const resolvedAuthorSchema = {
      ...authorSchema,
      properties: {
        ...authorSchema.properties,
        homepage: { type: 'object', 'x-cms-link': true },
      },
    };
    const resolvedArticleSchema = {
      ...articleSchema,
      properties: {
        ...articleSchema.properties,
        cta: { type: 'object', 'x-cms-link': true },
      },
    };

    await db.transaction(async tx => {
      await seedModel(tx, 'author', resolvedAuthorSchema);
      await seedModel(tx, 'article', resolvedArticleSchema);

      // Level-2 mentor authors (owned by alice / bob)
      await seedEntry(tx, {
        id: 'mentor-1',
        modelId: 'author',
        schema: resolvedAuthorSchema,
        data: { name: 'Mentor One', secret: 'top-secret-1', slug: '/authors/mentor-1' },
        actor: 'alice',
        publish: true,
      });
      await seedEntry(tx, {
        id: 'mentor-2',
        modelId: 'author',
        schema: resolvedAuthorSchema,
        data: { name: 'Mentor Two', secret: 'top-secret-2', slug: '/authors/mentor-2' },
        actor: 'bob',
        publish: true,
      });

      // 6 level-1 authors referencing mentors
      for (let i = 1; i <= 6; i++) {
        await seedEntry(tx, {
          id: `author-${i}`,
          modelId: 'author',
          schema: resolvedAuthorSchema,
          data: {
            name: `Author ${i}`,
            secret: `secret-${i}`,
            slug: `/authors/author-${i}`,
            mentor: i <= 3 ? 'mentor-1' : 'mentor-2',
            homepage: { _type: 'link', kind: 'internal', entry: i <= 3 ? 'mentor-1' : 'mentor-2', fragment: 'bio' },
          },
          actor: i <= 3 ? 'alice' : 'bob',
          publish: true,
        });
      }

      // 4 root articles each referencing 3 authors + 1 internal link
      for (let i = 1; i <= 4; i++) {
        await seedEntry(tx, {
          id: `article-${i}`,
          modelId: 'article',
          schema: resolvedArticleSchema,
          data: {
            title: `Article ${i}`,
            slug: `/articles/${i}`,
            authors: [`author-${i}`, `author-${((i) % 6) + 1}`, `author-${((i + 1) % 6) + 1}`],
            cta: { _type: 'link', kind: 'internal', entry: `author-${i}`, fragment: 'top' },
          },
          actor: 'alice',
          publish: true,
        });
      }

      // Cycle entries: cycle-a (rev 2) -> cycle-b (rev 1) -> cycle-a (ref + internal link)
      await seedEntry(tx, {
        id: 'cycle-a',
        modelId: 'author',
        schema: resolvedAuthorSchema,
        data: { name: 'Cycle A', slug: '/cycle/a' },
        actor: 'alice',
        publish: true,
        revision: 1,
      });
      await seedEntry(tx, {
        id: 'cycle-b',
        modelId: 'author',
        schema: resolvedAuthorSchema,
        data: {
          name: 'Cycle B',
          slug: '/cycle/b',
          mentor: 'cycle-a',
          homepage: { _type: 'link', kind: 'internal', entry: 'cycle-a', fragment: 'back' },
        },
        actor: 'alice',
        publish: true,
      });
      await seedEntry(tx, {
        id: 'cycle-a',
        modelId: 'author',
        schema: resolvedAuthorSchema,
        data: {
          name: 'Cycle A',
          slug: '/cycle/a',
          mentor: 'cycle-b',
          homepage: { _type: 'link', kind: 'internal', entry: 'cycle-b' },
        },
        actor: 'alice',
        publish: true,
        revision: 2,
      });
    });

    // 1. Multi-entry batched expansion (4 articles -> 6 authors -> 2 mentors)
    await db.transaction(async tx => {
      const rootRows = (
        await tx.query(
          "SELECT entry_id AS id, entry_id, revision, model_id, model_version, data, created_at FROM cms.revisions WHERE entry_id LIKE 'article-%' ORDER BY entry_id",
        )
      ).rows;

      const counter = createCountingSql(tx);
      const expanded = await expandEntries(counter.sql, rootRows, {}, 2);

      // 4 articles * 4 refs + 6 authors * 2 refs = 28 edges across 3 levels.
      // N+1 would execute 10 + 28 * 3 = 94 queries; batched should be <= 9 queries!
      assert.ok(counter.count <= 9, `expected <= 9 batched queries, got ${counter.count}`);

      // Verify all 6 authors + 2 mentors included
      assert.equal(Object.keys(expanded.included).length, 8);
      assert.equal(expanded.included['mentor-1'].data.name, 'Mentor One');
      assert.equal(expanded.included['mentor-2'].data.name, 'Mentor Two');
      // Verify links resolved with fragments
      assert.deepEqual(expanded.links['article-1']['/cta'], {
        entry: 'author-1',
        href: '/authors/author-1#top',
        status: 'resolved',
      });
      assert.deepEqual(expanded.links['author-1']['/homepage'], {
        entry: 'mentor-1',
        href: '/authors/mentor-1#bio',
        status: 'resolved',
      });
    });

    // 2. Cycle termination
    await db.transaction(async tx => {
      const cycleRoot = (
        await tx.query(
          "SELECT entry_id AS id, entry_id, revision, model_id, model_version, data, created_at FROM cms.revisions WHERE entry_id='cycle-a' AND revision=2",
        )
      ).rows;
      const counter = createCountingSql(tx);
      const expanded = await expandEntries(counter.sql, cycleRoot, {}, 3);

      assert.deepEqual(Object.keys(expanded.included), ['cycle-b']);
      assert.deepEqual(expanded.links['cycle-a']['/homepage'], {
        entry: 'cycle-b',
        href: '/cycle/b',
        status: 'resolved',
      });
      assert.deepEqual(expanded.links['cycle-b']['/homepage'], {
        entry: 'cycle-a',
        href: '/cycle/a#back',
        status: 'resolved',
      });
      assert.ok(counter.count <= 8);
    });

    // 3. own_only policy filtering
    await db.transaction(async tx => {
      const rootRows = (
        await tx.query(
          "SELECT entry_id AS id, entry_id, revision, model_id, model_version, data, created_at FROM cms.revisions WHERE entry_id IN ('article-1', 'article-4') ORDER BY entry_id",
        )
      ).rows;
      const aliceActor: Principal = {
        id: 'alice',
        scopes: ['content:read'],
        policy: { own_only: true },
      };
      const context: ReadContext = { actor: aliceActor };
      const expanded = await expandEntries(tx, rootRows, context, 2);

      // alice owns author-1..3 and mentor-1, NOT author-4..6 or mentor-2
      assert.ok(expanded.included['author-1']);
      assert.ok(expanded.included['mentor-1']);
      assert.equal(expanded.included['author-4'], undefined);
      assert.equal(expanded.included['mentor-2'], undefined);
      assert.deepEqual(expanded.links['article-4']['/cta'], {
        entry: 'author-4',
        href: null,
        status: 'unavailable',
      });
    });

    // 4. read_fields redaction (redacts both data and route url when slug is omitted)
    await db.transaction(async tx => {
      const rootRows = (
        await tx.query(
          "SELECT entry_id AS id, entry_id, revision, model_id, model_version, data, created_at FROM cms.revisions WHERE entry_id='article-1'",
        )
      ).rows;

      // Without 'slug' in read_fields: route url and resolved link href must be redacted
      const restrictedActor: Principal = {
        id: 'reader',
        scopes: ['content:read'],
        policy: { read_fields: ['name', 'title', 'authors', 'cta'] },
      };
      const restricted = await expandEntries(tx, rootRows, { actor: restrictedActor }, 1);
      assert.deepEqual(restricted.included['author-1'].data, { name: 'Author 1' });
      assert.equal(restricted.included['author-1'].url, null);
      assert.deepEqual(restricted.links['article-1']['/cta'], {
        entry: 'author-1',
        href: null,
        status: 'unavailable',
      });

      // With 'slug' in read_fields: route url and link href remain visible while 'secret' stays hidden
      const slugAllowedActor: Principal = {
        id: 'reader-slug',
        scopes: ['content:read'],
        policy: { read_fields: ['name', 'slug', 'title', 'authors', 'cta'] },
      };
      const withSlug = await expandEntries(tx, rootRows, { actor: slugAllowedActor }, 1);
      assert.deepEqual(withSlug.included['author-1'].data, {
        name: 'Author 1',
        slug: '/authors/author-1',
      });
      assert.equal(withSlug.included['author-1'].url, '/authors/author-1');
      assert.deepEqual(withSlug.links['article-1']['/cta'], {
        entry: 'author-1',
        href: '/authors/author-1#top',
        status: 'resolved',
      });
    });

    // 5. expansion_limit (> 100 edges throws 422 expansion_limit)
    await db.transaction(async tx => {
      const manyAuthors = Array.from({ length: 101 }, () => 'author-1');
      await seedEntry(tx, {
        id: 'huge-article',
        modelId: 'article',
        schema: resolvedArticleSchema,
        data: { title: 'Huge', slug: '/articles/huge', authors: manyAuthors },
        publish: true,
      });

      const hugeRoot = (
        await tx.query("SELECT entry_id AS id, entry_id, revision, model_id, model_version, data, created_at FROM cms.revisions WHERE entry_id='huge-article'")
      ).rows;

      await assert.rejects(
        () => expandEntries(tx, hugeRoot, {}, 1),
        (err: unknown) => err instanceof ApiError && err.status === 422 && err.code === 'expansion_limit',
      );
    });
  } finally {
    await db.close();
  }
});
