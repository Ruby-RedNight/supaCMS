import { isDeepStrictEqual } from 'node:util';
import { createBlockRegistry, registeredBlockFields } from '../../packages/client/src/registry.js';
import type { RouteKit } from '../router.js';
import { audit, one } from '../content.js';
import { ApiError } from '../errors.js';
import type { Sql } from '../db.js';
import type { Principal } from '../auth.js';
import { readableSchema } from '../policies.js';
import { CURRENT_MODELS_SQL, DELIVERY_LEVELS, MODEL_KINDS, toModel } from '../shapes.js';
import { resolveSchema } from '../structure.js';
import { json, number, optionalText, text } from '../utils.js';
import { id, integer, object } from '../validation.js';

const deliveryEnum = { enum: DELIVERY_LEVELS };
const nullableText = { type: ['string', 'null'], maxLength: 2000 };

export function modelMetadata(b: Record<string, any>) {
  const result: Record<string, unknown> = {};
  if (b.title !== undefined) result.title = optionalText(b.title, 'title', 200);
  if (b.description !== undefined) result.description = optionalText(b.description, 'description');
  if (b.delivery !== undefined) {
    if (!DELIVERY_LEVELS.includes(b.delivery)) {
      throw new ApiError(
        422,
        'invalid_delivery',
        'delivery must be public, authenticated or private',
      );
    }
    result.delivery = b.delivery;
  }
  if (b.ui !== undefined) {
    const ui = object(b.ui);
    if (JSON.stringify(ui).length > 16_000) {
      throw new ApiError(422, 'invalid_ui', 'ui exceeds 16 KB');
    }
    result.ui = ui;
  }
  return result;
}

async function currentModel(tx: Sql, name: string, actor?: Principal) {
  const row = await one(tx, `${CURRENT_MODELS_SQL} WHERE m.id=$1`, [name]);
  return toModel(row, row, actor);
}

type Schema = Record<string, any>;

// The stored contract factors common fields outside oneOf to keep nested
// containers compact. Expand them per variant for discriminated TS unions.
// Only project exact registry output. Never interpret UI hints as validation.
function variantTypes(item: Schema) {
  const kinds = item.properties?.kind?.enum;
  if (item['x-cms-ui']?.widget !== 'registered-block' || !Array.isArray(kinds)) return;
  const blocks = [];
  for (const kind of kinds) {
    const block = registeredBlockFields(item, kind);
    if (!block) return;
    blocks.push(block);
  }
  try {
    if (!isDeepStrictEqual(item, createBlockRegistry(blocks).container().items)) return;
  } catch {
    return; // A hand-written schema may use the same widget.
  }
  return {
    oneOf: blocks.map(({ id, fields, required }) => {
      // A schema default is a UI suggestion. Missing optional values remain valid.
      const properties: Schema = { _key: { type: 'string' }, kind: { const: id } };
      for (const [key, field] of Object.entries(fields)) {
        properties[key] = { ...field };
        if (!required.includes(key)) delete properties[key].default;
      }
      return {
        type: 'object',
        additionalProperties: false,
        properties,
        required: ['_key', 'kind', ...required],
      };
    }),
  };
}

function typeSchema(schema: Schema) {
  // Bound repeated expansion of shared nested containers. Fall back to the
  // original contract if an unusually large projection exceeds this budget.
  let remaining = 2000;
  function visit(node: any): any {
    if (--remaining < 0 || !node || typeof node !== 'object') return node;
    const next = { ...node };
    if (node.properties) {
      next.properties = Object.fromEntries(
        Object.entries(node.properties).map(([key, value]) => [key, visit(value)]),
      );
    }
    if (node.items)
      next.items = visit((node['x-cms-keyed'] && variantTypes(node.items)) || node.items);
    for (const key of ['oneOf', 'allOf', 'anyOf', 'prefixItems']) {
      if (Array.isArray(node[key])) next[key] = node[key].map(visit);
    }
    return next;
  }
  const projected = visit(schema);
  return remaining < 0 ? schema : projected;
}

export async function modelTypes(models: { model_id: string; schema: Record<string, any> }[]) {
  const spec: any = {
    openapi: '3.1.0',
    info: { title: 'supaCMS content', version: '1' },
    paths: {},
    components: {
      schemas: Object.fromEntries(models.map(m => [m.model_id, typeSchema(m.schema)])),
    },
  };
  // Loaded on demand: it pulls in the TypeScript compiler, which would slow every cold start.
  const { default: openapiTS, astToString } = await import('openapi-typescript');
  return astToString(await openapiTS(spec));
}

export function registerModels({ read, write }: RouteKit) {
  read('/v1/models', 'content:read', 'Discover current content models', async (tx, _c, actor) => ({
    items: (
      await tx.query(
        `${CURRENT_MODELS_SQL} WHERE ($1::text[] IS NULL OR m.id=ANY($1)) ORDER BY m.id`,
        [actor?.models ?? null],
      )
    ).rows.map(row => toModel(row, row, actor)),
  }));

  write(
    'POST',
    '/v1/models',
    'schema:write',
    'Create a content model',
    {
      id: text,
      kind: { enum: MODEL_KINDS, default: 'collection' },
      title: nullableText,
      description: nullableText,
      delivery: { ...deliveryEnum, default: 'public' },
      ui: json,
      schema: json,
    },
    async (tx, b, actor) => {
      id(b.id);
      const kind = b.kind ?? 'collection';
      if (!MODEL_KINDS.includes(kind)) {
        throw new ApiError(422, 'invalid_kind', 'kind must be collection or singleton');
      }
      const metadata = modelMetadata(b);
      const schema = await resolveSchema(tx, b.schema);
      await tx.query(
        'INSERT INTO cms.models(id,kind,title,description,delivery,ui,current_version) VALUES ($1,$2,$3,$4,$5,$6,1)',
        [
          b.id,
          kind,
          metadata.title ?? null,
          metadata.description ?? null,
          metadata.delivery ?? 'public',
          JSON.stringify(metadata.ui ?? {}),
        ],
      );
      await tx.query('INSERT INTO cms.model_versions(model_id,version,schema) VALUES ($1,1,$2)', [
        b.id,
        JSON.stringify(schema),
      ]);
      await audit(tx, actor.id, 'model.create', b.id, {
        kind,
        delivery: metadata.delivery ?? 'public',
      });
      return currentModel(tx, b.id, actor);
    },
    ['id', 'schema'],
  );

  write(
    'PATCH',
    '/v1/models/:id',
    'schema:write',
    'Update model metadata (title, description, delivery, ui) without a schema version',
    { title: nullableText, description: nullableText, delivery: deliveryEnum, ui: json },
    async (tx, b, actor, c) => {
      const model = await one(tx, 'SELECT id FROM cms.models WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      const metadata = modelMetadata(b);
      const keys = Object.keys(metadata);
      if (!keys.length) {
        throw new ApiError(422, 'missing_field', 'Supply title, description, delivery or ui');
      }
      const values = keys.map(key => (key === 'ui' ? JSON.stringify(metadata.ui) : metadata[key]));
      await tx.query(
        `UPDATE cms.models SET ${keys.map((key, index) => `${key}=$${index + 2}`).join(',')} WHERE id=$1`,
        [model.id, ...values],
      );
      await audit(tx, actor.id, 'model.update', model.id, { fields: keys });
      return currentModel(tx, model.id, actor);
    },
    [],
  );

  read(
    '/v1/models/:id/versions',
    'content:read',
    'List immutable schema versions of a model, newest first',
    async (tx, c, actor) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.models WHERE id=$1', [name]);
      return {
        items: (
          await tx.query(
            'SELECT model_id AS model,version,schema,created_at FROM cms.model_versions WHERE model_id=$1 ORDER BY version DESC LIMIT 100',
            [name],
          )
        ).rows.map(row => ({ ...row, schema: readableSchema(actor, row.schema) })),
      };
    },
  );

  read(
    '/v1/models/:id/versions/:version',
    'content:read',
    'Read an immutable schema version',
    async (tx, c, actor) => {
      const row = await one(
        tx,
        'SELECT model_id AS model,version,schema,created_at FROM cms.model_versions WHERE model_id=$1 AND version=$2',
        [id(c.req.param('id')), integer(Number(c.req.param('version')), 'version')],
      );
      return { ...row, schema: readableSchema(actor, row.schema) };
    },
  );

  write(
    'POST',
    '/v1/models/:id/versions',
    'schema:write',
    'Create a schema version; existing revisions retain their original schema',
    { expected_version: number, schema: json },
    async (tx, b, actor, c) => {
      const model = await one(tx, 'SELECT * FROM cms.models WHERE id=$1 FOR UPDATE', [
        id(c.req.param('id')),
      ]);
      if (model.current_version !== integer(b.expected_version, 'expected_version')) {
        throw new ApiError(409, 'version_conflict', 'Model version changed');
      }
      b.schema = await resolveSchema(tx, b.schema);
      const version = model.current_version + 1;
      await tx.query('INSERT INTO cms.model_versions(model_id,version,schema) VALUES ($1,$2,$3)', [
        model.id,
        version,
        JSON.stringify(b.schema),
      ]);
      await tx.query('UPDATE cms.models SET current_version=$2 WHERE id=$1', [model.id, version]);
      await audit(tx, actor.id, 'model.version', model.id, { version });
      return currentModel(tx, model.id, actor);
    },
  );

  read(
    '/v1/models/types',
    'content:read',
    'Generate TypeScript from the current allowed model schemas',
    async (tx, _c, actor) => {
      const models = (
        await tx.query(
          'SELECT v.model_id,v.schema FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE $1::text[] IS NULL OR m.id=ANY($1) ORDER BY m.id',
          [actor?.models ?? null],
        )
      ).rows.map(m => ({
        model_id: m.model_id as string,
        schema: readableSchema(actor, m.schema),
      }));
      return {
        language: 'typescript',
        source: await modelTypes(models),
      };
    },
  );

  read(
    '/v1/models/:id/contract',
    'content:read',
    'Discover a model-specific entry creation schema for agents',
    async (tx, c, actor) => {
      const model = await one(
        tx,
        'SELECT v.* FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=$1',
        [id(c.req.param('id'))],
      );
      const dataSchema = readableSchema(actor, model.schema);
      return {
        model: model.model_id,
        version: model.version,
        input_schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            model: { const: model.model_id },
            data: dataSchema,
          },
          required: ['model', 'data'],
        },
      };
    },
  );

  write(
    'POST',
    '/v1/components',
    'schema:write',
    'Register a pinned reusable component schema',
    { id: text, version: number, schema: json },
    async (tx, b, a) => {
      id(b.id);
      integer(b.version, 'version');
      const schema = await resolveSchema(tx, b.schema);
      const current =
        (await tx.query('SELECT max(version) AS version FROM cms.components WHERE id=$1', [b.id]))
          .rows[0]?.version ?? 0;
      if (b.version !== current + 1) {
        throw new ApiError(409, 'version_conflict', 'Component versions must be consecutive');
      }
      await tx.query('INSERT INTO cms.components(id,version,schema) VALUES($1,$2,$3)', [
        b.id,
        b.version,
        JSON.stringify(schema),
      ]);
      await audit(tx, a.id, 'component.create', b.id, { version: b.version });
      return one(tx, 'SELECT * FROM cms.components WHERE id=$1 AND version=$2', [b.id, b.version]);
    },
  );

  read('/v1/components', 'content:read', 'Discover reusable component versions', async tx => ({
    items: (await tx.query('SELECT * FROM cms.components ORDER BY id,version')).rows,
  }));
}
