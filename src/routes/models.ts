import openapiTS, { astToString } from 'openapi-typescript';
import type { RouteKit } from '../router.js';
import { audit, one } from '../content.js';
import { ApiError } from '../errors.js';
import { readableSchema } from '../policies.js';
import { resolveSchema } from '../structure.js';
import { json, number, text } from '../utils.js';
import { id, integer } from '../validation.js';

export async function modelTypes(models: { model_id: string; schema: Record<string, any> }[]) {
  const spec: any = {
    openapi: '3.1.0',
    info: { title: 'supaCMS content', version: '1' },
    paths: {},
    components: {
      schemas: Object.fromEntries(models.map(m => [m.model_id, m.schema])),
    },
  };
  return astToString(await openapiTS(spec));
}

export function registerModels({ read, write }: RouteKit) {
  read('/v1/models', 'content:read', 'Discover current content models', async (tx, _c, actor) => ({
    items: (
      await tx.query(
        'SELECT v.* FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE ($1::text[] IS NULL OR m.id=ANY($1)) ORDER BY m.id',
        [actor?.models ?? null],
      )
    ).rows.map(row => ({ ...row, schema: readableSchema(actor, row.schema) })),
  }));

  write(
    'POST',
    '/v1/models',
    'schema:write',
    'Create a content model',
    { id: text, schema: json },
    async (tx, b, actor) => {
      id(b.id);
      b.schema = await resolveSchema(tx, b.schema);
      await tx.query('INSERT INTO cms.models(id,current_version) VALUES ($1,1)', [b.id]);
      await tx.query('INSERT INTO cms.model_versions(model_id,version,schema) VALUES ($1,1,$2)', [
        b.id,
        JSON.stringify(b.schema),
      ]);
      await audit(tx, actor.id, 'model.create', b.id);
      return { id: b.id, version: 1, schema: b.schema };
    },
  );

  read(
    '/v1/models/:id/versions/:version',
    'content:read',
    'Read an immutable schema version',
    async (tx, c, actor) => {
      const row = await one(
        tx,
        'SELECT * FROM cms.model_versions WHERE model_id=$1 AND version=$2',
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
      return { id: model.id, version, schema: b.schema };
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
          required: ['id', 'model', 'data'],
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
