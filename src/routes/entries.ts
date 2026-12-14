import { entryStructure } from '../entry-structure.js';
import type { Context } from 'hono';
import type { RouteKit } from '../router.js';
import { DELIVERY, deliveryCaller } from '../router.js';
import type { Sql } from '../db.js';
import type { Principal } from '../auth.js';
import { approvalRequired, permitModels } from '../access.js';
import { audit, managementEntry, one, save } from '../content.js';
import { ApiError } from '../errors.js';
import { applyPatch } from '../patch.js';
import { canReadEntry, permitField, permitPatch, readable } from '../policies.js';
import {
  assertDeliveryLevel,
  deliveryContext,
  readEntriesBatch,
  readEntry,
  routeRedactor,
} from '../query.js';
import { toEntry } from '../shapes.js';
import { validateLinks, validatePublicationLinks } from '../structure.js';
import {
  decodeTimeCursor,
  generateId,
  json,
  localeCode,
  number,
  paginate,
  parseCursor,
  patchSchema,
  queryEnum,
  text,
  timePage,
} from '../utils.js';
import { fields, id, integer, object } from '../validation.js';
import { batch, diff, propose } from '../workflows.js';

const STATUSES = ['draft', 'published', 'draft_changes', 'archived'] as const;
const limitParam = {
  name: 'limit',
  in: 'query',
  schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
};

const ownerFilter = (actor?: Principal) =>
  actor?.policy?.own_only && !actor.scopes.includes('admin') ? actor.id : null;

export async function assertSingletonVacant(tx: Sql, model: string, except?: string) {
  const singleton = await tx.query(
    "SELECT id FROM cms.models WHERE id=$1 AND kind='singleton' FOR UPDATE",
    [model],
  );
  if (!singleton.rows.length) {
    return;
  }
  const existing = (
    await tx.query(
      `SELECT id FROM cms.entries
       WHERE model_id=$1 AND archived_at IS NULL AND id IS DISTINCT FROM $2 LIMIT 1`,
      [model, except ?? null],
    )
  ).rows[0];
  if (existing) {
    throw new ApiError(409, 'singleton_exists', 'This singleton model already has an entry', {
      entry: existing.id,
    });
  }
}

async function lockedEntry(tx: Sql, c: Context) {
  return one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [id(c.req.param('id'))]);
}

function expectRevision(entry: Record<string, any>, expected: unknown) {
  if (entry.draft_revision !== integer(expected, 'expected_revision')) {
    throw new ApiError(409, 'revision_conflict', 'Draft changed; refetch before retrying', {
      current_revision: entry.draft_revision,
    });
  }
}

type LifecycleAction = 'archive' | 'unarchive' | 'unpublish';

// The router supplies the transaction and checks model and ownership grants for every ID.
// Lock in a consistent order, then validate dependencies against the entire selection.
async function transitionEntries(
  tx: Sql,
  actor: Principal,
  action: LifecycleAction,
  input: unknown,
) {
  const selection = batch(input);
  const publication = action === 'unpublish';
  const key = publication ? 'expected_published_revision' : 'expected_revision';
  const expected = new Map(
    selection.map(item => {
      fields(item, ['entry', key]);
      return [item.entry, integer(item[key], key)] as const;
    }),
  );
  const ids = [...expected.keys()];
  const rows = (
    await tx.query('SELECT * FROM cms.entries WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [
      ids,
    ])
  ).rows;
  if (rows.length !== ids.length) throw new ApiError(404, 'not_found', 'Entry not found');
  for (const row of rows) {
    if (publication) {
      if (row.published_revision !== expected.get(row.id))
        throw new ApiError(409, 'publication_conflict', 'Published revision changed', {
          entry: row.id,
          current_revision: row.published_revision,
        });
    } else {
      expectRevision(row, expected.get(row.id));
      if (action === 'archive' && row.published_revision)
        throw new ApiError(409, 'still_published', 'Unpublish before archiving');
    }
  }
  if (publication && (await approvalRequired(tx)))
    throw new ApiError(
      409,
      'approval_required',
      'Use an independently approved release to unpublish',
    );
  if (action !== 'unarchive') {
    const dependent = (
      await tx.query(
        `SELECT r.entry_id,e.model_id,e.owner_actor FROM cms.revision_references r
   JOIN cms.entries e ON e.id=r.entry_id
   WHERE r.target_id=ANY($1::text[]) AND NOT(r.entry_id=ANY($1::text[])) AND e.archived_at IS NULL
   AND (e.published_revision=r.revision OR ($2::boolean AND e.draft_revision=r.revision)) LIMIT 1`,
        [ids, !publication],
      )
    ).rows[0];
    if (dependent) {
      if (!publication)
        throw new ApiError(409, 'referenced_entry', 'Active content still references this entry');
      throw new ApiError(
        409,
        'referenced_by_published',
        'Published content still references this entry',
        canReadEntry(tx, actor, dependent) ? { entry: dependent.entry_id } : undefined,
      );
    }
  }
  // Activate all restored records before validating links between them.
  for (const row of rows) {
    if (publication)
      await tx.query('UPDATE cms.entries SET published_revision=NULL WHERE id=$1', [row.id]);
    else
      await tx.query(
        `UPDATE cms.entries SET archived_at=${action === 'archive' ? 'now()' : 'NULL'} WHERE id=$1`,
        [row.id],
      );
  }
  for (const row of rows) {
    if (action === 'unarchive') {
      await assertSingletonVacant(tx, row.model_id, row.id);
      const current = await one(
        tx,
        'SELECT r.data,v.schema FROM cms.revisions r JOIN cms.model_versions v ON v.model_id=r.model_id AND v.version=r.model_version WHERE r.entry_id=$1 AND r.revision=$2',
        [row.id, row.draft_revision],
      );
      await validateLinks(tx, current.schema, current.data);
    }
    await audit(
      tx,
      actor.id,
      'entry.' + action,
      row.id,
      publication ? { revision: row.published_revision } : undefined,
    );
  }
  return { entries: ids };
}

export function registerEntries({ read, write, paths }: RouteKit) {
  read(
    '/v1/entries',
    'content:read',
    'List draft entries with filters and cursor pagination',
    async (tx, c, actor) => {
      const limit = integer(
        c.req.query('limit') ? Number(c.req.query('limit')) : 25,
        'limit',
        1,
        100,
      );
      const model = c.req.query('model') ? id(c.req.query('model')) : null;
      if (actor && model) {
        permitModels(actor, [model]);
      }
      const status = queryEnum(c.req.query('status'), STATUSES, 'status');
      const locale = c.req.query('locale') ? localeCode(c.req.query('locale')) : null;
      const translationKey = c.req.query('translation_key')
        ? id(c.req.query('translation_key'))
        : null;
      const sort = queryEnum(c.req.query('sort'), ['id', 'updated_at'] as const, 'sort') ?? 'id';
      const params: unknown[] = [
        model,
        actor?.models ?? null,
        ownerFilter(actor),
        locale,
        translationKey,
        status,
      ];
      const add = (value: unknown) => `$${params.push(value)}`;
      const predicates = [
        '($1::text IS NULL OR e.model_id=$1)',
        '($2::text[] IS NULL OR e.model_id=ANY($2))',
        '($3::text IS NULL OR e.owner_actor=$3)',
        '($4::text IS NULL OR e.locale=$4)',
        '($5::text IS NULL OR e.translation_key=$5)',
        `CASE $6::text
           WHEN 'archived' THEN e.archived_at IS NOT NULL
           WHEN 'draft' THEN e.archived_at IS NULL AND e.published_revision IS NULL
           WHEN 'published' THEN e.archived_at IS NULL AND e.published_revision=e.draft_revision
           WHEN 'draft_changes' THEN e.archived_at IS NULL AND e.published_revision<>e.draft_revision
           ELSE e.archived_at IS NULL
         END`,
      ];
      let order: string;
      if (sort === 'updated_at') {
        const cursor = decodeTimeCursor(c.req.query('after'));
        if (cursor) {
          const at = add(cursor.at);
          predicates.push(
            `(e.updated_at < ${at}::timestamptz OR (e.updated_at = ${at}::timestamptz AND e.id > ${add(cursor.id)}))`,
          );
        }
        order = 'e.updated_at DESC, e.id ASC';
      } else {
        const after = c.req.query('after') ? id(c.req.query('after')) : '';
        predicates.push(`e.id > ${add(after)}`);
        order = 'e.id';
      }
      const rows = (
        await tx.query(
          `SELECT e.*, e.updated_at::text AS cursor_at,
                  r.entry_id, r.revision, r.model_id, r.model_version, r.data, r.actor,
                  r.created_at AS revision_created_at, rt.path AS route_path
           FROM cms.entries e
           JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=e.draft_revision
           LEFT JOIN cms.revision_routes rt ON rt.entry_id=r.entry_id AND rt.revision=r.revision
           WHERE ${predicates.join(' AND ')}
           ORDER BY ${order}
           LIMIT ${add(limit + 1)}`,
          params,
        )
      ).rows;
      const urlFor = await routeRedactor(tx, actor, rows as any);
      const shaped = rows.map(row => {
        const data = readable(actor, row.data);
        return {
          ...toEntry(
            { ...row, data, created_at: row.revision_created_at },
            row,
            urlFor(row, data),
            'management',
          ),
          cursor_at: row.cursor_at,
        };
      });
      if (sort === 'updated_at') {
        return timePage(shaped, limit, 'cursor_at');
      }
      const page = paginate(shaped, limit, 'id');
      return { ...page, items: page.items.map(({ cursor_at: _c, ...item }) => item) };
    },
  );
  paths['/v1/entries'].get.parameters.push(
    limitParam,
    { name: 'after', in: 'query', schema: text },
    { name: 'model', in: 'query', schema: text },
    { name: 'status', in: 'query', schema: { enum: STATUSES } },
    { name: 'locale', in: 'query', schema: text },
    { name: 'translation_key', in: 'query', schema: text },
    { name: 'sort', in: 'query', schema: { enum: ['id', 'updated_at'], default: 'id' } },
  );

  read(
    '/v1/content',
    DELIVERY,
    'List published entries visible to the caller with cursor pagination',
    async (tx, c) => {
      const { after, limit } = parseCursor(c);
      const model = c.req.query('model') ? id(c.req.query('model')) : null;
      const context = deliveryContext(deliveryCaller(c));
      const actor = context.actor;
      if (actor && model) {
        permitModels(actor, [model]);
      }
      const ids = (
        await tx.query(
          `SELECT e.id
           FROM cms.entries e
           JOIN cms.models m ON m.id=e.model_id
           WHERE e.id > $1
             AND ($2::text IS NULL OR e.model_id=$2)
             AND ($4::text[] IS NULL OR e.model_id=ANY($4))
             AND ($5::text IS NULL OR e.owner_actor=$5)
             AND m.delivery = ANY($6::text[])
             AND e.archived_at IS NULL
             AND e.published_revision IS NOT NULL
           ORDER BY e.id
           LIMIT $3`,
          [
            after,
            model,
            limit + 1,
            actor?.models ?? null,
            ownerFilter(actor),
            context.delivery!.levels,
          ],
        )
      ).rows.map(row => row.id as string);
      const entries = await readEntriesBatch(tx, ids.slice(0, limit), context);
      return {
        items: ids
          .slice(0, limit)
          .map(name => entries.get(name))
          .filter(Boolean),
        next_cursor: ids.length > limit ? ids[limit - 1] : null,
      };
    },
  );
  paths['/v1/content'].get.parameters.push(
    limitParam,
    { name: 'after', in: 'query', schema: text },
    { name: 'model', in: 'query', schema: text },
  );

  write(
    'POST',
    '/v1/entries',
    'content:write',
    'Create an unpublished entry; singleton IDs default to the model ID',
    { id: text, model: text, data: json },
    async (tx, b, actor) => {
      const model = await one(tx, 'SELECT id, kind FROM cms.models WHERE id=$1', [id(b.model)]);
      const name =
        b.id === undefined
          ? model.kind === 'singleton'
            ? model.id
            : generateId(model.id)
          : id(b.id);
      if (model.kind === 'singleton') {
        await assertSingletonVacant(tx, model.id);
      }
      await tx.query('INSERT INTO cms.entries(id,model_id,draft_revision) VALUES ($1,$2,1)', [
        name,
        model.id,
      ]);
      await save(tx, { id: name, model_id: model.id, draft_revision: 0 }, b.data, actor.id);
      await audit(tx, actor.id, 'entry.create', name, { revision: 1 });
      return managementEntry(tx, name, 1, actor);
    },
    ['model', 'data'],
  );

  read(
    '/v1/entries/:id',
    'content:read',
    'Read the latest draft with its publication pointer',
    (tx, c, actor) => managementEntry(tx, id(c.req.param('id')), undefined, actor),
  );

  read(
    '/v1/entries/:id/structure',
    'content:read',
    'Inspect a draft’s ordered block keys, concrete edit paths, placement rules, registered fields and revision for an entry.patch proposal',
    (tx, c, actor) => entryStructure(tx, id(c.req.param('id')), actor),
  );

  write(
    'PUT',
    '/v1/entries/:id',
    'content:write',
    'Replace draft data using optimistic concurrency',
    { expected_revision: number, data: json },
    async (tx, b, actor, c) => {
      const entry = await lockedEntry(tx, c);
      expectRevision(entry, b.expected_revision);
      const result = await save(tx, entry, b.data, actor.id);
      await audit(tx, actor.id, 'entry.update', entry.id, { revision: result.revision });
      return managementEntry(tx, entry.id, result.revision, actor);
    },
  );

  write(
    'PATCH',
    '/v1/entries/:id',
    'content:write',
    'Apply atomic field and stable-key block edits',
    { expected_revision: number, operations: patchSchema },
    async (tx, b, actor, c) => {
      permitPatch(actor, b.operations);
      const entry = await lockedEntry(tx, c);
      expectRevision(entry, b.expected_revision);
      const previous = await one(
        tx,
        'SELECT data FROM cms.revisions WHERE entry_id=$1 AND revision=$2',
        [entry.id, entry.draft_revision],
      );
      const result = await save(tx, entry, applyPatch(previous.data, b.operations), actor.id);
      await audit(tx, actor.id, 'entry.patch', entry.id, { revision: result.revision });
      return managementEntry(tx, entry.id, result.revision, actor);
    },
  );

  read(
    '/v1/entries/:id/revisions/:revision',
    'content:read',
    'Read an immutable content revision',
    (tx, c, actor) =>
      managementEntry(
        tx,
        id(c.req.param('id')),
        integer(Number(c.req.param('revision')), 'revision'),
        actor,
      ),
  );

  read(
    '/v1/entries/:id/diff',
    'content:read',
    'Compare two revisions; defaults to published against the current draft',
    async (tx, c, actor) => {
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1', [id(c.req.param('id'))]);
      const parse = (name: 'from' | 'to', fallback: number | null) => {
        const raw = c.req.query(name);
        return raw === undefined || raw === '' ? fallback : integer(Number(raw), name);
      };
      const from = parse('from', entry.published_revision ?? null);
      const to = parse('to', entry.draft_revision)!;
      const load = async (rev: number | null) =>
        rev === null
          ? {}
          : (
              await one(tx, 'SELECT data FROM cms.revisions WHERE entry_id=$1 AND revision=$2', [
                entry.id,
                rev,
              ])
            ).data;
      return {
        id: entry.id,
        model: entry.model_id,
        from,
        to,
        changes: diff(readable(actor, await load(from)), readable(actor, await load(to))),
      };
    },
  );
  paths['/v1/entries/{id}/diff'].get.parameters.push(
    { name: 'from', in: 'query', schema: { type: 'integer', minimum: 1 } },
    { name: 'to', in: 'query', schema: { type: 'integer', minimum: 1 } },
  );

  write(
    'POST',
    '/v1/entries/:id/restore',
    'content:write',
    'Restore historical data as a new draft, validating against the latest schema',
    { expected_revision: number, source_revision: number },
    async (tx, b, actor, c) => {
      const entry = await lockedEntry(tx, c);
      expectRevision(entry, b.expected_revision);
      const source = await one(
        tx,
        'SELECT revision,data FROM cms.revisions WHERE entry_id=$1 AND revision=$2',
        [entry.id, integer(b.source_revision, 'source_revision')],
      );
      const result = await save(tx, entry, source.data, actor.id);
      await audit(tx, actor.id, 'entry.restore', entry.id, {
        source_revision: source.revision,
        revision: result.revision,
      });
      return managementEntry(tx, entry.id, result.revision, actor);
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
      const entry = await lockedEntry(tx, c);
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
      const target = await one(
        tx,
        'SELECT revision FROM cms.revisions WHERE entry_id=$1 AND revision=$2',
        [entry.id, integer(b.revision, 'revision')],
      );
      try {
        await validatePublicationLinks(tx, new Map([[entry.id, target.revision]]));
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
        target.revision,
      ]);
      await audit(tx, actor.id, 'entry.publish', entry.id, { revision: target.revision });
      return managementEntry(tx, entry.id, target.revision, actor);
    },
  );

  write(
    'POST',
    '/v1/entries/:id/unpublish',
    'content:publish',
    'Remove an entry from delivery without changing its draft',
    { expected_published_revision: number },
    async (tx, b, actor, c) => {
      const entry = id(c.req.param('id'));
      await transitionEntries(tx, actor, 'unpublish', [
        { entry, expected_published_revision: b.expected_published_revision },
      ]);
      return managementEntry(tx, entry, undefined, actor);
    },
  );

  read(
    '/v1/content/:id',
    DELIVERY,
    'Delivery: one published entry, subject to its model delivery level',
    async (tx, c) => {
      const name = id(c.req.param('id'));
      const context = deliveryContext(deliveryCaller(c));
      const level = (
        await tx.query(
          `SELECT m.delivery FROM cms.entries e JOIN cms.models m ON m.id=e.model_id
           WHERE e.id=$1 AND e.published_revision IS NOT NULL AND e.archived_at IS NULL`,
          [name],
        )
      ).rows[0];
      if (!level) {
        throw new ApiError(404, 'not_found', 'Resource not found');
      }
      assertDeliveryLevel(context.delivery!, level.delivery);
      const result = await readEntry(tx, name, context);
      if (!result) {
        throw new ApiError(404, 'not_found', 'Resource not found');
      }
      return result;
    },
  );

  read(
    '/v1/singletons/:model',
    'content:read',
    'Read the current draft of a singleton model',
    async (tx, c, actor) => {
      const model = await one(tx, 'SELECT id, kind FROM cms.models WHERE id=$1', [
        id(c.req.param('model')),
      ]);
      if (actor) {
        permitModels(actor, [model.id]);
      }
      if (model.kind !== 'singleton') {
        throw new ApiError(422, 'not_singleton', 'This model is a collection');
      }
      const entry = await one(
        tx,
        'SELECT * FROM cms.entries WHERE model_id=$1 AND archived_at IS NULL ORDER BY created_at, id LIMIT 1',
        [model.id],
      );
      if (!canReadEntry(tx, actor, entry)) {
        throw new ApiError(404, 'not_found', 'Resource not found');
      }
      return managementEntry(tx, entry.id, undefined, actor);
    },
  );

  read(
    '/v1/content/singletons/:model',
    DELIVERY,
    'Delivery: the published entry of a singleton model',
    async (tx, c) => {
      const context = deliveryContext(deliveryCaller(c));
      const model = await one(tx, 'SELECT id, kind, delivery FROM cms.models WHERE id=$1', [
        id(c.req.param('model')),
      ]);
      if (context.actor) {
        permitModels(context.actor, [model.id]);
      }
      if (model.kind !== 'singleton') {
        throw new ApiError(422, 'not_singleton', 'This model is a collection');
      }
      assertDeliveryLevel(context.delivery!, model.delivery);
      const entry = (
        await tx.query(
          'SELECT id FROM cms.entries WHERE model_id=$1 AND archived_at IS NULL AND published_revision IS NOT NULL ORDER BY created_at, id LIMIT 1',
          [model.id],
        )
      ).rows[0];
      const result = entry ? await readEntry(tx, entry.id, context) : null;
      if (!result) {
        throw new ApiError(404, 'not_found', 'Resource not found');
      }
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

  for (const action of ['archive', 'unarchive', 'unpublish'] as const) {
    const publishing = action === 'unpublish';
    const key = publishing ? 'expected_published_revision' : 'expected_revision';
    write(
      'POST',
      '/v1/bulk/' + action,
      publishing ? 'content:publish' : 'content:write',
      'Atomically ' + action + ' up to 50 entries',
      {
        entries: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['entry', key],
            properties: { entry: text, [key]: number },
          },
        },
      },
      (tx, b, actor) => transitionEntries(tx, actor, action, b.entries),
    );
    if (action !== 'unpublish') {
      write(
        'POST',
        '/v1/entries/:id/' + action,
        'content:write',
        (action === 'archive' ? 'Archive' : 'Restore archived') +
          ' content without destroying history',
        { expected_revision: number },
        async (tx, b, actor, c) => {
          const entry = id(c.req.param('id'));
          await transitionEntries(tx, actor, action, [
            { entry, expected_revision: b.expected_revision },
          ]);
          return { id: entry, archived: action === 'archive' };
        },
      );
    }
  }

  read(
    '/v1/entries/:id/history',
    'content:read',
    'Page immutable revision history',
    async (tx, c, actor) => {
      const name = id(c.req.param('id'));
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
      const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1', [name]);
      const rows = (
        await tx.query(
          `SELECT r.entry_id,r.revision,r.model_id,r.model_version,r.data,r.actor,r.created_at,rt.path AS route_path
           FROM cms.revisions r
           LEFT JOIN cms.revision_routes rt ON rt.entry_id=r.entry_id AND rt.revision=r.revision
           WHERE r.entry_id=$1 AND r.revision<$2 ORDER BY r.revision DESC LIMIT $3`,
          [name, before, limit + 1],
        )
      ).rows;
      const urlFor = await routeRedactor(tx, actor, rows as any);
      const page = paginate(rows, limit, 'revision');
      return {
        items: page.items.map(row => {
          const data = readable(actor, row.data);
          return {
            ...toEntry({ ...row, data }, entry, urlFor(row, data), 'management'),
            revision_created_at: row.created_at,
          };
        }),
        next_cursor: page.next_cursor,
      };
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
          'SELECT id,model_id AS model,archived_at,draft_revision FROM cms.entries WHERE archived_at IS NOT NULL AND id>$1 AND ($2::text[] IS NULL OR model_id=ANY($2)) AND ($3::text IS NULL OR owner_actor=$3) ORDER BY id LIMIT $4',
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
          outgoing.push({ path: row.path, entry: row.target_id });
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
          incoming.push({ entry: row.entry_id, path: row.path });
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
      return propose(tx, b.id === undefined ? generateId('cs') : id(b.id), operations, actor.id);
    },
    ['entries', 'operations'],
  );
}
