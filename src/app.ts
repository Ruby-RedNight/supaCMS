import { registerPreview, previewSession, sessionContext, previewMetadata } from './preview.js';
import { readEntry } from './query.js';
import {registerAgentWorkflows} from './agent-workflows.js';
import { registerModelContracts } from './model-contracts.js';
import { registerOperations,consumeRate } from './operations.js';
import { registerPortability } from './portability.js';
import { registerAssetLibrary } from './asset-library.js';
import { hookContext,type ContentHooks } from './hooks.js';
import { registerLifecycle } from './lifecycle.js';
import { registerNext,patchSchema } from './api-next.js';
import { redactResult } from './policies.js';
import type { IdentityVerifier } from './auth.js';
import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Database, Sql } from './db.js';
import { authenticate, hash, permit, secret, type Principal } from './auth.js';
import { ApiError } from './errors.js';
import { compileSchema, fields, id, integer, object } from './validation.js';
import { audit, one, revision, save, manifest } from './content.js';
import { propose, validateChanges, commitChanges, diff, createRelease, getRelease, releaseManifest, publishRelease } from './workflows.js';
import { responseSchemas, attachResponses } from './contract.js';
import { scheduleRelease, cancelSchedule } from './scheduling.js';
import { authorizeResource, approvalRequired } from './access.js';
import { resolveSchema, validatePublicationLinks } from './structure.js';
import { registerPlatform } from './platform-routes.js';
import { supabaseStorage, type StorageDriver } from './assets.js';

type Row = Record<string, any>;
type Operation = (tx: Sql, body: Row, actor: Principal, c: Context) => Promise<unknown>;

export function createApp(db: Database, options: { rateLimit?: number; hooks?: ContentHooks; storage?: StorageDriver; verifyIdentity?: IdentityVerifier } = {}) {
  const app = new Hono();
  const paths: Record<string, any> = {};
  const metrics={requests:0,failures:0,total_ms:0};
  const rateLimit=options.rateLimit??Number(process.env.API_RATE_LIMIT_PER_MINUTE??600);
  if(!Number.isInteger(rateLimit)||rateLimit<0)throw new Error('Invalid API rate limit');
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Request-Id', randomUUID());
    const start=performance.now();
    if(rateLimit&&c.req.path.startsWith('/v1/')&&!await consumeRate(db,c.req.path.startsWith('/v1/preview/')?'preview':c.req.path.startsWith('/v1/content')?'delivery':'management',rateLimit)){c.header('Retry-After','60');throw new ApiError(429,'rate_limited','Project request budget exceeded; retry after one minute');}
    await hookContext.run(options.hooks??{},next);
    metrics.requests++;metrics.total_ms+=performance.now()-start;if(c.res.status>=400)metrics.failures++;
    if(c.req.method==='GET'&&c.req.path.startsWith('/v1/content')&&!c.req.path.includes('/assets/')&&c.res.status===200){
      const etag='"'+hash(await c.res.clone().text())+'"';c.header('ETag',etag);c.header('Cache-Control','public, max-age=0, must-revalidate');
      if(c.req.header('If-None-Match')?.split(',').map(s=>s.trim().replace(/^W\//,'')).some(s=>s===etag||s==='*'))c.res=new Response(null,{status:304,headers:c.res.headers});
    }

  });
  app.use('*', bodyLimit({ maxSize: 256_000, onError: () => { throw new ApiError(413, 'body_too_large', 'Request exceeds 256 KB'); } }));
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message, details: error.details } }, error.status as any);
    const code = (error as any).code;
    if (['23505', '40001', '40P01'].includes(code)) return c.json({ error: { code: 'conflict', message: 'Resource exists or concurrent transaction changed state; refetch before retrying' } }, 409);
    if (code === '23503') return c.json({ error: { code: 'invalid_reference', message: 'A referenced resource does not exist' } }, 422);
    console.error('API failure', error.message);
    return c.json({ error: { code: 'internal_error', message: 'Unexpected server error' } }, 500);
  });
  app.notFound(c => c.json({ error: { code: 'not_found', message: 'Route not found' } }, 404));

  function document(method: string, path: string, summary: string, scope?: string, properties?: Row, required?: string[], idempotent = false) {
    const openPath = path.replace(/:([a-z_]+)/g, '{$1}');
    const parameters: any[] = [...path.matchAll(/:([a-z_]+)/g)].map(m => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    if (idempotent) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 1, maxLength: 120 } });
    (paths[openPath] ??= {})[method.toLowerCase()] = {
      operationId: `${method.toLowerCase()}_${path.replace(/[^a-z0-9]+/gi, '_')}`,
      summary, ...(scope ? { security: [{ managementToken: [] }], 'x-required-scope': scope } : { security: [] }),
      parameters,
      ...(properties ? { requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, properties, required: required ?? Object.keys(properties) } } } } } : {}),
      responses: { '200': { description: 'Successful operation', content: { 'application/json': { schema: { type: 'object' } } } }, 'default': { description: 'Structured API error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
    };
  }
  const text = { type: 'string' };
  const number = { type: 'integer', minimum: 1 };
  const json = { type: 'object', additionalProperties: true };
  function write(method: 'POST' | 'PUT', path: string, scope: string, summary: string, properties: Row, fn: Operation, required?: string[], idempotent = true) {
    document(method, path, summary, scope, properties, required, idempotent);
    app.on(method, path, async c => {
      if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) throw new ApiError(415, 'unsupported_media_type', 'Send application/json');
      let body: Row;
      try { body = object(await c.req.json()); } catch (error) { if (error instanceof ApiError) throw error; throw new ApiError(400, 'invalid_json', 'Malformed JSON'); }
      fields(body, Object.keys(properties));
      for (const field of required ?? Object.keys(properties)) if (!(field in body)) throw new ApiError(422, 'missing_field', `Missing ${field}`);
      const result = await db.transaction(async tx => {
        const actor = await authenticate(tx, c.req.header('Authorization'),options.verifyIdentity);
        permit(actor, scope);
        await authorizeResource(tx, actor, path, c.req.param('id'), body);
        const key = c.req.header('Idempotency-Key');
        if (idempotent && (!key || key.length > 120)) throw new ApiError(422, 'idempotency_key_required', 'Supply an Idempotency-Key of 1–120 characters');
        const fingerprint = hash(`${method}:${c.req.path}:${JSON.stringify(body)}`);
        if (idempotent) {
          const prior = (await tx.query('SELECT * FROM cms.idempotency WHERE actor=$1 AND key=$2', [actor.id, key])).rows[0];
          if (prior) {
            if (prior.fingerprint !== fingerprint) throw new ApiError(409, 'idempotency_conflict', 'This key was used for a different request');
            return redactResult(prior.response,actor);
          }
        }
        const response = await fn(tx, body, actor, c);
        if (idempotent) await tx.query('INSERT INTO cms.idempotency (actor,key,fingerprint,response) VALUES ($1,$2,$3,$4)', [actor.id, key, fingerprint, JSON.stringify(response)]);
        return redactResult(response,actor);
      });
      return c.json(result as any);
    });
  }
  function read(path: string, scope: string | undefined, summary: string, fn: (tx: Sql, c: Context, actor?: Principal) => Promise<unknown>) {
    document('GET', path, summary, scope);
    app.get(path, async c => c.json(await db.transaction(async tx => {
      const actor = scope ? await authenticate(tx, c.req.header('Authorization'),options.verifyIdentity) : undefined;
      if (actor) { permit(actor, scope!); await authorizeResource(tx, actor, path, c.req.param('id'), {}); }
      const value=await fn(tx,c,actor);return actor?redactResult(value,actor):value;
    }) as any));
  }
  function query(path:string,scope:string|undefined,summary:string,properties:Row,fn:(tx:Sql,b:Row,c:Context,a?:Principal)=>Promise<unknown>){
    document('POST',path,summary,scope,properties,[]);
    paths[path].post['x-read-only']=true;
    app.post(path,async c=>{
      if(!c.req.header('Content-Type')?.startsWith('application/json'))throw new ApiError(415,'unsupported_media_type','Send application/json');
      let b:Row;try{b=object(await c.req.json());}catch{throw new ApiError(400,'invalid_json','Expected a JSON object');}fields(b,Object.keys(properties));
      return c.json(await db.transaction(async tx=>{const a=scope?await authenticate(tx,c.req.header('Authorization'),options.verifyIdentity):undefined;if(a)permit(a,scope!);return fn(tx,b,c,a);}) as any);
    });
  }
  registerOperations({write,read,query,paths},metrics);
  app.get('/health', c => c.json({ status: 'ok', version: '0.1.0' }));
  // Probe a migration-008 table under the actual runtime role. Do not expose
  // database errors or credentials to an unauthenticated health checker.
  app.get('/ready', async c => {
    try {
      const result = await db.query('SELECT version FROM cms.delivery_version WHERE id=true');
      if (result.rows.length !== 1) throw new Error('Missing delivery version');
      return c.json({ status: 'ready', version: '0.1.0' });
    } catch {
      return c.json({ status: 'unavailable' }, 503);
    }
  });
  app.get('/openapi.json', c => c.json({ openapi: '3.1.0', info: { title: 'supaCMS', version: '0.1.0', description: 'Single-project content and preview API. Published delivery is public. Schema profile: JSON Schema 2020-12, object root, local $defs only, no regex keywords.' }, paths, components: { securitySchemes: { managementToken: { type: 'http', scheme: 'bearer' }, previewToken: { type: 'http', scheme: 'bearer' } }, schemas: responseSchemas } }));
  read('/v1/me', 'identity', 'Inspect the current management identity', async (_tx, _c, actor) => actor);
  read('/v1/models', 'content:read', 'Discover current content models', async (tx,_c,actor) => ({ items: (await tx.query('SELECT v.* FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE ($1::text[] IS NULL OR m.id=ANY($1)) ORDER BY m.id',[actor?.models??null])).rows }));
  read('/v1/models/:id/versions/:version', 'content:read', 'Read an immutable schema version', (tx, c) => one(tx, 'SELECT * FROM cms.model_versions WHERE model_id=$1 AND version=$2', [id(c.req.param('id')), integer(Number(c.req.param('version')), 'version')]));
  for (const [path, published] of [['/v1/entries', false], ['/v1/content', true]] as const) {
    read(path, published ? undefined : 'content:read', published ? 'List published entries with cursor pagination' : 'List draft entries with cursor pagination', async (tx, c, actor) => {
      const limit = integer(Number(c.req.query('limit') || 25), 'limit', 1, 100);
      const after = c.req.query('after') ? id(c.req.query('after')) : '';
      const model = c.req.query('model') ? id(c.req.query('model')) : null;
      const pointer = published ? 'published_revision' : 'draft_revision';
      const rows = (await tx.query(`SELECT r.entry_id,r.revision,r.model_id,r.model_version,r.data,r.created_at FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=e.${pointer} WHERE e.id > $1 AND ($2::text IS NULL OR e.model_id=$2) AND ($4::text[] IS NULL OR e.model_id=ANY($4)) AND e.archived_at IS NULL AND ($5::text IS NULL OR e.owner_actor=$5) ORDER BY e.id LIMIT $3`, [after, model, limit + 1, published ? null : actor?.models??null,published||!actor?.policy?.own_only?null:actor.id])).rows;
      return { items: rows.slice(0, limit), next_cursor: rows.length > limit ? rows[limit - 1].entry_id : null };
    });
    paths[path].get.parameters.push(
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
      { name: 'after', in: 'query', schema: text }, { name: 'model', in: 'query', schema: text },
    );
  }
  write('POST', '/v1/models', 'schema:write', 'Create a content model', { id: text, schema: json }, async (tx, b, actor) => {
    id(b.id); b.schema = await resolveSchema(tx, b.schema);
    await tx.query('INSERT INTO cms.models(id,current_version) VALUES ($1,1)', [b.id]);
    await tx.query('INSERT INTO cms.model_versions(model_id,version,schema) VALUES ($1,1,$2)', [b.id, JSON.stringify(b.schema)]);
    await audit(tx, actor.id, 'model.create', b.id);
    return { id: b.id, version: 1, schema: b.schema };
  });
  write('POST', '/v1/models/:id/versions', 'schema:write', 'Create a schema version; existing revisions retain their original schema', { expected_version: number, schema: json }, async (tx, b, actor, c) => {
    const model = await one(tx, 'SELECT * FROM cms.models WHERE id=$1 FOR UPDATE', [id(c.req.param('id'))]);
    if (model.current_version !== integer(b.expected_version, 'expected_version')) throw new ApiError(409, 'version_conflict', 'Model version changed');
    b.schema = await resolveSchema(tx, b.schema);
    const version = model.current_version + 1;
    await tx.query('INSERT INTO cms.model_versions(model_id,version,schema) VALUES ($1,$2,$3)', [model.id, version, JSON.stringify(b.schema)]);
    await tx.query('UPDATE cms.models SET current_version=$2 WHERE id=$1', [model.id, version]);
    await audit(tx, actor.id, 'model.version', model.id, { version });
    return { id: model.id, version, schema: b.schema };
  });
  write('POST', '/v1/entries', 'content:write', 'Create an unpublished entry', { id: text, model: text, data: json }, async (tx, b, actor) => {
    id(b.id); id(b.model);
    await one(tx, 'SELECT id FROM cms.models WHERE id=$1', [b.model]);
    await tx.query('INSERT INTO cms.entries(id,model_id,draft_revision) VALUES ($1,$2,1)', [b.id, b.model]);
    const result = await save(tx, { id: b.id, model_id: b.model, draft_revision: 0 }, b.data, actor.id);
    await audit(tx, actor.id, 'entry.create', b.id, { revision: 1 });
    return result;
  });
  read('/v1/entries/:id', 'content:read', 'Read the latest draft with its publication pointer', async (tx, c) => {
    const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1', [id(c.req.param('id'))]);
    return { ...await revision(tx, entry.id, entry.draft_revision), published_revision: entry.published_revision };
  });
  read('/v1/entries/:id/revisions/:revision', 'content:read', 'Read an immutable content revision', (tx, c) => revision(tx, id(c.req.param('id')), integer(Number(c.req.param('revision')), 'revision')));
  write('PUT', '/v1/entries/:id', 'content:write', 'Replace draft data using optimistic concurrency', { expected_revision: number, data: json }, async (tx, b, actor, c) => {
    const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [id(c.req.param('id'))]);
    if (entry.draft_revision !== integer(b.expected_revision, 'expected_revision')) throw new ApiError(409, 'revision_conflict', 'Draft changed; refetch before retrying', { current_revision: entry.draft_revision });
    const result = await save(tx, entry, b.data, actor.id);
    await audit(tx, actor.id, 'entry.update', entry.id, { revision: result.revision });
    return result;
  });
  write('POST', '/v1/entries/:id/restore', 'content:write', 'Restore historical data as a new draft, validating against the latest schema', { expected_revision: number, source_revision: number }, async (tx, b, actor, c) => {
    const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [id(c.req.param('id'))]);
    if (entry.draft_revision !== integer(b.expected_revision, 'expected_revision')) throw new ApiError(409, 'revision_conflict', 'Draft changed');
    const source = await revision(tx, entry.id, integer(b.source_revision, 'source_revision'));
    const result = await save(tx, entry, source.data, actor.id);
    await audit(tx, actor.id, 'entry.restore', entry.id, { source_revision: source.revision, revision: result.revision });
    return result;
  });
  write('POST', '/v1/entries/:id/publish', 'content:publish', 'Publish an exact existing revision without changing the draft', { revision: number, expected_published_revision: { type: ['integer', 'null'], minimum: 1 } }, async (tx, b, actor, c) => {
    const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE', [id(c.req.param('id'))]);
    if (b.expected_published_revision !== null) integer(b.expected_published_revision, 'expected_published_revision');
    if (entry.published_revision !== b.expected_published_revision) throw new ApiError(409, 'publication_conflict', 'Published revision changed', { current_revision: entry.published_revision });
    if (await approvalRequired(tx)) throw new ApiError(409,'approval_required','Use an independently approved release to publish');
    const result = await revision(tx, entry.id, integer(b.revision, 'revision'));
    await validatePublicationLinks(tx, new Map([[entry.id,result.revision]]));
    await tx.query('UPDATE cms.entries SET published_revision=$2 WHERE id=$1', [entry.id, result.revision]);
    await audit(tx, actor.id, 'entry.publish', entry.id, { revision: result.revision });
    return result;
  });
  read('/v1/content/:id', undefined, 'Public delivery: published content only', async (tx, c) => {
    const entry = await one(tx, 'SELECT * FROM cms.entries WHERE id=$1 AND published_revision IS NOT NULL AND archived_at IS NULL', [id(c.req.param('id'))]);
    const result = await revision(tx, entry.id, entry.published_revision);
    const { actor, ...publicResult } = result;
    return publicResult;
  });
  write('POST', '/v1/preview-targets', 'admin', 'Register a trusted preview application URL', { id: text, url: text }, async (tx, b, actor) => {
    id(b.id);
    let url: URL;
    try { url = new URL(b.url); } catch { throw new ApiError(422, 'invalid_url', 'Expected an absolute preview URL'); }
    if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new ApiError(422, 'invalid_url', 'Use HTTPS, or HTTP on localhost; credentials and fragments are not allowed');
    if (url.searchParams.has('code')) throw new ApiError(422, 'invalid_url', 'The code query parameter is reserved');
    await tx.query('INSERT INTO cms.preview_targets(id,url) VALUES ($1,$2)', [b.id, url.href]);
    await audit(tx, actor.id, 'preview_target.create', b.id);
    return { id: b.id, url: url.href };
  });
  write('POST', '/v1/preview-sessions', 'preview:create', 'Preview a root draft or an immutable multi-entry release', { target: text, entry: text, release: text, mode: { enum: ['live', 'snapshot'], default: 'snapshot' }, expires_in: { type: 'integer', minimum: 60, maximum: 3600, default: 1800 } }, async (tx, b, actor) => {
    const target = await one(tx, 'SELECT * FROM cms.preview_targets WHERE id=$1', [id(b.target)]);
    await one(tx, 'SELECT id FROM cms.entries WHERE id=$1', [id(b.entry)]);
    const mode = b.mode ?? 'snapshot';
    if (!['snapshot', 'live'].includes(mode)) throw new ApiError(422, 'invalid_mode', 'Mode must be live or snapshot');
    const ttl = integer(b.expires_in ?? 1800, 'expires_in', 60, 3600);
    const sessionId = randomUUID(), code = secret();
    const expires = new Date(Date.now() + ttl * 1000).toISOString();
    if (b.release !== undefined && mode !== 'snapshot') throw new ApiError(422, 'invalid_mode', 'Release previews are frozen snapshots');
    const pinned = b.release !== undefined ? await releaseManifest(tx, id(b.release)) : mode === 'snapshot' ? await manifest(tx, b.entry) : {};
    if (b.release !== undefined && !Object.hasOwn(pinned, b.entry)) throw new ApiError(422, 'entry_outside_release', 'The root entry is absent from the release and its published baseline');
    await tx.query('INSERT INTO cms.preview_sessions(id,target_id,entry_id,mode,manifest,code_hash,code_expires_at,expires_at,actor,release_id,models,policy) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [sessionId, target.id, b.entry, mode, JSON.stringify(pinned), hash(code), new Date(Date.now() + 60_000).toISOString(), expires, actor.id, b.release ?? null, actor.models ?? null, JSON.stringify(actor.policy??{})]);
    const url = new URL(target.url); url.searchParams.set('code', code);
    await audit(tx, actor.id, 'preview.create', sessionId, { entry: b.entry, mode });
    return { id: sessionId, mode, entry: b.entry, release: b.release ?? null, launch_url: url.href, expires_at: expires, code_expires_in: 60 };
  }, ['target', 'entry'], false);
  document('POST', '/v1/preview-exchanges', 'Exchange a one-use launch code for a read-only preview credential', undefined, { code: text });
  app.post('/v1/preview-exchanges', async c => {
    let b: Row;
    try { b = object(await c.req.json()); } catch { throw new ApiError(400, 'invalid_json', 'Expected a JSON object'); }
    fields(b, ['code']);
    if (typeof b.code !== 'string' || b.code.length > 128) throw new ApiError(401, 'invalid_preview_code', 'Invalid launch code');
    return c.json(await db.transaction(async tx => {
      const token = secret();
      const result = await tx.query('UPDATE cms.preview_sessions SET code_hash=NULL, token_hash=$2 WHERE code_hash=$1 AND code_expires_at > now() AND expires_at > now() AND NOT revoked RETURNING id, mode, entry_id, expires_at', [hash(b.code), hash(token)]);
      if (!result.rows[0]) throw new ApiError(401, 'invalid_preview_code', 'Launch code expired, consumed, or revoked');
      return { ...result.rows[0], token };
    }));
  });
  read('/v1/preview/content/:id', undefined, 'Read content through a scoped preview session', async (tx, c) => {
    const session = await previewSession(tx, c);
    const entryId = id(c.req.param('id'));
    const result = await readEntry(tx, entryId, await sessionContext(tx, session, [entryId]));
    if (!result) throw new ApiError(404, 'not_found', 'Entry is outside this preview');
    return { ...result, preview: previewMetadata(session), source: { entry: entryId, revision: result.revision, field_base: '/data' } };
  });
  paths['/v1/preview/content/{id}'].get.security = [{ previewToken: [] }];
  write('POST', '/v1/preview-sessions/:id/revoke', 'preview:create', 'Revoke a preview session owned by this identity', {}, async (tx, _b, actor, c) => {
    const session = await one(tx, 'SELECT * FROM cms.preview_sessions WHERE id=$1 FOR UPDATE', [id(c.req.param('id'))]);
    if (session.actor !== actor.id && !actor.scopes.includes('admin')) throw new ApiError(403, 'forbidden', 'Only the creator or an admin can revoke this preview');
    await tx.query('UPDATE cms.preview_sessions SET revoked=true WHERE id=$1', [session.id]);
    await audit(tx, actor.id, 'preview.revoke', session.id);
    return { id: session.id, revoked: true };
  });
  const operationsSchema = { type: 'array', minItems: 1, maxItems: 50, items: { oneOf: [
    { type: 'object', additionalProperties: false, required: ['action','entry','model','data'], properties: { action: { const: 'entry.create' }, entry: text, model: text, data: json } },
    { type: 'object', additionalProperties: false, required: ['action','entry','expected_revision','data'], properties: { action: { const: 'entry.replace' }, entry: text, expected_revision: number, data: json } },
    {type:'object',additionalProperties:false,required:['action','entry','expected_revision','operations'],properties:{action:{const:'entry.patch'},entry:text,expected_revision:number,operations:patchSchema}},
  ] } };
  write('POST', '/v1/changesets', 'content:write', 'Propose an immutable batch of up to 50 entry changes', { id: text, operations: operationsSchema }, (tx, b, actor) => propose(tx, id(b.id), b.operations, actor.id));
  read('/v1/changesets/:id', 'content:read', 'Inspect a changeset and its commit result', (tx, c) => one(tx, 'SELECT * FROM cms.changesets WHERE id=$1', [id(c.req.param('id'))]));
  read('/v1/changesets/:id/diff', 'content:read', 'Inspect field-level changes against captured source revisions', async (tx, c) => {
    const changeset = await one(tx, 'SELECT * FROM cms.changesets WHERE id=$1', [id(c.req.param('id'))]);
    return { id: changeset.id, entries: changeset.operations.map((op: Row) => ({ entry: op.entry, expected_revision: op.expected_revision, changes: diff(op.before, op.data) })) };
  });
  write('POST', '/v1/changesets/:id/validate', 'content:write', 'Recheck current revisions and schema validity without writing content', {}, async (tx, _b, _actor, c) => {
    const changeset = await one(tx, 'SELECT * FROM cms.changesets WHERE id=$1', [id(c.req.param('id'))]);
    if (changeset.state === 'committed') return { id: changeset.id, state: 'committed', valid: false, errors: [{ code: 'already_committed' }], result: changeset.result };
    return validateChanges(tx, changeset);
  }, [], false);
  write('POST', '/v1/changesets/:id/commit', 'content:write', 'Validate again and commit all draft changes atomically', {}, (tx, _b, actor, c) => commitChanges(tx, id(c.req.param('id')), actor.id));
  const releaseItems = { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', additionalProperties: false, required: ['entry','revision','expected_published_revision'], properties: { entry: text, revision: number, expected_published_revision: { type: ['integer','null'], minimum: 1 } } } };
  write('POST', '/v1/releases', 'content:write', 'Stage exact revisions and capture a published preview baseline', { id: text, entries: releaseItems }, (tx, b, actor) => createRelease(tx, id(b.id), b.entries, actor.id));
  read('/v1/releases/:id', 'content:read', 'Inspect an immutable release and its publication status', (tx, c) => getRelease(tx, id(c.req.param('id'))));
  write('POST', '/v1/releases/:id/publish', 'content:publish', 'Publish all release entries atomically after checking publication pointers', {}, (tx, _b, actor, c) => publishRelease(tx, id(c.req.param('id')), actor.id));
  write('POST', '/v1/releases/:id/schedule', 'content:publish', 'Schedule or reschedule a release at an explicit date and time', { scheduled_for: { type: 'string', format: 'date-time' }, expected_version: { type: 'integer', minimum: 0 } }, (tx, b, actor, c) => scheduleRelease(tx, id(c.req.param('id')), b.scheduled_for, b.expected_version, actor.id));
  write('POST', '/v1/releases/:id/schedule/cancel', 'content:publish', 'Cancel a pending schedule without changing content', { expected_version: number }, (tx, b, actor, c) => cancelSchedule(tx, id(c.req.param('id')), b.expected_version, actor.id));
  read('/v1/releases/:id/schedule', 'content:read', 'Read schedule timing, status, attempts and failure details', (tx, c) => one(tx, 'SELECT * FROM cms.release_schedules WHERE release_id=$1', [id(c.req.param('id'))]));
  read('/v1/release-schedules', 'content:read', 'List schedules, optionally filtering by status', async (tx, c, actor) => {
    const status = c.req.query('status') ?? null;
    if (status && !['scheduled','cancelled','published','failed'].includes(status)) throw new ApiError(422, 'invalid_status', 'Unknown schedule status');
    const limit = integer(Number(c.req.query('limit') || 25), 'limit', 1, 100);
    const after = c.req.query('after') ? id(c.req.query('after')) : '';
    const rows = (await tx.query('SELECT * FROM cms.release_schedules WHERE release_id>$1 AND ($2::text IS NULL OR status=$2) AND ($4::text[] IS NULL OR NOT EXISTS(SELECT 1 FROM cms.release_entries re JOIN cms.entries e ON e.id=re.entry_id WHERE re.release_id=cms.release_schedules.release_id AND NOT(e.model_id=ANY($4)))) AND ($5::text IS NULL OR NOT EXISTS(SELECT 1 FROM cms.release_entries re JOIN cms.entries e ON e.id=re.entry_id WHERE re.release_id=cms.release_schedules.release_id AND e.owner_actor IS DISTINCT FROM $5)) ORDER BY release_id LIMIT $3', [after, status, limit + 1, actor?.models??null,actor?.policy?.own_only&&!actor.scopes.includes('admin')?actor.id:null])).rows;
    return { items: rows.slice(0, limit), next_cursor: rows.length > limit ? rows[limit - 1].release_id : null };
  });
  paths['/v1/release-schedules'].get.parameters.push(
    { name: 'status', in: 'query', schema: { enum: ['scheduled','cancelled','published','failed'] } },
    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
    { name: 'after', in: 'query', schema: text },
  );
  registerAgentWorkflows({write,read,query,paths});
  registerNext({write,read,query,paths});
  registerPreview({write,read,query,paths});
  registerLifecycle({write,read,query,paths});
  registerPortability({write,read,query,paths});
  registerModelContracts({write,read,query,paths});
  registerAssetLibrary({write,read,query,paths},options.storage??supabaseStorage());
  registerPlatform({ write, read, paths }, options.storage ?? supabaseStorage());
  attachResponses(paths);
  return app;
}
