import type { Context, Hono } from 'hono';
import type { Database, Sql } from './db.js';
import {
  authenticate,
  hash,
  permit,
  resolveDeliveryCaller,
  resolveJwtSubject,
  type DeliveryCaller,
  type IdentityVerifier,
  type Principal,
} from './auth.js';
import { authorizeResource } from './access.js';
import { ApiError } from './errors.js';
import { redactResult } from './policies.js';
import { canonicalJson } from './utils.js';
import { fields, object } from './validation.js';

export type Row = Record<string, any>;
export type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export const DELIVERY = 'delivery';

const deliveryCallers = new WeakMap<Context, DeliveryCaller>();

export function deliveryCaller(c: Context): DeliveryCaller {
  return deliveryCallers.get(c) ?? { kind: 'anonymous' };
}
export type Operation = (tx: Sql, body: Row, actor: Principal, c: Context) => Promise<unknown>;

export type WriteExternalHandlers<TPrepared, TExternal> = {
  prepare: (
    tx: Sql,
    b: Row,
    a: Principal,
    c: Context,
  ) => Promise<{ done: true; response: unknown } | { done: false; data: TPrepared }>;
  external: (data: TPrepared, a: Principal, c: Context) => Promise<TExternal>;
  commit?: (
    tx: Sql,
    externalResult: TExternal,
    data: TPrepared,
    b: Row,
    a: Principal,
    c: Context,
  ) => Promise<unknown>;
};

export type RouterOptions = {
  verifyIdentity?: IdentityVerifier;
};

export type RouteKit = {
  app: Hono;
  db: Database;
  paths: Row;
  orderedPaths(): Row;
  document(
    method: string,
    path: string,
    summary: string,
    scope?: string,
    properties?: Row,
    required?: string[],
    idempotent?: boolean,
  ): void;
  write(
    method: WriteMethod,
    path: string,
    scope: string,
    summary: string,
    properties: Row,
    fn: Operation,
    required?: string[],
    idempotent?: boolean,
  ): void;
  writeWithExternal<TPrepared, TExternal>(
    method: WriteMethod,
    path: string,
    scope: string,
    summary: string,
    properties: Row,
    handlers: WriteExternalHandlers<TPrepared, TExternal>,
    required?: string[],
    idempotent?: boolean,
  ): void;
  read(
    path: string,
    scope: string | undefined,
    summary: string,
    fn: (tx: Sql, c: Context, actor?: Principal) => Promise<unknown>,
  ): void;
  readWithExternal<T>(
    path: string,
    scope: string | undefined,
    summary: string,
    prepare: (tx: Sql, c: Context, actor?: Principal) => Promise<T>,
    external: (prepared: T, c: Context, actor?: Principal) => Promise<unknown>,
  ): void;
  query(
    path: string,
    scope: string | undefined,
    summary: string,
    properties: Row,
    fn: (tx: Sql, b: Row, c: Context, actor?: Principal) => Promise<unknown>,
    options?: { required?: string[]; markReadOnly?: boolean },
  ): void;
};

// Stable OpenAPI path order so `npm run spec` output only drifts when the API changes.
const CANONICAL_PATH_ORDER = [
  '/v1/content-version',
  '/v1/observability',
  '/v1/maintenance/retention',
  '/v1/me',
  '/v1/models',
  '/v1/models/{id}',
  '/v1/models/{id}/versions',
  '/v1/models/{id}/versions/{version}',
  '/v1/models/types',
  '/v1/models/{id}/contract',
  '/v1/entries',
  '/v1/entries/{id}',
  '/v1/entries/{id}/structure',
  '/v1/entries/{id}/revisions/{revision}',
  '/v1/entries/{id}/diff',
  '/v1/entries/{id}/restore',
  '/v1/entries/{id}/publish',
  '/v1/entries/{id}/unpublish',
  '/v1/singletons/{model}',
  '/v1/content',
  '/v1/content/{id}',
  '/v1/content/singletons/{model}',
  '/v1/preview-targets',
  '/v1/preview-sessions',
  '/v1/preview-sessions/{id}',
  '/v1/preview-exchanges',
  '/v1/preview/content/{id}',
  '/v1/changesets',
  '/v1/changesets/{id}',
  '/v1/changesets/{id}/review',
  '/v1/changesets/{id}/commit',
  '/v1/changesets/{id}/reject',
  '/v1/releases',
  '/v1/releases/{id}',
  '/v1/releases/{id}/review',
  '/v1/releases/{id}/publish',
  '/v1/releases/{id}/schedule',
  '/v1/release-schedules',
  '/v1/agent/context',
  '/v1/content/query',
  '/v1/query',
  '/v1/preview/query',
  '/v1/content/resolve',
  '/v1/preview/resolve',
  '/v1/identities',
  '/v1/credentials',
  '/v1/credentials/{id}',
  '/v1/credentials/{id}/policy',
  '/v1/preview/context',
  '/v1/preview/version',
  '/v1/locales',
  '/v1/locales/{id}',
  '/v1/entries/{id}/locale',
  '/v1/bulk/archive',
  '/v1/bulk/unarchive',
  '/v1/bulk/unpublish',
  '/v1/entries/{id}/archive',
  '/v1/entries/{id}/unarchive',
  '/v1/entries/{id}/presence',
  '/v1/discussions',
  '/v1/entries/{id}/discussions',
  '/v1/entries/{id}/discussions/{thread}',
  '/v1/entries/{id}/history',
  '/v1/archives',
  '/v1/audit',
  '/v1/migrations/propose',
  '/v1/environment/export',
  '/v1/environment/import',
  '/v1/asset-families',
  '/v1/asset-families/{id}',
  '/v1/assets/{id}/usage',
  '/v1/assets/{id}/duplicates',
  '/v1/maintenance/assets',
  '/v1/components',
  '/v1/entries/{id}/references',
  '/v1/policy',
  '/v1/releases/{id}/approve',
  '/v1/releases/{id}/approval',
  '/v1/assets',
  '/v1/assets/{id}',
  '/v1/assets/{id}/upload-url',
  '/v1/assets/{id}/finalize',
  '/v1/assets/{id}/url',
  '/v1/content/assets/{id}/url',
  '/v1/preview/assets/{id}/url',
  '/v1/webhooks',
  '/v1/webhooks/{id}',
  '/v1/events',
  '/v1/webhooks/{id}/deliveries',
  '/v1/webhooks/{id}/retry',
  '/v1/release-expirations',
  '/v1/releases/{id}/unpublish',
  '/v1/releases/{id}/expiration',
];

async function parseJsonBody(c: Context, properties: Row, required?: string[]): Promise<Row> {
  const mediaType = c.req.header('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  const contentLength = c.req.header('Content-Length');
  if (
    c.req.method === 'DELETE' &&
    mediaType === undefined &&
    (!contentLength || contentLength === '0')
  ) {
    const missing = (required ?? Object.keys(properties))[0];
    if (missing) {
      throw new ApiError(422, 'missing_field', `Missing ${missing}`);
    }
    return {};
  }
  if (mediaType !== 'application/json') {
    throw new ApiError(415, 'unsupported_media_type', 'Send application/json');
  }
  let body: Row;
  try {
    body = object(await c.req.json());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, 'invalid_json', 'Malformed JSON');
  }
  fields(body, Object.keys(properties));
  for (const field of required ?? Object.keys(properties)) {
    if (!Object.hasOwn(body, field)) {
      throw new ApiError(422, 'missing_field', `Missing ${field}`);
    }
  }
  return body;
}

async function lookupIdempotency(
  tx: Sql,
  actor: Principal,
  key: string | undefined,
  fingerprint: string,
): Promise<{ hit: true; response: unknown } | { hit: false }> {
  if (!key || key.length > 120 || key.trim().length === 0 || /[\x00-\x1f\x7f]/.test(key)) {
    throw new ApiError(
      422,
      'idempotency_key_required',
      'Supply an Idempotency-Key of 1–120 characters',
    );
  }
  const prior = (
    await tx.query('SELECT * FROM cms.idempotency WHERE actor=$1 AND key=$2', [actor.id, key])
  ).rows[0];
  if (!prior) {
    return { hit: false };
  }
  if (prior.fingerprint !== fingerprint) {
    throw new ApiError(409, 'idempotency_conflict', 'This key was used for a different request');
  }
  return { hit: true, response: redactResult(prior.response, actor) };
}

async function saveIdempotency(
  tx: Sql,
  actor: Principal,
  key: string,
  fingerprint: string,
  response: unknown,
): Promise<void> {
  await tx.query(
    'INSERT INTO cms.idempotency (actor,key,fingerprint,response) VALUES ($1,$2,$3,$4)',
    [actor.id, key, fingerprint, JSON.stringify(response)],
  );
}

export function createRouter(app: Hono, db: Database, options: RouterOptions = {}): RouteKit {
  const paths: Row = {};
  const runRead = <T>(fn: (sql: Sql) => Promise<T>): Promise<T> =>
    db.readTransaction ? db.readTransaction(fn) : db.transaction(fn);

  async function authorizeActor(
    tx: Sql,
    authHeader: string | undefined,
    verifiedSubject: string | null | undefined,
    scope: string,
    path: string,
    paramId: string | undefined,
    body: Row,
  ): Promise<Principal> {
    const actor = await authenticate(tx, authHeader, options.verifyIdentity, verifiedSubject);
    permit(actor, scope);
    await authorizeResource(tx, actor, path, paramId, body);
    return actor;
  }

  function document(
    method: string,
    path: string,
    summary: string,
    scope?: string,
    properties?: Row,
    required?: string[],
    idempotent = false,
  ) {
    if (scope === DELIVERY) {
      document(method, path, summary, undefined, properties, required, idempotent);
      const operation = paths[path.replace(/:([a-z_]+)/g, '{$1}')][method.toLowerCase()];
      operation.security = [{}, { managementToken: [] }, { supabaseAuth: [] }];
      operation['x-delivery'] = true;
      return;
    }
    const openPath = path.replace(/:([a-z_]+)/g, '{$1}');
    const parameters: any[] = [...path.matchAll(/:([a-z_]+)/g)].map(m => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    if (idempotent) {
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
        schema: { type: 'string', minLength: 1, maxLength: 120 },
      });
    }
    (paths[openPath] ??= {})[method.toLowerCase()] = {
      operationId: `${method.toLowerCase()}_${path.replace(/[^a-z0-9]+/gi, '_')}`,
      summary,
      ...(scope
        ? { security: [{ managementToken: [] }], 'x-required-scope': scope }
        : { security: [] }),
      parameters,
      ...(properties && !(method === 'DELETE' && Object.keys(properties).length === 0)
        ? {
            requestBody: {
              required: method !== 'DELETE' || (required ?? Object.keys(properties)).length > 0,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    additionalProperties: false,
                    properties,
                    required: required ?? Object.keys(properties),
                  },
                },
              },
            },
          }
        : {}),
      responses: {
        '200': {
          description: 'Successful operation',
          content: { 'application/json': { schema: { type: 'object' } } },
        },
        default: {
          description: 'Structured API error',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
      },
    };
  }

  function write(
    method: WriteMethod,
    path: string,
    scope: string,
    summary: string,
    properties: Row,
    fn: Operation,
    required?: string[],
    idempotent = true,
  ) {
    document(method, path, summary, scope, properties, required, idempotent);
    app.on(method, path, async c => {
      const body = await parseJsonBody(c, properties, required);
      const authHeader = c.req.header('Authorization');
      const verifiedSubject = await resolveJwtSubject(authHeader, options.verifyIdentity);
      const key = c.req.header('Idempotency-Key');
      const fingerprint = hash(`${method}:${c.req.path}:${canonicalJson(body)}`);

      const result = await db.transaction(async tx => {
        const actor = await authorizeActor(
          tx,
          authHeader,
          verifiedSubject,
          scope,
          path,
          c.req.param('id'),
          body,
        );
        if (idempotent) {
          const prior = await lookupIdempotency(tx, actor, key, fingerprint);
          if (prior.hit) return prior.response;
        }
        const response = await fn(tx, body, actor, c);
        if (idempotent) {
          await saveIdempotency(tx, actor, key!, fingerprint, response);
        }
        return redactResult(response, actor);
      });
      return c.json(result as any);
    });
  }

  function writeWithExternal<TPrepared, TExternal>(
    method: WriteMethod,
    path: string,
    scope: string,
    summary: string,
    properties: Row,
    handlers: WriteExternalHandlers<TPrepared, TExternal>,
    required?: string[],
    idempotent = true,
  ) {
    document(method, path, summary, scope, properties, required, idempotent);
    app.on(method, path, async c => {
      const body = await parseJsonBody(c, properties, required);
      const authHeader = c.req.header('Authorization');
      const verifiedSubject = await resolveJwtSubject(authHeader, options.verifyIdentity);
      const key = c.req.header('Idempotency-Key');
      const fingerprint = hash(`${method}:${c.req.path}:${canonicalJson(body)}`);

      const stage = await db.transaction(async tx => {
        const actor = await authorizeActor(
          tx,
          authHeader,
          verifiedSubject,
          scope,
          path,
          c.req.param('id'),
          body,
        );
        if (idempotent) {
          const prior = await lookupIdempotency(tx, actor, key, fingerprint);
          if (prior.hit) return { done: true as const, response: prior.response };
        }
        const prepared = await handlers.prepare(tx, body, actor, c);
        if (prepared.done) {
          if (idempotent) {
            await saveIdempotency(tx, actor, key!, fingerprint, prepared.response);
          }
          return { done: true as const, response: redactResult(prepared.response, actor) };
        }
        return { done: false as const, actor, data: prepared.data };
      });

      if (stage.done) {
        return c.json(stage.response as any);
      }

      const externalResult = await handlers.external(stage.data, stage.actor, c);

      if (!handlers.commit && !idempotent) {
        return c.json(redactResult(externalResult, stage.actor) as any);
      }

      const finalResponse = await db.transaction(async tx => {
        const actor = await authorizeActor(
          tx,
          authHeader,
          verifiedSubject,
          scope,
          path,
          c.req.param('id'),
          body,
        );
        if (idempotent) {
          const prior = await lookupIdempotency(tx, actor, key, fingerprint);
          if (prior.hit) return prior.response;
        }
        const response = handlers.commit
          ? await handlers.commit(tx, externalResult, stage.data, body, actor, c)
          : externalResult;
        if (idempotent) {
          await saveIdempotency(tx, actor, key!, fingerprint, response);
        }
        return redactResult(response, actor);
      });

      return c.json(finalResponse as any);
    });
  }

  /** Verify any JWT before the read transaction opens; never call out to Auth inside it. */
  async function preAuthorize(c: Context, scope: string | undefined) {
    const authHeader = c.req.header('Authorization');
    const verifiedSubject =
      scope && authHeader !== undefined
        ? await resolveJwtSubject(authHeader, options.verifyIdentity)
        : null;
    return { authHeader, verifiedSubject };
  }

  async function authorizeRead(
    tx: Sql,
    c: Context,
    scope: string | undefined,
    path: string,
    body: Row,
    auth: { authHeader: string | undefined; verifiedSubject: string | null },
  ): Promise<Principal | undefined> {
    if (scope === DELIVERY) {
      const caller = await resolveDeliveryCaller(tx, auth.authHeader, auth.verifiedSubject);
      deliveryCallers.set(c, caller);
      return caller.kind === 'management' ? caller.principal : undefined;
    }
    if (!scope) {
      return undefined;
    }
    return authorizeActor(
      tx,
      auth.authHeader,
      auth.verifiedSubject,
      scope,
      path,
      c.req.param('id'),
      body,
    );
  }

  function read(
    path: string,
    scope: string | undefined,
    summary: string,
    fn: (tx: Sql, c: Context, actor?: Principal) => Promise<unknown>,
  ) {
    document('GET', path, summary, scope);
    app.get(path, async c => {
      const auth = await preAuthorize(c, scope);
      const result = await runRead(async tx => {
        const actor = await authorizeRead(tx, c, scope, path, {}, auth);
        const value = await fn(tx, c, actor);
        return actor ? redactResult(value, actor) : value;
      });
      return c.json(result as any);
    });
  }

  function readWithExternal<T>(
    path: string,
    scope: string | undefined,
    summary: string,
    prepare: (tx: Sql, c: Context, actor?: Principal) => Promise<T>,
    external: (prepared: T, c: Context, actor?: Principal) => Promise<unknown>,
  ) {
    document('GET', path, summary, scope);
    app.get(path, async c => {
      const auth = await preAuthorize(c, scope);
      const stage = await runRead(async tx => {
        const actor = await authorizeRead(tx, c, scope, path, {}, auth);
        const prepared = await prepare(tx, c, actor);
        return { actor, prepared };
      });
      const value = await external(stage.prepared, c, stage.actor);
      return c.json((stage.actor ? redactResult(value, stage.actor) : value) as any);
    });
  }

  function query(
    path: string,
    scope: string | undefined,
    summary: string,
    properties: Row,
    fn: (tx: Sql, b: Row, c: Context, actor?: Principal) => Promise<unknown>,
    queryOptions: { required?: string[]; markReadOnly?: boolean } = {},
  ) {
    const required = queryOptions.required ?? [];
    const markReadOnly = queryOptions.markReadOnly ?? true;
    document('POST', path, summary, scope, properties, required, false);
    if (markReadOnly) {
      paths[path.replace(/:([a-z_]+)/g, '{$1}')].post['x-read-only'] = true;
    }
    app.post(path, async c => {
      const body = await parseJsonBody(c, properties, required);
      const auth = await preAuthorize(c, scope);
      const result = await runRead(async tx => {
        const actor = await authorizeRead(tx, c, scope, path, body, auth);
        const value = await fn(tx, body, c, actor);
        return actor ? redactResult(value, actor) : value;
      });
      return c.json(result as any);
    });
  }

  function orderedPaths(): Row {
    const ordered: Row = {};
    for (const key of CANONICAL_PATH_ORDER) {
      if (key in paths) {
        ordered[key] = paths[key];
      }
    }
    for (const key of Object.keys(paths)) {
      if (!(key in ordered)) {
        ordered[key] = paths[key];
      }
    }
    return ordered;
  }

  return {
    app,
    db,
    paths,
    orderedPaths,
    document,
    write,
    writeWithExternal,
    read,
    readWithExternal,
    query,
  };
}
