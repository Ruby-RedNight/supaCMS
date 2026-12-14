import { containerLimits } from './containers.js';

type Field = Record<string, unknown>;
type Fields = Record<string, Field>;
export type RegisteredBlock = { _key: string; kind: string; [key: string]: unknown };
export type RegisteredContainerOptions = {
  allow?: readonly string[];
  region?: string;
  title?: string;
  minItems?: number;
  maxItems?: number;
};

// Give local renderers the straightforward field types. Model-generated types
// remain authoritative for JSON Schema branches, objects and refinements.
type FieldValue<F> = F extends { 'x-cms-ui': { widget: 'destination' } }
  ? string | { _type: 'link'; kind: 'internal'; entry: string; fragment?: string }
  : F extends { const: infer V }
    ? V
    : F extends { enum: readonly (infer V)[] }
      ? V
      : F extends { type: 'string' }
        ? string
        : F extends { type: 'integer' | 'number' }
          ? number
          : F extends { type: 'boolean' }
            ? boolean
            : F extends { type: 'array'; items: infer Item }
              ? FieldValue<Item>[]
              : F extends { type: 'object' }
                ? Record<string, unknown>
                : unknown;

type Row<Id extends string, F extends Fields, K extends keyof F> = { _key: string; kind: Id } & {
  [P in K]: FieldValue<F[P]>;
} & { [P in Exclude<keyof F, K>]?: FieldValue<F[P]> };

type Definition = {
  id: string;
  name: string;
  fields: Fields;
  required?: readonly string[];
  render?: (row: never, context: never) => unknown;
};

const reserved = new Set(['_key', 'kind', '__proto__', 'constructor', 'prototype']);
function object(value: unknown): value is Field {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validate(def: Definition) {
  if (
    typeof def.id !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(def.id) ||
    typeof def.name !== 'string' ||
    !def.name.trim() ||
    !object(def.fields) ||
    (def.render !== undefined && typeof def.render !== 'function')
  )
    throw new Error('A block needs a valid ID, a name, fields and an optional local renderer.');
  for (const [key, field] of Object.entries(def.fields)) {
    if (!key || reserved.has(key) || !object(field))
      throw new Error('Invalid field in ' + def.id + ': ' + key);
  }
  const required = def.required ?? [];
  if (
    !Array.isArray(required) ||
    new Set(required).size !== required.length ||
    required.some(k => typeof k !== 'string' || !Object.hasOwn(def.fields, k))
  )
    throw new Error('Required fields must be distinct declared fields in ' + def.id);
}

export function defineBlock<
  const Id extends string,
  const F extends Fields,
  const K extends keyof F & string = never,
  Context = unknown,
  Output = unknown,
>(block: {
  id: Id;
  name: string;
  fields: F;
  required?: readonly K[];
  render?: (row: Row<Id, F, K>, context: Context) => Output;
}) {
  validate(block);
  return block;
}

/** Distribute only the portable contract. Renderers stay in the host process. */
function container(definitions: Map<string, Definition>, options: RegisteredContainerOptions) {
  const { allow = [...definitions.keys()], title, region, minItems = 0, maxItems } = options;
  if (!allow.length || new Set(allow).size !== allow.length)
    throw new Error('Choose distinct registered block types.');
  const selected = allow.map(id => {
    const block = definitions.get(id);
    if (!block) throw new Error('Unregistered block: ' + id);
    return block;
  });
  // Keep common schemas directly discoverable and avoid expanding nested
  // containers twice. Variant-specific constraints live in the matching branch.
  const shared = new Map<string, Field>();
  const differs = new Set<string>();
  for (const block of selected)
    for (const [key, field] of Object.entries(block.fields)) {
      if (!shared.has(key)) shared.set(key, field);
      else if (JSON.stringify(shared.get(key)) !== JSON.stringify(field)) differs.add(key);
    }
  const blocks = selected.map(({ id, name, fields, required = [] }) => ({
    id,
    name,
    fields: Object.keys(fields),
    required: [...required],
  }));
  const oneOf = selected.map(({ id, fields, required = [] }) => ({
    type: 'object',
    additionalProperties: false,
    properties: {
      _key: { type: 'string' },
      kind: { const: id },
      ...Object.fromEntries(
        Object.entries(fields).map(([key, field]) => [key, differs.has(key) ? field : true]),
      ),
    },
    required: ['_key', 'kind', ...required],
  }));
  return structuredClone({
    type: 'array',
    'x-cms-keyed': true,
    'x-cms-ui': { widget: 'block-container', ...(region && { region }) },
    ...(title && { title }),
    ...containerLimits(minItems, maxItems),
    items: {
      type: 'object',
      additionalProperties: false,
      'x-cms-ui': { widget: 'registered-block', blocks },
      properties: {
        _key: { type: 'string' },
        kind: { type: 'string', enum: [...allow] },
        ...Object.fromEntries(
          [...shared].map(([key, field]) => [key, differs.has(key) ? {} : field]),
        ),
      },
      required: ['_key', 'kind'],
      oneOf,
    },
  });
}

type Renderer<B extends Definition> = NonNullable<B['render']>;
export function createBlockRegistry<const B extends Definition>(blocks: readonly B[]) {
  const definitions = new Map<string, B>();
  for (const block of blocks) {
    validate(block);
    if (definitions.has(block.id)) throw new Error('Duplicate block: ' + block.id);
    definitions.set(block.id, block);
  }
  return {
    get: (kind: string) => definitions.get(kind),
    container: (options: RegisteredContainerOptions = {}) => container(definitions, options),
    render(
      row: RegisteredBlock,
      context?: Parameters<Renderer<B>>[1],
    ): ReturnType<Renderer<B>> | undefined {
      const render = definitions.get(row.kind)?.render;
      // Callers supply rows validated against this registry's model contract.
      return render?.(row as never, context as never) as ReturnType<Renderer<B>> | undefined;
    },
  };
}

/** Resolve controls from a saved contract without importing local definitions. */
export function registeredBlockFields(item: unknown, kind: string) {
  if (!object(item)) return;
  const ui = item['x-cms-ui'];
  if (
    !object(ui) ||
    ui.widget !== 'registered-block' ||
    !Array.isArray(ui.blocks) ||
    !object(item.properties) ||
    !Array.isArray(item.oneOf)
  )
    return;
  const block: unknown = ui.blocks.find(b => b?.id === kind);
  const branch = item.oneOf.find(b => b?.properties?.kind?.const === kind);
  if (
    !object(block) ||
    typeof block.name !== 'string' ||
    !Array.isArray(block.fields) ||
    !Array.isArray(block.required) ||
    !object(branch?.properties)
  )
    return;
  const fields: Fields = {};
  for (const key of block.fields) {
    if (typeof key !== 'string' || reserved.has(key) || !Object.hasOwn(branch.properties, key))
      return;
    const field = branch.properties[key] === true ? item.properties[key] : branch.properties[key];
    if (!object(field)) return;
    fields[key] = field;
  }
  const required = block.required.filter(
    (key): key is string => typeof key === 'string' && Object.hasOwn(fields, key),
  );
  return { id: kind, name: block.name, fields, required };
}
