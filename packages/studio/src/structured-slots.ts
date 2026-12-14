import { registeredBlockFields } from '@supacms/client';
import { label, type Data, type Schema } from './types';
import { blockFields, contentPreset } from './block-types';

export type Row = Data & { _key: string };
export function rowsOf(value: unknown): Row[] | undefined {
  if (value === undefined) return [];
  if (
    Array.isArray(value) &&
    value.every(
      r => r && typeof r === 'object' && !Array.isArray(r) && typeof r._key === 'string',
    ) &&
    new Set(value.map(r => r._key)).size === value.length
  )
    return value;
}

export function controlsFor(schema: Schema, kind: string): Schema {
  const block = registeredBlockFields(schema, kind);
  if (block) return { type: 'object', properties: block.fields, required: block.required };
  const preset = contentPreset(schema);
  return preset && preset.properties?.kind?.enum?.includes(kind)
    ? blockFields(preset, kind)
    : schema;
}
export function blockName(schema: Schema, kind: string) {
  return registeredBlockFields(schema, kind)?.name ?? label(kind);
}

function slotFields(parent: Data, schema: Schema) {
  return typeof parent.kind === 'string'
    ? controlsFor(schema, parent.kind).properties
    : schema.properties;
}

// A move is one change to the parent. Re-read both slots at drop time in case
// another writer has filled the destination, moved the row or changed its type.
export function moveAcross(
  parent: Data,
  schema: Schema,
  from: string,
  to: string,
  key: string,
  offset?: number,
): Data | undefined {
  const fields = slotFields(parent, schema);
  if (!fields || from === to || !Object.hasOwn(fields, from) || !Object.hasOwn(fields, to)) return;
  const a = fields[from],
    b = fields[to];
  if (!a['x-cms-keyed'] || !b['x-cms-keyed'] || !a.items || !b.items) return;
  const source = rowsOf(parent[from]),
    target = rowsOf(parent[to]);
  if (
    !source ||
    !target ||
    source.length <= (a.minItems ?? 0) ||
    target.length >= (b.maxItems ?? Infinity) ||
    target.some(r => r._key === key)
  )
    return;
  const row = source.find(r => r._key === key);
  if (!row) return;
  const kind = typeof row.kind === 'string' ? row.kind : 'text';
  // The same kind ID can have different contracts in separate registries.
  // Only transfer between identical active variants, never silently coerce.
  const srcBlock = registeredBlockFields(a.items, kind);
  const dstBlock = registeredBlockFields(b.items, kind);
  if (srcBlock && dstBlock && typeof row.kind === 'string') {
    if (
      JSON.stringify([srcBlock.fields, srcBlock.required]) !==
      JSON.stringify([dstBlock.fields, dstBlock.required])
    )
      return;
  } else {
    const first = contentPreset(a.items),
      second = contentPreset(b.items);
    if (
      !first ||
      !second ||
      !first.properties?.kind?.enum?.includes(kind) ||
      !second.properties?.kind?.enum?.includes(kind)
    )
      return;
    if (
      JSON.stringify(blockFields(first, kind).properties) !==
      JSON.stringify(blockFields(second, kind).properties)
    )
      return;
  }
  const index = offset ?? target.length;
  if (!Number.isInteger(index) || index < 0 || index > target.length) return;
  const next = [...target];
  next.splice(index, 0, row);
  return { ...parent, [from]: source.filter(r => r !== row), [to]: next };
}
