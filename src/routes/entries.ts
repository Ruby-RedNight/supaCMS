import type { RouteKit } from '../router.js';
import { approvalRequired, permitModels } from '../access.js';
import { audit, one, revision, save } from '../content.js';
import { ApiError } from '../errors.js';
import { applyPatch } from '../patch.js';
import { canReadEntry, permitField, permitPatch } from '../policies.js';
import { validateLinks, validatePublicationLinks } from '../structure.js';
import { json, localeCode, number, paginate, parseCursor, patchSchema, text } from '../utils.js';
import { fields, id, integer, object } from '../validation.js';
import { propose } from '../workflows.js';

export function registerEntries({ read, write, paths }: RouteKit) {
  for (const [path, published] of [
    ['/v1/entries', false],
    ['/v1/content', true],
  ] as const) {
    read(
      path,
      published ? undefined : 'content:read',
      published
        ? 'List published entries with cursor pagination'
        : 'List draft entries with cursor pagination',
      async (tx, c, actor) => {
        const { after, limit } = parseCursor(c);
        const model = c.req.query('model') ? id(c.req.query('model')) : null;
        if (!published && actor && model) {
          permitModels(actor, [model]);
        }
        const pointer = published ? 'published_revision' : 'draft_revision';
        const rows = (
          await tx.query(
            `SELECT r.entry_id,r.revision,r.model_id,r.model_version,r.data,r.created_at
             FROM cms.entries e
             JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=e.${pointer}
             WHERE e.id > $1
               AND ($2::text IS NULL OR e.model_id=$2)
               AND ($4::text[] IS NULL OR e.model_id=ANY($4))
               AND e.archived_at IS NULL
               AND ($5::text IS NULL OR e.owner_actor=$5)
             ORDER BY e.id
             LIMIT $3`,
            [
              after,
              model,
              limit + 1,
              published ? null : (actor?.models ?? null),
              published || !actor?.policy?.own_only || actor.scopes.includes('admin')
                ? null
                : actor.id,
            ],
          )
        ).rows;
        return paginate(rows, limit, 'entry_id');
      },
    );
    paths[path].get.parameters.push(
      {
        name: 'limit',
        in: 'query',
        schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
      },
      { name: 'after', in: 'query', schema: text },
      { name: 'model', in: 'query', schema: text },
    );
  }

  write(
    'POST',
    '/v1/entries',
    'content:write',
    'Create an unpublished entry',
    { id: text, model: text, data: json },
    async (tx, b, actor) => {
      id(b.id);
      id(b.model);
      await one(tx, 'SELECT id FROM cms.models WHERE id=$1', [b.model]);
      await tx.query('INSERT INTO cms.entries(id,model_id,draft_revision) VALUES ($1,$2,1)', [
        b.id,
        b.model,
      ]);
      const result = await save(
        tx,
        { id: b.id, model_id: b.model, draft_revision: 0 },
        b.data,
        actor.id,
      );
      await audit(tx, actor.id, 'entry.create', b.id, { revision: 1 });
      return result;
    },
  );

  read(
    '/v1/entries/:id',
    'content:read',
    'Read the latest draft with its publication pointer',
    async (tx, c) => {
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1', [id(c.req.param('id'))]);
      return {
        ...(await revision(tx, entry.id, entry.draft_revision)),
        published_revision: entry.published_revision,
      };
    },
  );

  write(
    'PUT',
    '/v1/entries/:id',
    'content:write',
    'Replace draft data using optimistic concurrency',
    { expected_revision: number, data: json },
    async (tx, b, actor, c) => {
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      if (entry.draft_revision !== integer(b.expected_revision, 'expected_revision')) {
        throw new ApiError(409, 'revision_conflict', 'Draft changed; refetch before retrying', {
          current_revision: entry.draft_revision,
        });
      }
      const result = await save(tx, entry, b.data, actor.id);
      await audit(tx, actor.id, 'entry.update', entry.id, { revision: result.revision });
      return result;
    },
  );

  read(
    '/v1/entries/:id/revisions/:revision',
    'content:read',
    'Read an immutable content revision',
    (tx, c) =>
      revision(tx, id(c.req.param('id')), integer(Number(c.req.param('revision')), 'revision')),
  );

  write(
    'POST',
    '/v1/entries/:id/restore',
    'content:write',
    'Restore historical data as a new draft, validating against the latest schema',
    { expected_revision: number, source_revision: number },
    async (tx, b, actor, c) => {
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      if (entry.draft_revision !== integer(b.expected_revision, 'expected_revision')) {
        throw new ApiError(409, 'revision_conflict', 'Draft changed');
      }
      const source = await revision(tx, entry.id, integer(b.source_revision, 'source_revision'));
      const result = await save(tx, entry, source.data, actor.id);
      await audit(tx, actor.id, 'entry.restore', entry.id, {
        source_revision: source.revision,
        revision: result.revision,
      });
      return result;
    },
  );

  write(
    'POST',
    '/v1/entries/:id/publish',
    'content:publish',
    'Publish an exact existing revision without changing the draft',
    {
      revision: number,
      expected_published_revision: { type: ['integer', 'null'], minimum: 1 },
    },
    async (tx, b, actor, c) => {
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      if (b.expected_published_revision !== null) {
        integer(b.expected_published_revision, 'expected_published_revision');
      }
      if (entry.published_revision !== b.expected_published_revision) {
        throw new ApiError(409, 'publication_conflict', 'Published revision changed', {
          current_revision: entry.published_revision,
        });
      }
      if (await approvalRequired(tx)) {
        throw new ApiError(
          409,
          'approval_required',
          'Use an independently approved release to publish',
        );
      }
      const result = await revision(tx, entry.id, integer(b.revision, 'revision'));
      try {
        await validatePublicationLinks(tx, new Map([[entry.id, result.revision]]));
      } catch (error) {
        if (
          error instanceof ApiError &&
          actor.policy?.read_fields &&
          !actor.scopes.includes('admin')
        ) {
          throw new ApiError(error.status, error.code, error.message);
        }
        throw error;
      }
      await tx.query('UPDATE cms.entries SET published_revision=$2 WHERE id=$1', [
        entry.id,
        result.revision,
      ]);
      await audit(tx, actor.id, 'entry.publish', entry.id, { revision: result.revision });
      return result;
    },
  );

  read('/v1/content/:id', undefined, 'Public delivery: published content only', async (tx, c) => {
    const entry = await one(
      tx,
      'SELECT * FROM cms.entries WHERE id=$1 AND published_revision IS NOT NULL AND archived_at IS NULL',
      [id(c.req.param('id'))],
    );
    const result = await revision(tx, entry.id, entry.published_revision);
    const { actor, ...publicResult } = result;
    return publicResult;
  });

  write(
    'POST',
    '/v1/entries/:id/patch',
    'content:write',
    'Apply atomic field and stable-key block edits',
    { expected_revision: number, operations: patchSchema },
    async (tx, b, actor, c) => {
      permitPatch(actor, b.operations);
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      if (entry.draft_revision !== integer(b.expected_revision, 'expected_revision')) {
        throw new ApiError(409, 'revision_conflict', 'Draft changed');
      }
      const previous = await one(
        tx,
        'SELECT data FROM cms.revisions WHERE entry_id=$1 AND revision=$2',
        [entry.id, entry.draft_revision],
      );
      const result = await save(tx, entry, applyPatch(previous.data, b.operations), actor.id);
      await audit(tx, actor.id, 'entry.patch', entry.id, { revision: result.revision });
      return result;
    },
  );

  write(
    'PUT',
    '/v1/entries/:id/locale',
    'content:write',
    'Assign an unpublished entry to a translation group',
    { locale: text, translation_key: text, expected_revision: number },
    async (tx, b, actor, c) => {
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      if (entry.draft_revision !== integer(b.expected_revision, 'expected_revision')) {
        throw new ApiError(409, 'revision_conflict', 'Draft changed');
      }
      if (entry.published_revision || entry.archived_at) {
        throw new ApiError(
          409,
          'locale_locked',
          'Only active unpublished entries can change language',
        );
      }
      localeCode(b.locale);
      id(b.translation_key);
      if (entry.translation_key || entry.locale !== 'und') {
        throw new ApiError(
          409,
          'locale_locked',
          'Language assignment is immutable; create a separate translation entry',
        );
      }
      const activePreviews = await tx.query(
        `SELECT 1 FROM cms.preview_sessions
         WHERE NOT revoked
           AND expires_at > now()
           AND (
             entry_id = $1
             OR manifest ? $1
             OR (
               release_id IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM cms.release_entries re
                 WHERE re.release_id = cms.preview_sessions.release_id
                   AND re.entry_id = $1
               )
             )
           )`,
        [entry.id],
      );
      if (activePreviews.rows.length) {
        throw new ApiError(409, 'preview_active', 'Assign language before creating previews');
      }
      await one(tx, 'SELECT code FROM cms.locales WHERE code=$1', [b.locale]);
      const siblings = (
        await tx.query('SELECT model_id, owner_actor FROM cms.entries WHERE translation_key=$1', [
          b.translation_key,
        ])
      ).rows;
      if (actor.models && siblings.some(s => !actor.models!.includes(s.model_id))) {
        throw new ApiError(
          403,
          'model_forbidden',
          'This identity cannot access one or more content models',
        );
      }
      if (
        actor.policy?.own_only &&
        !actor.scopes.includes('admin') &&
        siblings.some(s => s.owner_actor !== actor.id)
      ) {
        throw new ApiError(
          403,
          'record_forbidden',
          'This identity may only link translations for its own entries',
        );
      }
      if (siblings.some(s => s.model_id !== entry.model_id)) {
        throw new ApiError(422, 'translation_model', 'Translations must share a model');
      }
      await tx.query('UPDATE cms.entries SET locale=$2,translation_key=$3 WHERE id=$1', [
        entry.id,
        b.locale,
        b.translation_key,
      ]);
      await audit(tx, actor.id, 'entry.locale', entry.id, { locale: b.locale });
      return { id: entry.id, locale: b.locale, translation_key: b.translation_key };
    },
  );

  for (const action of ['archive', 'unarchive'] as const) {
    write(
      'POST',
      `/v1/entries/:id/${action}`,
      'content:write',
      `${action === 'archive' ? 'Archive' : 'Restore archived'} content without destroying history`,
      { expected_revision: number },
      async (tx, b, actor, c) => {
        const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [
          id(c.req.param('id')),
        ]);
        if (entry.draft_revision !== integer(b.expected_revision, 'expected_revision')) {
          throw new ApiError(409, 'revision_conflict', 'Draft changed');
        }
        if (action === 'archive') {
          if (entry.published_revision) {
            throw new ApiError(409, 'still_published', 'Unpublish before archiving');
          }
          const incoming = (
            await tx.query(
              'SELECT r.entry_id FROM cms.revision_references r JOIN cms.entries e ON e.id=r.entry_id AND (e.draft_revision=r.revision OR e.published_revision=r.revision) WHERE r.target_id=$1 AND e.archived_at IS NULL AND e.id<>$1 LIMIT 1',
              [entry.id],
            )
          ).rows[0];
          if (incoming) {
            throw new ApiError(
              409,
              'referenced_entry',
              'Active content still references this entry',
            );
          }
        }
        await tx.query(
          `UPDATE cms.entries SET archived_at=${action === 'archive' ? 'now()' : 'NULL'} WHERE id=$1`,
          [entry.id],
        );
        if (action === 'unarchive') {
          const current = await one(
            tx,
            'SELECT r.data,v.schema FROM cms.revisions r JOIN cms.model_versions v ON v.model_id=r.model_id AND v.version=r.model_version WHERE r.entry_id=$1 AND r.revision=$2',
            [entry.id, entry.draft_revision],
          );
          await validateLinks(tx, current.schema, current.data);
        }
        await audit(tx, actor.id, `entry.${action}`, entry.id);
        return { id: entry.id, archived: action === 'archive' };
      },
    );
  }

  read(
    '/v1/entries/:id/history',
    'content:read',
    'Page immutable revision history',
    async (tx, c) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.entries WHERE id=$1', [name]);
      const rawBefore = c.req.query('before');
      const rawLimit = c.req.query('limit');
      const before = integer(
        rawBefore === undefined || rawBefore === ''
          ? 2147483647
          : rawBefore.trim() === ''
            ? Number.NaN
            : Number(rawBefore),
        'before',
      );
      const limit = integer(
        rawLimit === undefined || rawLimit === ''
          ? 25
          : rawLimit.trim() === ''
            ? Number.NaN
            : Number(rawLimit),
        'limit',
        1,
        100,
      );
      const rows = (
        await tx.query(
          'SELECT entry_id,revision,model_id,model_version,data,actor,created_at FROM cms.revisions WHERE entry_id=$1 AND revision<$2 ORDER BY revision DESC LIMIT $3',
          [name, before, limit + 1],
        )
      ).rows;
      return paginate(rows, limit, 'revision');
    },
  );

  read(
    '/v1/archives',
    'content:read',
    'Discover archived records within identity grants',
    async (tx, c, actor) => {
      const { after, limit } = parseCursor(c);
      const ownerFilter =
        actor?.policy?.own_only && !actor.scopes.includes('admin') ? actor.id : null;
      const rows = (
        await tx.query(
          'SELECT id,model_id,archived_at,draft_revision FROM cms.entries WHERE archived_at IS NOT NULL AND id>$1 AND ($2::text[] IS NULL OR model_id=ANY($2)) AND ($3::text IS NULL OR owner_actor=$3) ORDER BY id LIMIT $4',
          [after, actor?.models ?? null, ownerFilter, limit + 1],
        )
      ).rows;
      return paginate(rows, limit, 'id');
    },
  );

  for (const route of ['/v1/archives', '/v1/entries/{id}/history']) {
    paths[route].get.parameters.push(
      {
        name: route.endsWith('/history') ? 'before' : 'after',
        in: 'query',
        schema: { type: route.endsWith('/history') ? 'integer' : 'string' },
      },
      {
        name: 'limit',
        in: 'query',
        schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
      },
    );
  }

  read(
    '/v1/entries/:id/references',
    'content:read',
    'Inspect draft outgoing and published incoming references',
    async (tx, c, actor) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.entries WHERE id=$1', [name]);
      const outgoingRows = (
        await tx.query(
          'SELECT r.path,r.target_id,target.model_id,target.owner_actor FROM cms.revision_references r JOIN cms.entries e ON e.id=r.entry_id AND e.draft_revision=r.revision JOIN cms.entries target ON target.id=r.target_id WHERE e.id=$1',
          [name],
        )
      ).rows;
      const incomingRows = (
        await tx.query(
          'SELECT r.entry_id,r.path,e.model_id,e.owner_actor FROM cms.revision_references r JOIN cms.entries e ON e.id=r.entry_id AND e.published_revision=r.revision WHERE r.target_id=$1',
          [name],
        )
      ).rows;
      const outgoing = [];
      for (const row of outgoingRows) {
        try {
          permitField(actor, row.path);
        } catch {
          continue;
        }
        if (canReadEntry(tx, actor, row)) {
          outgoing.push({ path: row.path, target_id: row.target_id });
        }
      }
      const incoming = [];
      for (const row of incomingRows) {
        try {
          permitField(actor, row.path);
        } catch {
          continue;
        }
        if (canReadEntry(tx, actor, row)) {
          incoming.push({ entry_id: row.entry_id, path: row.path });
        }
      }
      return { outgoing, incoming };
    },
  );

  write(
    'POST',
    '/v1/migrations/propose',
    'admin',
    'Apply a deterministic patch to explicit revisions as a reviewable changeset',
    {
      id: text,
      entries: {
        type: 'array',
        minItems: 1,
        maxItems: 50,
        items: {
          type: 'object',
          properties: { entry: text, revision: number },
          required: ['entry', 'revision'],
          additionalProperties: false,
        },
      },
      operations: patchSchema,
    },
    async (tx, b, actor) => {
      permitPatch(actor, b.operations);
      if (!Array.isArray(b.entries) || !b.entries.length || b.entries.length > 50) {
        throw new ApiError(422, 'invalid_batch', 'Select 1–50 revisions');
      }
      const targets = b.entries.map((raw: unknown) => {
        const item = object(raw);
        fields(item, ['entry', 'revision']);
        return {
          entry: id(item.entry),
          revision: integer(item.revision, 'revision'),
        };
      });
      const revisionRows = (
        await tx.query(
          `SELECT r.entry_id, r.revision, r.data
           FROM cms.revisions r
           JOIN unnest($1::text[], $2::integer[]) AS t(entry_id, revision)
             ON r.entry_id = t.entry_id AND r.revision = t.revision`,
          [
            targets.map((t: { entry: string }) => t.entry),
            targets.map((t: { revision: number }) => t.revision),
          ],
        )
      ).rows;
      const byKey = new Map(revisionRows.map(r => [`${r.entry_id}:${r.revision}`, r.data]));
      const operations = targets.map((t: { entry: string; revision: number }) => {
        const data = byKey.get(`${t.entry}:${t.revision}`);
        if (data === undefined) {
          throw new ApiError(404, 'not_found', 'Resource not found');
        }
        return {
          action: 'entry.replace',
          entry: t.entry,
          expected_revision: t.revision,
          data: applyPatch(data, b.operations),
        };
      });
      return propose(tx, id(b.id), operations, actor.id);
    },
  );
}
