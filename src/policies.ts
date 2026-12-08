import { isDeepStrictEqual } from 'node:util';
import type { Sql } from './db.js';
import type { Principal } from './auth.js';
import { ApiError } from './errors.js';
import { object, fields } from './validation.js';

export type ContentPolicy = {
  own_only?: boolean;
  read_fields?: string[];
  write_fields?: string[];
};

export function topLevelField(path: string): string | null {
  if (typeof path !== 'string' || !path.startsWith('/')) {
    return null;
  }
  return path.slice(1).split('/')[0].replace(/~1/g, '/').replace(/~0/g, '~');
}

export function validatePolicy(input: unknown): ContentPolicy {
  const p = object(input);
  fields(p, ['own_only', 'read_fields', 'write_fields']);
  if (p.own_only !== undefined && typeof p.own_only !== 'boolean') {
    throw new ApiError(422, 'invalid_policy', 'own_only must be boolean');
  }
  for (const key of ['read_fields', 'write_fields']) {
    if (
      p[key] !== undefined &&
      (!Array.isArray(p[key]) ||
        p[key].length > 100 ||
        p[key].some(
          (s: unknown) =>
            typeof s !== 'string' ||
            !s ||
            s.length > 100 ||
            ['__proto__', 'constructor', 'prototype'].includes(s),
        ))
    ) {
      throw new ApiError(
        422,
        'invalid_policy',
        'Field grants must be arrays of top-level field names',
      );
    }
  }
  return p;
}

export function readable(actor: Principal | undefined, data: Record<string, any>) {
  const keys = actor?.policy?.read_fields;
  if (!keys || actor?.scopes.includes('admin')) {
    return data;
  }
  return Object.fromEntries(Object.entries(data).filter(([key]) => keys.includes(key)));
}

const UI_FIELD_LIST_KEYS = new Set(['field_order', 'list_columns', 'fields', 'search_fields']);
const UI_FIELD_KEYS = new Set(['title_field', 'subtitle_field', 'media_field', 'preview_field']);

export function redactModelUi(actor: Principal | undefined, ui: unknown): any {
  const keys = actor?.policy?.read_fields;
  if (!keys || actor?.scopes.includes('admin') || !ui || typeof ui !== 'object') {
    return ui;
  }
  const visit = (node: unknown): any => {
    if (Array.isArray(node)) {
      return node.map(visit);
    }
    if (!node || typeof node !== 'object') {
      return node;
    }
    const result: Record<string, any> = {};
    for (const [key, value] of Object.entries(node as Record<string, any>)) {
      if (UI_FIELD_KEYS.has(key)) {
        if (typeof value !== 'string' || keys.includes(value)) {
          result[key] = value;
        }
      } else if (UI_FIELD_LIST_KEYS.has(key) && Array.isArray(value)) {
        result[key] = value.filter(item => typeof item !== 'string' || keys.includes(item));
      } else if (UI_FIELD_LIST_KEYS.has(key) && value && typeof value === 'object') {
        result[key] = Object.fromEntries(
          Object.entries(value).filter(([field]) => keys.includes(field)),
        );
      } else {
        result[key] = visit(value);
      }
    }
    return result;
  };
  return visit(ui);
}

export function readableSchema(
  actor: Principal | undefined,
  schema: Record<string, any>,
): Record<string, any> {
  const keys = actor?.policy?.read_fields;
  if (!keys || actor?.scopes.includes('admin')) {
    return schema;
  }
  const filterNode = (node: unknown): any => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      return node;
    }
    const filtered: Record<string, any> = { ...(node as Record<string, any>) };
    if (filtered['x-cms-ui'] && typeof filtered['x-cms-ui'] === 'object') {
      filtered['x-cms-ui'] = redactModelUi(actor, filtered['x-cms-ui']);
    }
    if (
      filtered.properties &&
      typeof filtered.properties === 'object' &&
      !Array.isArray(filtered.properties)
    ) {
      filtered.properties = Object.fromEntries(
        Object.entries(filtered.properties).filter(([key]) => keys.includes(key)),
      );
    }
    if (Array.isArray(filtered.required)) {
      filtered.required = filtered.required.filter(
        (key: unknown) => typeof key === 'string' && keys.includes(key),
      );
    }
    for (const combiner of ['allOf', 'anyOf', 'oneOf'] as const) {
      if (Array.isArray(filtered[combiner])) {
        filtered[combiner] = filtered[combiner].map(branch => filterNode(branch));
      }
    }
    for (const branchKey of ['if', 'then', 'else'] as const) {
      if (
        filtered[branchKey] &&
        typeof filtered[branchKey] === 'object' &&
        !Array.isArray(filtered[branchKey])
      ) {
        filtered[branchKey] = filterNode(filtered[branchKey]);
      }
    }
    if (
      filtered.dependentSchemas &&
      typeof filtered.dependentSchemas === 'object' &&
      !Array.isArray(filtered.dependentSchemas)
    ) {
      filtered.dependentSchemas = Object.fromEntries(
        Object.entries(filtered.dependentSchemas)
          .filter(([key]) => keys.includes(key))
          .map(([key, subschema]) => [key, filterNode(subschema)]),
      );
    }
    if (
      filtered.dependentRequired &&
      typeof filtered.dependentRequired === 'object' &&
      !Array.isArray(filtered.dependentRequired)
    ) {
      filtered.dependentRequired = Object.fromEntries(
        Object.entries(filtered.dependentRequired)
          .filter(([key]) => keys.includes(key))
          .map(([key, reqList]) => [
            key,
            Array.isArray(reqList)
              ? reqList.filter((item: unknown) => typeof item === 'string' && keys.includes(item))
              : reqList,
          ]),
      );
    }
    return filtered;
  };
  return filterNode(schema);
}

export function permitField(actor: Principal | undefined, path: string) {
  if (!actor?.policy?.read_fields || actor.scopes.includes('admin')) {
    return;
  }
  const key = topLevelField(path);
  if (key === null || !actor.policy.read_fields.includes(key)) {
    throw new ApiError(403, 'field_forbidden', 'Cannot query a restricted field');
  }
}

export function canReadEntry(
  tx: Sql,
  actor: Principal | undefined,
  entry: Record<string, any>,
): boolean {
  void tx;
  return (
    !actor ||
    actor.scopes.includes('admin') ||
    ((!actor.models || actor.models.includes(entry.model_id)) &&
      (!actor.policy?.own_only || entry.owner_actor === actor.id))
  );
}

export async function enforceWritePolicy(
  tx: Sql,
  actorId: string,
  entry: Record<string, any>,
  data: Record<string, any>,
) {
  const actor = (
    await tx.query(
      'SELECT id,scopes,models,policy FROM cms.credentials WHERE id=$1 AND NOT revoked AND (expires_at IS NULL OR expires_at>now())',
      [actorId],
    )
  ).rows[0] as Principal | undefined;
  if (!actor) {
    throw new ApiError(403, 'authority_revoked', 'Write identity is no longer active');
  }
  if (actor.scopes.includes('admin')) {
    return;
  }
  if (actor.models && !actor.models.includes(entry.model_id)) {
    throw new ApiError(403, 'model_forbidden', 'Model is outside this identity grant');
  }
  if (
    actor.policy?.own_only &&
    (entry.owner_actor || entry.draft_revision > 0) &&
    entry.owner_actor !== actor.id
  ) {
    throw new ApiError(403, 'record_forbidden', 'This identity may only edit its own entries');
  }
  if (actor.policy?.write_fields) {
    const previous = entry.draft_revision
      ? ((
          await tx.query('SELECT data FROM cms.revisions WHERE entry_id=$1 AND revision=$2', [
            entry.id,
            entry.draft_revision,
          ])
        ).rows[0]?.data ?? {})
      : {};
    const changed = [...new Set([...Object.keys(previous), ...Object.keys(data)])].filter(
      k => !isDeepStrictEqual(previous[k], data[k]),
    );
    if (changed.some(k => !actor.policy!.write_fields!.includes(k))) {
      throw new ApiError(
        403,
        'field_forbidden',
        'Write changes a field outside this identity grant',
      );
    }
  }
}

function isReadableDiff(actor: Principal, entry: any): boolean {
  try {
    permitField(actor, entry.path);
    return true;
  } catch {
    return false;
  }
}

export function redactResult(value: any, actor: Principal): any {
  if (!actor.policy?.read_fields || actor.scopes.includes('admin')) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(v => redactResult(v, actor));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const result: Record<string, any> = { ...value };
  if (result.data && typeof result.data === 'object' && (result.model_id || result.model)) {
    result.data = readable(actor, result.data);
  }
  if (result.before && typeof result.before === 'object' && result.model) {
    result.before = readable(actor, result.before);
  }
  if (Array.isArray(result.changes)) {
    result.changes = result.changes
      .filter((c: any) =>
        c && typeof c === 'object' && typeof c.path === 'string' ? isReadableDiff(actor, c) : true,
      )
      .map((c: any) =>
        c && typeof c === 'object' && typeof c.path !== 'string' ? redactResult(c, actor) : c,
      );
  }
  if (Array.isArray(result.diff)) {
    result.diff = result.diff.filter((d: any) =>
      d && typeof d === 'object' && typeof d.path === 'string' ? isReadableDiff(actor, d) : true,
    );
  }
  if (Array.isArray(result.errors)) {
    result.errors = result.errors.map((e: any) => {
      if (!e || typeof e !== 'object' || !('details' in e)) {
        return e;
      }
      const { details: _details, ...rest } = e;
      return rest;
    });
  }
  if (result.included && typeof result.included === 'object' && !Array.isArray(result.included)) {
    result.included = Object.fromEntries(
      Object.entries(result.included).map(([k, v]) => [k, redactResult(v, actor)]),
    );
  }
  for (const key of ['items', 'entries', 'operations', 'result']) {
    if (result[key]) {
      result[key] = redactResult(result[key], actor);
    }
  }
  return result;
}

export function permitPatch(actor: Principal, operations: unknown) {
  if (!Array.isArray(operations)) {
    return;
  }
  const restrictedRead = Boolean(actor.policy?.read_fields && !actor.scopes.includes('admin'));
  const restrictedWrite = Boolean(actor.policy?.write_fields && !actor.scopes.includes('admin'));
  for (const op of operations) {
    if (!op || typeof op !== 'object' || typeof (op as any).path !== 'string') {
      continue;
    }
    const patchOp = op as { op?: unknown; path: string };
    if (patchOp.op === 'test') {
      permitField(actor, patchOp.path);
      continue;
    }
    if (restrictedWrite) {
      const key = topLevelField(patchOp.path);
      if (key === null || !actor.policy!.write_fields!.includes(key)) {
        throw new ApiError(403, 'field_forbidden', 'Cannot patch a restricted field');
      }
    }
    if (restrictedRead) {
      const isNestedSet =
        patchOp.op === 'set' &&
        (!patchOp.path.startsWith('/') || patchOp.path.slice(1).split('/').length > 1);
      if (
        patchOp.op === 'unset' ||
        patchOp.op === 'move' ||
        patchOp.op === 'insert' ||
        isNestedSet
      ) {
        permitField(actor, patchOp.path);
      }
    }
  }
}
