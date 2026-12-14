import { registeredBlockFields } from '../packages/client/src/registry.js';
import type { Principal } from './auth.js';
import type { Sql } from './db.js';
import { one } from './content.js';
import { readable, readableSchema, topLevelField } from './policies.js';

type Schema = Record<string, any>;
type Instance = { path: string; value: unknown };
const escape = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function containerRules(schema: Schema) {
  const properties = schema.items?.properties ?? {};
  const discriminator = ['kind', '_type', 'type'].find(key => {
    const field = properties[key];
    return (
      field?.type === 'string' &&
      field.const === undefined &&
      Array.isArray(field.enum) &&
      field.enum.length &&
      field.enum.every((v: unknown) => typeof v === 'string')
    );
  });
  return {
    keyed: true,
    minItems: schema.minItems ?? 0,
    maxItems: schema.maxItems ?? null,
    ...(typeof schema['x-cms-ui']?.region === 'string' && { region: schema['x-cms-ui'].region }),
    ...(discriminator && {
      discriminator,
      block_types: properties[discriminator].enum as string[],
    }),
  };
}

// Walk the schema once. A template can apply to many concrete lists, including
// the empty or unset lists of different instances of the same registered block.
export function describeContainers(
  schema: Schema,
  data?: Schema,
  canWrite: (path: string) => boolean = () => false,
) {
  const templates: Schema[] = [];
  const containers: Schema[] = [];
  function visit(node: Schema, path: string, instances: Instance[], parentKinds?: string[]) {
    if (!node || typeof node !== 'object') return;
    if (node['x-cms-keyed']) {
      const rules = containerRules(node);
      const definitions = (rules.block_types ?? []).flatMap(kind => {
        const definition = registeredBlockFields(node.items, kind);
        return definition ? [definition] : [];
      });
      const template = templates.length;
      templates.push({
        path,
        ...rules,
        definitions,
        ...(parentKinds && { parent_kinds: parentKinds }),
      });
      const children: Instance[] = [];
      for (const { path: concrete, value } of instances) {
        const present = value !== undefined;
        const blocks: Schema[] = [];
        for (const row of Array.isArray(value) ? value : []) {
          if (!record(row) || typeof row._key !== 'string') continue;
          const rowPath = concrete + '/@' + escape(row._key);
          const kind = rules.discriminator ? row[rules.discriminator] : undefined;
          blocks.push({
            key: row._key,
            kind: typeof kind === 'string' ? kind : null,
            path: rowPath,
          });
          children.push({ path: rowPath, value: row });
        }
        const writable = canWrite(concrete);
        const full = Array.isArray(value) && value.length >= (rules.maxItems ?? Infinity);
        const add_op =
          !writable || full ? null : !present ? 'set' : Array.isArray(value) ? 'insert' : null;
        containers.push({ template, path: concrete, ...rules, present, writable, add_op, blocks });
      }
      const itemPath = path + '/@{key}';
      if (definitions.length) {
        // Several variants may reuse one field contract. Traverse that subtree
        // only once, while retaining the parent kinds that actually accept it.
        const variants = new Map<Schema, { key: string; kinds: string[] }>();
        for (const def of definitions)
          for (const [key, field] of Object.entries(def.fields)) {
            const previous = variants.get(field);
            if (previous) previous.kinds.push(def.id);
            else variants.set(field, { key, kinds: [def.id] });
          }
        for (const [field, { key, kinds }] of variants) {
          const matching = children.filter(
            child =>
              record(child.value) &&
              typeof child.value.kind === 'string' &&
              kinds.includes(child.value.kind),
          );
          visit({ properties: { [key]: field } }, itemPath, matching, kinds);
        }
      } else {
        visit(node.items, itemPath, children);
      }
      return;
    }
    for (const [key, property] of Object.entries<Schema>(node.properties ?? {})) {
      const suffix = '/' + escape(key);
      const grouped = node['x-cms-ui']?.widget === 'content-block' && key === 'children';
      const children: Instance[] = [];
      for (const instance of instances) {
        const value = instance.value;
        if (!record(value) || (grouped && value.kind !== 'group')) continue;
        children.push({
          path: instance.path + suffix,
          value: Object.hasOwn(value, key) ? value[key] : undefined,
        });
      }
      visit(property, path + suffix, children, grouped ? ['group'] : parentKinds);
    }
    if (node.items) {
      const children: Instance[] = [];
      for (const instance of instances) {
        if (Array.isArray(instance.value))
          instance.value.forEach((value, index) =>
            children.push({ path: instance.path + '/' + index, value }),
          );
      }
      visit(node.items, path + '/{index}', children, parentKinds);
    }
  }
  visit(schema, '', data ? [{ path: '', value: data }] : []);
  return { templates, containers };
}

export async function entryStructure(tx: Sql, id: string, actor?: Principal) {
  // The next save validates against the current model, even for older drafts.
  const row = await one(
    tx,
    `SELECT e.model_id,e.archived_at,r.revision,r.model_version,r.data,v.version,v.schema
     FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=e.draft_revision
     JOIN cms.models m ON m.id=e.model_id
     JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version
     WHERE e.id=$1`,
    [id],
  );
  const admin = actor?.scopes.includes('admin');
  const grants = actor?.policy?.write_fields;
  const canWrite = (path: string) =>
    Boolean(
      !row.archived_at &&
      (admin ||
        (actor?.scopes.includes('content:write') &&
          (!grants || grants.includes(topLevelField(path) ?? '')))),
    );
  return {
    id,
    model: row.model_id,
    revision: row.revision,
    model_version: row.model_version,
    current_model_version: row.version,
    contract: '/v1/models/' + row.model_id + '/contract',
    ...describeContainers(readableSchema(actor, row.schema), readable(actor, row.data), canWrite),
    proposal: { action: 'entry.patch', entry: id, expected_revision: row.revision },
  };
}
