import { hash } from './pure.js';
import type { Sql } from './db.js';
import type { Principal } from './auth.js';
import { ApiError } from './errors.js';
import { collectLinks } from './structure.js';
import { object, fields, id, integer } from './validation.js';
import { pointer, valueAt } from './patch.js';
import { readable, permitField, canReadEntry } from './policies.js';
import { routePath } from './links.js';
import type { PreviewPerspective } from './preview.js';

export type ReadContext = {
  actor?: Principal;
  manifest?: Record<string, number>;
  perspective?: PreviewPerspective;
};

export async function resolveVisibleRevisions(
  tx: Sql,
  entryIds: string[],
  context: ReadContext,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (entryIds.length === 0) {
    return result;
  }

  if (context.perspective) {
    const p = context.perspective;
    if (p.kind === 'live') {
      const rows = (
        await tx.query(
          `SELECT e.id AS entry_id,
                  CASE WHEN e.id = $2 THEN e.draft_revision ELSE e.published_revision END AS revision
           FROM cms.entries e
           WHERE e.id = ANY($1::text[])
             AND e.archived_at IS NULL
             AND (e.id = $2 OR e.published_revision IS NOT NULL)`,
          [entryIds, p.rootEntryId],
        )
      ).rows;
      for (const row of rows) {
        if (row.revision !== null && row.revision !== undefined) {
          result.set(row.entry_id, Number(row.revision));
        }
      }
      return result;
    }

    if (p.kind === 'snapshot') {
      const rows = (
        await tx.query(
          `SELECT e.id AS entry_id,
                  CASE WHEN e.id = $2 THEN $3::integer ELSE ph.revision END AS revision
           FROM cms.entries e
           LEFT JOIN cms.publication_history ph
             ON ph.entry_id = e.id
            AND ph.valid_from <= $4
            AND (ph.valid_to IS NULL OR ph.valid_to > $4)
           WHERE e.id = ANY($1::text[])
             AND (e.id = $2 OR ph.revision IS NOT NULL)`,
          [entryIds, p.rootEntryId, p.rootRevision, p.baselineVersion],
        )
      ).rows;
      for (const row of rows) {
        if (row.revision !== null && row.revision !== undefined) {
          result.set(row.entry_id, Number(row.revision));
        }
      }
      return result;
    }

    const rows = (
      await tx.query(
        `SELECT e.id AS entry_id,
                COALESCE(rel.revision, ph.revision) AS revision
         FROM cms.entries e
         LEFT JOIN cms.release_entries rel
           ON rel.release_id = $2 AND rel.entry_id = e.id
         LEFT JOIN cms.publication_history ph
           ON ph.entry_id = e.id
          AND ph.valid_from <= $3
          AND (ph.valid_to IS NULL OR ph.valid_to > $3)
         WHERE e.id = ANY($1::text[])
           AND COALESCE(rel.revision, ph.revision) IS NOT NULL`,
        [entryIds, p.releaseId, p.baselineVersion],
      )
    ).rows;
    for (const row of rows) {
      if (row.revision !== null && row.revision !== undefined) {
        result.set(row.entry_id, Number(row.revision));
      }
    }
    return result;
  }

  if (context.manifest) {
    for (const entryId of entryIds) {
      if (Object.hasOwn(context.manifest, entryId)) {
        const rev = context.manifest[entryId];
        if (rev !== null && rev !== undefined) {
          result.set(entryId, Number(rev));
        }
      }
    }
    return result;
  }

  const column = context.actor ? 'draft_revision' : 'published_revision';
  const rows = (
    await tx.query(
      `SELECT id AS entry_id, ${column} AS revision
       FROM cms.entries
       WHERE id = ANY($1::text[])
         AND archived_at IS NULL
         AND ${column} IS NOT NULL`,
      [entryIds],
    )
  ).rows;
  for (const row of rows) {
    result.set(row.entry_id, Number(row.revision));
  }
  return result;
}

const FILTER_OPS: Record<string, string> = {
  eq: '=',
  ne: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  contains: '@>',
};

export function compileFilter(raw: unknown, params: unknown[], actor?: Principal): string {
  let count = 0;
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  const walk = (value: unknown, depth: number): string => {
    if (++count > 40 || depth > 6) {
      throw new ApiError(422, 'query_too_complex', 'Filters exceed the query complexity budget');
    }
    const filter = object(value);
    fields(filter, ['and', 'or', 'path', 'op', 'value']);

    if (filter.and || filter.or) {
      if ((filter.and && filter.or) || filter.path || filter.op) {
        throw new ApiError(422, 'invalid_filter', 'Choose one filter form');
      }
      const list = filter.and ?? filter.or;
      if (!Array.isArray(list) || !list.length || list.length > 20) {
        throw new ApiError(422, 'invalid_filter', 'Use 1–20 predicates');
      }
      return `(${list.map(item => walk(item, depth + 1)).join(filter.and ? ' AND ' : ' OR ')})`;
    }

    const path = pointer(filter.path);
    permitField(actor, filter.path);
    const column = `r.data #> ${add(path)}::text[]`;

    if (filter.op === 'exists') {
      if (typeof filter.value !== 'boolean') {
        throw new ApiError(422, 'invalid_filter', 'exists requires a boolean');
      }
      return `(${column}) IS ${filter.value ? 'NOT ' : ''}NULL`;
    }
    if (!Object.hasOwn(filter, 'value')) {
      throw new ApiError(422, 'invalid_filter', 'Filter requires a value');
    }
    if (FILTER_OPS[filter.op]) {
      return `(${column}) ${FILTER_OPS[filter.op]} ${add(JSON.stringify(filter.value))}::jsonb`;
    }
    if (filter.op === 'in') {
      if (!Array.isArray(filter.value) || !filter.value.length || filter.value.length > 100) {
        throw new ApiError(422, 'invalid_filter', 'in requires 1–100 values');
      }
      const encoded = filter.value.map((v: unknown) => JSON.stringify(v));
      return `(${column}) = ANY(${add(encoded)}::jsonb[])`;
    }
    if (filter.op === 'text') {
      if (typeof filter.value !== 'string' || filter.value.length > 500) {
        throw new ApiError(422, 'invalid_filter', 'text requires a short string');
      }
      return `strpos(lower((${column}) #>> '{}'),lower(${add(filter.value)}))>0`;
    }
    throw new ApiError(422, 'invalid_filter', 'Unknown filter operator');
  };

  return raw === undefined ? 'TRUE' : walk(raw, 0);
}

function selectedData(data: Record<string, any>, select: unknown, actor?: Principal) {
  const visible = readable(actor, data);
  if (select === undefined) {
    return visible;
  }
  if (!Array.isArray(select) || select.length > 100 || select.some(p => typeof p !== 'string')) {
    throw new ApiError(422, 'invalid_select', 'select must be an array of JSON pointers');
  }

  const result: Record<string, unknown> = {};
  for (const path of select) {
    permitField(actor, path);
    const parts = pointer(path);
    const value = valueAt(visible, path);
    if (value === undefined) {
      continue;
    }

    let at: any = result;
    for (const [index, part] of parts.slice(0, -1).entries()) {
      if (at[part] !== undefined && (typeof at[part] !== 'object' || at[part] === null)) {
        throw new ApiError(422, 'invalid_select', 'Overlapping projection paths');
      }
      at = at[part] ??= /^[0-9]+$/.test(parts[index + 1] ?? '') ? [] : {};
    }
    at[parts.at(-1)!] = value;
  }
  return result;
}

export async function readEntry(
  tx: Sql,
  name: string,
  context: ReadContext,
): Promise<Record<string, any> | null> {
  return (await readEntriesBatch(tx, [name], context)).get(name) ?? null;
}

export async function readEntriesBatch(
  tx: Sql,
  names: string[],
  context: ReadContext,
): Promise<Map<string, Record<string, any>>> {
  const results = new Map<string, Record<string, any>>();
  if (names.length === 0) {
    return results;
  }

  const entryRows = (
    await tx.query('SELECT * FROM cms.entries WHERE id = ANY($1::text[])', [names])
  ).rows;

  const readableEntries: Record<string, any>[] = [];
  for (const entry of entryRows) {
    if (await canReadEntry(tx, context.actor, entry)) {
      readableEntries.push(entry);
    }
  }

  let perspectiveRevisions: Map<string, number> | null = null;
  if (context.perspective && context.perspective.kind !== 'live' && readableEntries.length > 0) {
    const p = context.perspective;
    const lookupIds =
      p.kind === 'snapshot'
        ? readableEntries
            .map(entry => entry.id as string)
            .filter(entryId => entryId !== p.rootEntryId)
        : readableEntries.map(entry => entry.id as string);
    if (lookupIds.length > 0) {
      perspectiveRevisions = await resolveVisibleRevisions(tx, lookupIds, context);
    }
  }

  const visible: Array<{ entry: Record<string, any>; rev: number }> = [];
  for (const entry of readableEntries) {
    let rev: number | null | undefined;
    if (context.perspective) {
      if (context.perspective.kind === 'live') {
        rev = entry.archived_at
          ? null
          : entry.id === context.perspective.rootEntryId
            ? entry.draft_revision
            : entry.published_revision;
      } else if (
        context.perspective.kind === 'snapshot' &&
        entry.id === context.perspective.rootEntryId
      ) {
        rev = context.perspective.rootRevision;
      } else {
        rev = perspectiveRevisions?.get(entry.id);
      }
    } else if (context.manifest) {
      rev = Object.hasOwn(context.manifest, entry.id) ? context.manifest[entry.id] : null;
    } else {
      rev = entry.archived_at
        ? null
        : context.actor
          ? entry.draft_revision
          : entry.published_revision;
    }
    if (!rev) {
      continue;
    }
    visible.push({ entry, rev });
  }

  if (visible.length === 0) {
    return results;
  }

  const visibleIds = visible.map(item => item.entry.id as string);
  const visibleRevs = visible.map(item => item.rev);

  const fetchedRows = (
    await tx.query(
      `SELECT r.entry_id, r.revision, r.model_id, r.model_version, r.data, r.created_at, rt.path AS route_path
       FROM cms.revisions r
       JOIN unnest($1::text[], $2::integer[]) AS v(entry_id, revision)
         ON r.entry_id = v.entry_id AND r.revision = v.revision
       LEFT JOIN cms.revision_routes rt
         ON rt.entry_id = r.entry_id AND rt.revision = r.revision`,
      [visibleIds, visibleRevs],
    )
  ).rows;

  const rowByEntryId = new Map<string, Record<string, any>>();
  for (const fetched of fetchedRows) {
    rowByEntryId.set(fetched.entry_id, fetched);
  }

  const needsRouteRedaction = Boolean(
    context.actor?.policy?.read_fields && !context.actor.scopes.includes('admin'),
  );

  const schemaByModelVersion = new Map<string, Record<string, any>>();
  if (needsRouteRedaction) {
    const modelIds: string[] = [];
    const modelVersions: number[] = [];
    const seenModels = new Set<string>();

    for (const { entry } of visible) {
      const fetched = rowByEntryId.get(entry.id);
      if (!fetched?.route_path) {
        continue;
      }
      const key = `${fetched.model_id}@${fetched.model_version}`;
      if (!seenModels.has(key)) {
        seenModels.add(key);
        modelIds.push(fetched.model_id);
        modelVersions.push(fetched.model_version);
      }
    }

    if (modelIds.length > 0) {
      const modelRows = (
        await tx.query(
          `SELECT mv.model_id, mv.version, mv.schema
           FROM cms.model_versions mv
           JOIN unnest($1::text[], $2::integer[]) AS m(model_id, version)
             ON mv.model_id = m.model_id AND mv.version = m.version`,
          [modelIds, modelVersions],
        )
      ).rows;
      for (const modelRow of modelRows) {
        schemaByModelVersion.set(`${modelRow.model_id}@${modelRow.version}`, modelRow.schema);
      }
    }
  }

  for (const { entry } of visible) {
    const fetched = rowByEntryId.get(entry.id);
    if (!fetched) {
      continue;
    }

    const { route_path, ...row } = fetched;
    const visibleData = readable(context.actor, row.data);
    let url: string | null = route_path ?? null;

    if (url && needsRouteRedaction) {
      const schema = schemaByModelVersion.get(`${row.model_id}@${row.model_version}`);
      if (!schema || !collectLinks(schema, visibleData).some(link => link.route)) {
        url = null;
      }
    }

    results.set(entry.id, {
      ...row,
      data: visibleData,
      url,
      locale: entry.locale,
      translation_key: entry.translation_key,
      source: { entry: row.entry_id, revision: row.revision, field_base: '/data' },
    });
  }

  return results;
}

export async function expandEntries(
  tx: Sql,
  rows: Record<string, any>[],
  context: ReadContext,
  depth: number,
  include?: string[],
) {
  const included: Record<string, any> = {};
  const links: Record<string, any> = {};
  const visited = new Set(rows.map(r => r.entry_id));
  const targetCache = new Map<string, Record<string, any> | null>();
  let examined = 0;

  let frontier = rows;
  let level = 0;

  while (frontier.length > 0) {
    const frontierIds: string[] = [];
    const frontierRevs: number[] = [];
    const seenPairs = new Set<string>();

    for (const row of frontier) {
      const pairKey = `${row.entry_id}:${row.revision}`;
      if (!seenPairs.has(pairKey)) {
        seenPairs.add(pairKey);
        frontierIds.push(row.entry_id);
        frontierRevs.push(row.revision);
      }
    }

    const linksOnly = level >= depth;
    const refRows = (
      await tx.query(
        `SELECT r.entry_id, r.revision, r.path, r.target_id, r.kind, r.fragment
         FROM cms.revision_references r
         JOIN unnest($1::text[], $2::integer[]) AS f(entry_id, revision)
           ON r.entry_id = f.entry_id AND r.revision = f.revision
         ${linksOnly ? "WHERE r.kind = 'link'" : ''}
         ORDER BY r.entry_id, r.path`,
        [frontierIds, frontierRevs],
      )
    ).rows;

    const refsByPair = new Map<string, Record<string, any>[]>();
    for (const ref of refRows) {
      const pairKey = `${ref.entry_id}:${ref.revision}`;
      let list = refsByPair.get(pairKey);
      if (!list) {
        list = [];
        refsByPair.set(pairKey, list);
      }
      list.push(ref);
    }

    const activeRefs: Array<{ row: Record<string, any>; ref: Record<string, any> }> = [];
    const missingTargetIds: string[] = [];
    const missingTargetSet = new Set<string>();

    for (const row of frontier) {
      const refs = refsByPair.get(`${row.entry_id}:${row.revision}`) ?? [];
      for (const ref of refs) {
        if (include && !include.some(p => ref.path === p || ref.path.startsWith(`${p}/`))) {
          continue;
        }
        if (valueAt(row.data, ref.path) === undefined) {
          continue;
        }
        if (++examined > 100) {
          throw new ApiError(
            422,
            'expansion_limit',
            'Reference expansion exceeds 100 edges; reduce depth or include paths',
          );
        }
        activeRefs.push({ row, ref });
        if (!targetCache.has(ref.target_id) && !missingTargetSet.has(ref.target_id)) {
          missingTargetSet.add(ref.target_id);
          missingTargetIds.push(ref.target_id);
        }
      }
    }

    if (missingTargetIds.length > 0) {
      const fetchedTargets = await readEntriesBatch(tx, missingTargetIds, context);
      for (const targetId of missingTargetIds) {
        targetCache.set(targetId, fetchedTargets.get(targetId) ?? null);
      }
    }

    const nextFrontier: Record<string, any>[] = [];
    for (const { row, ref } of activeRefs) {
      const target = targetCache.get(ref.target_id) ?? null;
      if (ref.kind === 'link') {
        (links[row.entry_id] ??= {})[ref.path] = {
          entry: ref.target_id,
          href: target?.url
            ? target.url + (ref.fragment ? `#${encodeURIComponent(ref.fragment)}` : '')
            : null,
          status: target?.url ? 'resolved' : 'unavailable',
        };
      }
      if (target && level < depth && !visited.has(target.entry_id)) {
        visited.add(target.entry_id);
        included[target.entry_id] = target;
        nextFrontier.push(target);
      }
    }

    frontier = nextFrontier;
    level++;
  }

  return { included, links };
}

export async function queryContent(tx: Sql, input: unknown, context: ReadContext = {}) {
  const q = object(input);
  fields(q, [
    'model',
    'where',
    'search',
    'select',
    'order',
    'limit',
    'after',
    'expand',
    'include',
    'locale',
    'fallback',
  ]);
  id(q.model);

  if (context.actor?.models && !context.actor.models.includes(q.model)) {
    throw new ApiError(403, 'model_forbidden', 'Model is outside this identity grant');
  }

  const limit = integer(q.limit ?? 25, 'limit', 1, 100);
  const depth = integer(q.expand ?? 0, 'expand', 0, 3);

  if (q.include !== undefined && (!Array.isArray(q.include) || q.include.length > 20)) {
    throw new ApiError(422, 'invalid_include', 'include must list at most 20 reference paths');
  }
  q.include?.forEach((p: unknown) => pointer(p));

  const params: unknown[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  const predicates = [`e.model_id=${add(q.model)}`, compileFilter(q.where, params, context.actor)];
  const filtersArchived =
    !context.manifest && (!context.perspective || context.perspective.kind === 'live');
  if (filtersArchived) {
    predicates.push('e.archived_at IS NULL');
  }
  if (context.actor?.policy?.own_only && !context.actor.scopes.includes('admin')) {
    predicates.push(`e.owner_actor=${add(context.actor.id)}`);
  }

  if (q.search !== undefined) {
    if (typeof q.search !== 'string' || !q.search.trim() || q.search.length > 200) {
      throw new ApiError(422, 'invalid_search', 'Use 1–200 search characters');
    }
    if (context.actor?.policy?.read_fields && !context.actor.scopes.includes('admin')) {
      throw new ApiError(403, 'field_forbidden', 'Full-text search requires access to every field');
    }
    predicates.push(`r.search_vector @@ websearch_to_tsquery('simple',${add(q.search)})`);
  }

  let localeList: string[] | undefined;
  let localeParam: string | undefined;
  if (q.fallback !== undefined && typeof q.fallback !== 'boolean') {
    throw new ApiError(422, 'invalid_locale', 'fallback must be boolean');
  }
  if (q.locale !== undefined) {
    if (typeof q.locale !== 'string') {
      throw new ApiError(422, 'invalid_locale', 'Locale is not configured');
    }
    if (q.fallback) {
      const chainRows = (
        await tx.query<{ code: string }>(
          `WITH RECURSIVE chain(code, fallback, depth, seen) AS (
             SELECT code, fallback, 0, ARRAY[code]
             FROM cms.locales
             WHERE code = $1
             UNION ALL
             SELECT l.code, l.fallback, c.depth + 1, c.seen || l.code
             FROM chain c
             JOIN cms.locales l ON l.code = c.fallback
             WHERE c.fallback IS NOT NULL
               AND c.depth < 8
               AND NOT (l.code = ANY(c.seen))
           )
           SELECT code FROM chain ORDER BY depth`,
          [q.locale],
        )
      ).rows;
      if (chainRows.length === 0) {
        throw new ApiError(422, 'invalid_locale', 'Locale is not configured');
      }
      localeList = chainRows.map(r => r.code);
    } else {
      if (!(await tx.query('SELECT code FROM cms.locales WHERE code=$1', [q.locale])).rows.length) {
        throw new ApiError(422, 'invalid_locale', 'Locale is not configured');
      }
      localeList = [q.locale];
    }
    localeParam = add(localeList);
    predicates.push(`e.locale=ANY(${localeParam}::text[])`);
  }

  let from: string;
  let preferredFrom: string;
  let preferredWhere: string;

  if (context.perspective) {
    const p = context.perspective;
    if (p.kind === 'live') {
      const rootParam = add(p.rootEntryId);
      const pointerSQL = `CASE WHEN e.id=${rootParam} THEN e.draft_revision ELSE e.published_revision END`;
      from = `FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=${pointerSQL}`;
      preferredFrom = 'FROM cms.entries preferred';
      preferredWhere = `preferred.archived_at IS NULL AND (CASE WHEN preferred.id=${rootParam} THEN preferred.draft_revision ELSE preferred.published_revision END) IS NOT NULL`;
    } else if (p.kind === 'snapshot') {
      const rootParam = add(p.rootEntryId);
      const rootRevParam = add(p.rootRevision);
      const versionParam = add(p.baselineVersion);
      const pointerSQL = `CASE WHEN e.id=${rootParam} THEN ${rootRevParam}::integer ELSE ph.revision END`;
      from = `FROM cms.entries e LEFT JOIN cms.publication_history ph ON ph.entry_id=e.id AND ph.valid_from<=${versionParam} AND (ph.valid_to IS NULL OR ph.valid_to>${versionParam}) JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=${pointerSQL}`;
      preferredFrom = `FROM cms.entries preferred LEFT JOIN cms.publication_history preferred_ph ON preferred_ph.entry_id=preferred.id AND preferred_ph.valid_from<=${versionParam} AND (preferred_ph.valid_to IS NULL OR preferred_ph.valid_to>${versionParam})`;
      preferredWhere = `(CASE WHEN preferred.id=${rootParam} THEN ${rootRevParam}::integer ELSE preferred_ph.revision END) IS NOT NULL`;
    } else {
      const releaseParam = add(p.releaseId);
      const versionParam = add(p.baselineVersion);
      const pointerSQL = 'COALESCE(rel.revision, ph.revision)';
      from = `FROM cms.entries e LEFT JOIN cms.release_entries rel ON rel.release_id=${releaseParam} AND rel.entry_id=e.id LEFT JOIN cms.publication_history ph ON ph.entry_id=e.id AND ph.valid_from<=${versionParam} AND (ph.valid_to IS NULL OR ph.valid_to>${versionParam}) JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=${pointerSQL}`;
      preferredFrom = `FROM cms.entries preferred LEFT JOIN cms.release_entries preferred_rel ON preferred_rel.release_id=${releaseParam} AND preferred_rel.entry_id=preferred.id LEFT JOIN cms.publication_history preferred_ph ON preferred_ph.entry_id=preferred.id AND preferred_ph.valid_from<=${versionParam} AND (preferred_ph.valid_to IS NULL OR preferred_ph.valid_to>${versionParam})`;
      preferredWhere = 'COALESCE(preferred_rel.revision, preferred_ph.revision) IS NOT NULL';
    }
  } else if (context.manifest) {
    const manifestParam = add(JSON.stringify(context.manifest));
    const pointerSQL = `(${manifestParam}::jsonb ->> e.id)::integer`;
    from = `FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=${pointerSQL}`;
    preferredFrom = 'FROM cms.entries preferred';
    preferredWhere = `(${manifestParam}::jsonb ->> preferred.id)::integer IS NOT NULL`;
  } else {
    const pointerSQL = context.actor ? 'e.draft_revision' : 'e.published_revision';
    from = `FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=${pointerSQL}`;
    preferredFrom = 'FROM cms.entries preferred';
    preferredWhere = `preferred.archived_at IS NULL AND ${context.actor ? 'preferred.draft_revision' : 'preferred.published_revision'} IS NOT NULL`;
  }

  if (localeList && localeList.length > 1) {
    const owner =
      context.actor?.policy?.own_only && !context.actor.scopes.includes('admin')
        ? ` AND preferred.owner_actor=${add(context.actor.id)}`
        : '';
    predicates.push(
      `NOT EXISTS(SELECT 1 ${preferredFrom} WHERE preferred.translation_key=e.translation_key AND preferred.model_id=e.model_id AND ${preferredWhere} AND array_position(${localeParam}::text[],preferred.locale)<array_position(${localeParam}::text[],e.locale)${owner})`,
    );
  }

  const countParamCount = params.length;

  const order = q.order ?? [];
  if (!Array.isArray(order) || order.length > 3) {
    throw new ApiError(422, 'invalid_order', 'Use up to 3 sort fields');
  }

  const sort = order.map(raw => {
    const o = object(raw);
    fields(o, ['path', 'direction']);
    const keys = pointer(o.path);
    permitField(context.actor, o.path);
    if (!['asc', 'desc'].includes(o.direction)) {
      throw new ApiError(422, 'invalid_order', 'Choose asc or desc');
    }
    return {
      column: `NULLIF(r.data #> ${add(keys)}::text[],'null'::jsonb)`,
      direction: o.direction,
      path: o.path,
    };
  });
  sort.push({ column: 'to_jsonb(e.id)', direction: 'asc', path: '' });

  const fingerprint = hash(
    JSON.stringify({
      ...q,
      after: undefined,
      actor: context.actor?.id ?? null,
      perspective: context.perspective ?? context.manifest ?? null,
    }),
  );

  let after = '';
  if (q.after) {
    let cursor: any;
    try {
      if (typeof q.after !== 'string' || q.after.length > 5000) {
        throw new Error('Cursor length invalid');
      }
      cursor = JSON.parse(Buffer.from(q.after, 'base64url').toString());
    } catch {
      throw new ApiError(422, 'invalid_cursor', 'Invalid query cursor');
    }
    if (
      cursor.hash !== fingerprint ||
      !Array.isArray(cursor.values) ||
      cursor.values.length !== sort.length
    ) {
      throw new ApiError(422, 'invalid_cursor', 'Cursor belongs to a different query');
    }

    const values = cursor.values.map((v: unknown) =>
      v === null ? 'NULL' : `${add(JSON.stringify(v))}::jsonb`,
    );
    const branches = sort.map((o, i) => {
      const prefix = sort
        .slice(0, i)
        .map((p, j) => `${p.column} IS NOT DISTINCT FROM ${values[j]}`);
      const comparison =
        values[i] === 'NULL'
          ? 'FALSE'
          : `(${o.column} ${o.direction === 'asc' ? '>' : '<'} ${values[i]} OR ${o.column} IS NULL)`;
      return `(${prefix.concat(comparison).join(' AND ')})`;
    });
    after = ` AND (${branches.join(' OR ')})`;
  }

  const base = predicates.join(' AND ');
  const total = (
    await tx.query(
      `SELECT count(*)::integer AS total ${from} WHERE ${base}`,
      params.slice(0, countParamCount),
    )
  ).rows[0].total;

  const pageParams = [...params, limit + 1];
  const orderBy = sort.map(s => `${s.column} ${s.direction.toUpperCase()} NULLS LAST`).join(',');
  const rows = (
    await tx.query(
      `SELECT r.entry_id,r.revision,r.model_id,r.model_version,r.data,r.created_at,e.locale,e.translation_key ${from} WHERE ${base}${after} ORDER BY ${orderBy} LIMIT $${pageParams.length}`,
      pageParams,
    )
  ).rows;

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const next =
    rows.length > limit
      ? Buffer.from(
          JSON.stringify({
            hash: fingerprint,
            values: sort.map(s =>
              s.path ? (valueAt(last!.data, s.path) ?? null) : last!.entry_id,
            ),
          }),
        ).toString('base64url')
      : null;

  const items = page.map(r => ({
    ...r,
    data: selectedData(r.data, q.select, context.actor),
    source: { entry: r.entry_id, revision: r.revision, field_base: '/data' },
  }));

  return {
    items,
    total,
    next_cursor: next,
    ...(await expandEntries(tx, items, context, depth, q.include)),
  };
}

export async function resolveRoute(tx: Sql, path: unknown, context: ReadContext) {
  const normalized = routePath(path);
  const candidates = (
    await tx.query('SELECT entry_id,revision FROM cms.revision_routes WHERE path=$1', [normalized])
  ).rows;

  if (candidates.length > 0) {
    const uniqueIds = [...new Set(candidates.map(c => c.entry_id as string))];
    const visible = await resolveVisibleRevisions(tx, uniqueIds, context);
    for (const candidate of candidates) {
      if (visible.get(candidate.entry_id) !== candidate.revision) {
        continue;
      }
      const row = await readEntry(tx, candidate.entry_id, context);
      if (row && row.revision === candidate.revision && row.url === normalized) {
        return { entry: row, redirect: false, path: normalized };
      }
    }
  }

  if (!context.manifest && !context.perspective) {
    const redirect = (
      await tx.query('SELECT target_id FROM cms.redirects WHERE path=$1', [normalized])
    ).rows[0];
    if (redirect) {
      const row = await readEntry(tx, redirect.target_id, context);
      if (row?.url) {
        return { entry: row, redirect: true, path: row.url };
      }
    }
  }

  throw new ApiError(404, 'not_found', 'No visible content owns this route');
}
