import { validateLink, routePath, linkSchema } from './links.js';
import { validatePortableText, portableTextSchema } from './richtext.js';
import type { Sql } from './db.js';
import { ApiError } from './errors.js';
import { compileSchema, id, integer, object } from './validation.js';

type Row = Record<string, any>;

const schemaKeys = [
  'items',
  'additionalProperties',
  'not',
  'if',
  'then',
  'else',
  'contains',
] as const;
const schemaArrays = ['allOf', 'anyOf', 'oneOf', 'prefixItems'] as const;
const branchArrays = ['allOf', 'anyOf', 'oneOf'] as const;

export async function resolveSchema(tx: Sql, input: unknown): Promise<Row> {
  let nodes = 0;

  const expand = async (raw: any, root: Row, chain: string[], depth: number): Promise<any> => {
    if (++nodes > 2000 || depth > 24) {
      throw new ApiError(422, 'invalid_schema', 'Expanded schema is too complex');
    }
    if (typeof raw === 'boolean') {
      return raw;
    }

    let s = structuredClone(object(raw));
    if (s['x-cms-richtext'] && Object.keys(s).length === 1) {
      s = structuredClone(portableTextSchema);
    }
    if (s['x-cms-link'] && Object.keys(s).length === 1) {
      s = { ...structuredClone(linkSchema), 'x-cms-link': s['x-cms-link'] };
    }
    if (s['x-cms-path'] && s.type !== 'string') {
      throw new ApiError(422, 'invalid_schema', 'Route fields must be strings');
    }

    if (s['x-cms-component']) {
      if (Object.keys(s).length !== 1) {
        throw new ApiError(
          422,
          'invalid_component',
          'A component placeholder cannot contain other schema keywords',
        );
      }
      const component = object(s['x-cms-component']);
      const name = id(component.id);
      const version = integer(component.version, 'component version');
      const key = `${name}@${version}`;
      if (chain.includes(key)) {
        throw new ApiError(422, 'invalid_component', 'Recursive components are not supported');
      }
      const row = (
        await tx.query('SELECT schema FROM cms.components WHERE id=$1 AND version=$2', [
          name,
          version,
        ])
      ).rows[0];
      if (!row) {
        throw new ApiError(422, 'missing_component', `Component ${key} does not exist`);
      }
      return expand(row.schema, row.schema, [...chain, key], depth + 1);
    }

    if (s.$ref) {
      if (typeof s.$ref !== 'string' || !s.$ref.startsWith('#/$defs/')) {
        throw new ApiError(422, 'invalid_schema', 'Only local definitions are allowed');
      }
      const key = `ref:${s.$ref}`;
      if (chain.includes(key)) {
        throw new ApiError(422, 'invalid_schema', 'Recursive references are not supported');
      }
      const target = s.$ref
        .slice(2)
        .split('/')
        .reduce((v: any, k: string) => v?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root);
      if (!target) {
        throw new ApiError(422, 'invalid_schema', 'Missing local definition');
      }
      const resolved = await expand(target, root, [...chain, key], depth + 1);
      delete s.$ref;
      const sibling = Object.keys(s).filter(k => k !== '$defs');
      if (!sibling.length) {
        return resolved;
      }
      return { allOf: [resolved, await expand(s, root, chain, depth + 1)] };
    }

    if (s['x-cms-reference'] !== undefined) {
      id(s['x-cms-reference']);
      if (s.type !== 'string') {
        throw new ApiError(422, 'invalid_schema', 'Reference fields must have type string');
      }
    }
    if (s['x-cms-asset'] !== undefined && (s['x-cms-asset'] !== true || s.type !== 'string')) {
      throw new ApiError(
        422,
        'invalid_schema',
        'Asset fields must have type string and x-cms-asset:true',
      );
    }

    delete s.$defs;

    for (const mapKey of ['properties', 'dependentSchemas'] as const) {
      if (s[mapKey]) {
        for (const [k, v] of Object.entries(s[mapKey])) {
          s[mapKey][k] = await expand(v, root, chain, depth + 1);
        }
      }
    }
    for (const key of schemaKeys) {
      if (s[key] !== undefined) {
        s[key] = await expand(s[key], root, chain, depth + 1);
      }
    }
    for (const key of schemaArrays) {
      if (s[key]) {
        const expanded = [];
        for (const v of s[key]) {
          expanded.push(await expand(v, root, chain, depth + 1));
        }
        s[key] = expanded;
      }
    }

    return s;
  };

  const root = object(input);
  const result = await expand(root, root, [], 0);
  compileSchema(result);
  return result;
}

export type Link = {
  path: string;
  target: string;
  model?: string;
  asset: boolean;
  kind?: string;
  fragment?: string;
  route?: boolean;
  models?: string[];
};

function matchBranch(variant: unknown, candidate: unknown): boolean {
  const validate = compileSchema(
    { type: 'object', properties: { v: variant }, required: ['v'] },
    true,
  );
  return Boolean(validate({ v: candidate }));
}

export function collectLinks(schema: Row, data: unknown): Link[] {
  const links: Link[] = [];

  const walk = (s: any, value: any, path: string) => {
    if (!s || typeof s !== 'object' || value === undefined) {
      return;
    }

    if (s['x-cms-path']) {
      links.push({ path, target: routePath(value), asset: false, route: true });
    }
    if (s['x-cms-richtext']) {
      validatePortableText(value);
    }
    if (s['x-cms-keyed']) {
      if (
        !Array.isArray(value) ||
        value.some(v => !v || typeof v !== 'object' || typeof v._key !== 'string') ||
        new Set(value.map(v => v._key)).size !== value.length
      ) {
        throw new ApiError(
          422,
          'invalid_block_keys',
          'Keyed arrays require a unique _key for every item',
        );
      }
      value.forEach(v => id(v._key));
    }
    if (s['x-cms-link']) {
      const link = validateLink(value);
      if (link.kind === 'internal') {
        const models = s['x-cms-link'] === true ? undefined : s['x-cms-link'].models;
        if (
          models !== undefined &&
          (!Array.isArray(models) ||
            !models.length ||
            models.some((m: unknown) => typeof m !== 'string'))
        ) {
          throw new ApiError(422, 'invalid_schema', 'Link models must be an array of model IDs');
        }
        links.push({
          path,
          target: link.entry,
          asset: false,
          kind: 'link',
          fragment: link.fragment,
          models,
        });
      }
    }
    if (s['x-cms-reference']) {
      links.push({ path, target: id(value), model: s['x-cms-reference'], asset: false });
    }
    if (s['x-cms-asset']) {
      links.push({ path, target: id(value), asset: true });
    }

    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(s.prefixItems?.[i] ?? s.items, v, `${path}/${i}`));
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        const escaped = k.replace(/~/g, '~0').replace(/\//g, '~1');
        walk(s.properties?.[k] ?? s.additionalProperties, v, `${path}/${escaped}`);
      }
    }

    if (s.if !== undefined) {
      walk(matchBranch(s.if, value) ? s.then : s.else, value, path);
    }
    if (s.dependentSchemas && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, variant] of Object.entries(s.dependentSchemas)) {
        if (Object.hasOwn(value, key)) {
          walk(variant, value, path);
        }
      }
    }
    if (Array.isArray(value) && s.contains && value.length > 0) {
      const validateContains = compileSchema(
        { type: 'object', properties: { v: s.contains }, required: ['v'] },
        true,
      );
      value.forEach((v, i) => {
        if (validateContains({ v })) {
          walk(s.contains, v, `${path}/${i}`);
        }
      });
    }
    for (const key of branchArrays) {
      const variants = s[key];
      if (!variants) {
        continue;
      }
      for (const variant of variants) {
        if (matchBranch(variant, value)) {
          walk(variant, value, path);
        }
      }
    }
  };

  walk(schema, data, '');

  const unique = new Map<string, Link>();
  for (const link of links) {
    const key = `${link.route ? 'route' : link.asset}:${link.path}`;
    const existing = unique.get(key);
    if (existing && existing.model !== link.model) {
      throw new ApiError(
        422,
        'ambiguous_reference',
        'A field cannot reference different models in matching schema branches',
        { path: link.path },
      );
    }
    unique.set(key, link);
  }
  return [...unique.values()];
}

export async function validateLinks(
  tx: Sql,
  schema: Row,
  data: unknown,
  proposed = new Map<string, string>(),
) {
  const links = collectLinks(schema, data);
  if (links.filter(l => l.route).length > 1) {
    throw new ApiError(422, 'multiple_routes', 'Each revision may declare only one route');
  }

  const assetIds: string[] = [];
  const assetIdSet = new Set<string>();
  const entryIds: string[] = [];
  const entryIdSet = new Set<string>();

  for (const link of links) {
    if (link.route) {
      continue;
    }
    if (link.asset) {
      if (!assetIdSet.has(link.target)) {
        assetIdSet.add(link.target);
        assetIds.push(link.target);
      }
    } else if (!entryIdSet.has(link.target)) {
      entryIdSet.add(link.target);
      entryIds.push(link.target);
    }
  }

  const readyAssets = new Set<string>();
  if (assetIds.length > 0) {
    const result = await tx.query<{ id: string }>(
      "SELECT id FROM cms.assets WHERE id = ANY($1::text[]) AND state='ready'",
      [assetIds],
    );
    for (const row of result.rows) {
      readyAssets.add(row.id);
    }
  }

  const entriesById = new Map<string, { id: string; model_id: string; archived_at: unknown }>();
  if (entryIds.length > 0) {
    const result = await tx.query<{ id: string; model_id: string; archived_at: unknown }>(
      'SELECT id, model_id, archived_at FROM cms.entries WHERE id = ANY($1::text[])',
      [entryIds],
    );
    for (const row of result.rows) {
      entriesById.set(row.id, row);
    }
  }

  for (const link of links) {
    if (link.route) {
      continue;
    }
    if (link.asset) {
      if (!readyAssets.has(link.target)) {
        throw new ApiError(422, 'invalid_asset', 'Asset must exist and be finalized', {
          path: link.path,
          asset: link.target,
        });
      }
    } else {
      const row = entriesById.get(link.target);
      const targetModel = row?.model_id ?? proposed.get(link.target);
      if (
        !targetModel ||
        row?.archived_at ||
        (link.model && targetModel !== link.model) ||
        (link.models && !link.models.includes(targetModel))
      ) {
        throw new ApiError(
          422,
          'invalid_reference',
          'Reference is missing or has the wrong model',
          {
            path: link.path,
            target: link.target,
            model: link.model,
          },
        );
      }
    }
  }

  return links;
}

export async function storeLinks(tx: Sql, entry: string, revision: number, links: Link[]) {
  const assetPaths: string[] = [];
  const assetIds: string[] = [];
  const refPaths: string[] = [];
  const refTargets: string[] = [];
  const refKinds: string[] = [];
  const refFragments: Array<string | null> = [];

  for (const link of links) {
    if (link.route) {
      await tx.query('INSERT INTO cms.revision_routes(entry_id,revision,path) VALUES($1,$2,$3)', [
        entry,
        revision,
        link.target,
      ]);
    } else if (link.asset) {
      assetPaths.push(link.path);
      assetIds.push(link.target);
    } else {
      refPaths.push(link.path);
      refTargets.push(link.target);
      refKinds.push(link.kind ?? 'reference');
      refFragments.push(link.fragment ?? null);
    }
  }

  if (assetPaths.length > 0) {
    await tx.query(
      `INSERT INTO cms.revision_assets(entry_id,revision,path,asset_id)
       SELECT $1, $2, path, asset_id
       FROM unnest($3::text[], $4::text[]) AS t(path, asset_id)`,
      [entry, revision, assetPaths, assetIds],
    );
  }

  if (refPaths.length > 0) {
    await tx.query(
      `INSERT INTO cms.revision_references(entry_id,revision,path,target_id,kind,fragment)
       SELECT $1, $2, path, target_id, kind, fragment
       FROM unnest($3::text[], $4::text[], $5::text[], $6::text[]) AS t(path, target_id, kind, fragment)`,
      [entry, revision, refPaths, refTargets, refKinds, refFragments],
    );
  }
}

export async function validatePublicationLinks(
  tx: Sql,
  selected: Map<string, number>,
  recordRedirects = true,
) {
  if (selected.size === 0) {
    return;
  }

  const ids: string[] = [];
  const revisions: number[] = [];
  for (const [entry, rev] of selected) {
    ids.push(entry);
    revisions.push(rev);
  }

  const entryRows = (
    await tx.query<{ id: string; archived_at: unknown; old_path: string | null }>(
      `SELECT e.id, e.archived_at, r.path AS old_path
       FROM cms.entries e
       LEFT JOIN cms.revision_routes r
         ON r.entry_id = e.id AND r.revision = e.published_revision
       WHERE e.id = ANY($1::text[])`,
      [ids],
    )
  ).rows;
  const entriesById = new Map(entryRows.map(row => [row.id, row]));

  const candidateRouteRows = (
    await tx.query<{ entry_id: string; path: string }>(
      `SELECT r.entry_id, r.path
       FROM cms.revision_routes r
       JOIN unnest($1::text[], $2::integer[]) AS s(entry_id, revision)
         ON r.entry_id = s.entry_id AND r.revision = s.revision`,
      [ids, revisions],
    )
  ).rows;
  const candidateRoutes = new Map(candidateRouteRows.map(row => [row.entry_id, row.path]));

  const collidingPaths = new Set<string>();
  const uniqueCandidatePaths = [...new Set(candidateRoutes.values())];
  if (uniqueCandidatePaths.length > 0) {
    const collisionRows = (
      await tx.query<{ path: string }>(
        `SELECT DISTINCT r.path
         FROM cms.entries e
         JOIN cms.revision_routes r
           ON r.entry_id = e.id AND r.revision = e.published_revision
         WHERE r.path = ANY($1::text[])
           AND NOT (e.id = ANY($2::text[]))`,
        [uniqueCandidatePaths, ids],
      )
    ).rows;
    for (const row of collisionRows) {
      collidingPaths.add(row.path);
    }
  }

  const refRows = (
    await tx.query<{
      entry_id: string;
      path: string;
      target_id: string;
      published_revision: number | null;
    }>(
      `SELECT r.entry_id, r.path, r.target_id, e.published_revision
       FROM cms.revision_references r
       JOIN unnest($1::text[], $2::integer[]) AS s(entry_id, revision)
         ON r.entry_id = s.entry_id AND r.revision = s.revision
       JOIN cms.entries e ON e.id = r.target_id
       ORDER BY r.entry_id, r.path`,
      [ids, revisions],
    )
  ).rows;
  const refsByEntry = new Map<string, typeof refRows>();
  for (const row of refRows) {
    let list = refsByEntry.get(row.entry_id);
    if (!list) {
      list = [];
      refsByEntry.set(row.entry_id, list);
    }
    list.push(row);
  }

  const desired = new Set<string>();
  const redirectPaths: string[] = [];
  const redirectTargets: string[] = [];

  for (const [entry] of selected) {
    const item = entriesById.get(entry);
    if (item?.archived_at) {
      throw new ApiError(409, 'entry_archived', 'Restore an archived entry before publishing');
    }

    const route = candidateRoutes.get(entry);
    if (route) {
      if (desired.has(route)) {
        throw new ApiError(409, 'route_conflict', 'Two release entries claim the same URL');
      }
      desired.add(route);
      if (collidingPaths.has(route)) {
        throw new ApiError(409, 'route_conflict', 'Another published entry owns this URL');
      }
    }

    const oldPath = item?.old_path;
    if (recordRedirects && oldPath && route && oldPath !== route) {
      redirectPaths.push(oldPath);
      redirectTargets.push(entry);
    }

    const refs = refsByEntry.get(entry) ?? [];
    for (const target of refs) {
      if (!selected.has(target.target_id) && target.published_revision === null) {
        throw new ApiError(
          422,
          'unpublished_reference',
          'Publish the referenced entry in this release or publish it first',
          { entry, path: target.path, target: target.target_id },
        );
      }
    }
  }

  if (redirectPaths.length > 0) {
    await tx.query(
      `INSERT INTO cms.redirects(path, target_id)
       SELECT path, target_id FROM unnest($1::text[], $2::text[]) AS t(path, target_id)
       ON CONFLICT(path) DO UPDATE SET target_id = EXCLUDED.target_id`,
      [redirectPaths, redirectTargets],
    );
  }
}
