import { isDeepStrictEqual } from 'node:util';
import type { RouteKit } from '../router.js';
import { issueToken, secret } from '../auth.js';
import { audit, one } from '../content.js';
import { ApiError } from '../errors.js';
import { validatePolicy } from '../policies.js';
import { MODEL_KINDS } from '../shapes.js';
import { resolveSchema } from '../structure.js';
import { modelMetadata } from './models.js';
import {
  json,
  localeCode,
  number,
  paginate,
  parseCursor,
  parseIntCursor,
  queryBoolean,
  queryEnum,
  text,
} from '../utils.js';
import { fields, id, integer, object } from '../validation.js';
import { destination, seal, topics } from '../webhooks.js';
import { propose } from '../workflows.js';

export function registerAdmin({ read, write, query, paths }: RouteKit) {
  read(
    '/v1/me',
    'identity',
    'Inspect the current management identity',
    async (_tx, _c, actor) => actor,
  );

  write(
    'POST',
    '/v1/credentials',
    'admin',
    'Issue a scoped agent credential; returned only once',
    {
      id: text,
      scopes: { type: 'array', items: text },
      models: { type: ['array', 'null'], items: text },
    },
    async (tx, b, a) => {
      const token = await issueToken(tx, id(b.id), b.scopes, b.models ?? null);
      await audit(tx, a.id, 'credential.create', b.id, {
        scopes: b.scopes,
        models: b.models ?? null,
      });
      return { id: b.id, token, scopes: b.scopes, models: b.models ?? null };
    },
    ['id', 'scopes'],
    false,
  );

  read(
    '/v1/credentials',
    'admin',
    'List credentials and identity grants without secrets',
    async (tx, c) => {
      const { after, limit } = parseCursor(c);
      const kind = queryEnum(c.req.query('kind'), ['token', 'identity'] as const, 'kind');
      const active = queryBoolean(c.req.query('active'), 'active');
      const rows = (
        await tx.query(
          `SELECT id,
                  CASE WHEN subject IS NULL THEN 'token' ELSE 'identity' END AS kind,
                  subject,scopes,models,policy,revoked,expires_at,created_at,
                  (NOT revoked AND (expires_at IS NULL OR expires_at > now())) AS active
           FROM cms.credentials
           WHERE id > $1
             AND ($2::text IS NULL OR (subject IS NULL) = ($2 = 'token'))
             AND ($3::boolean IS NULL OR (NOT revoked AND (expires_at IS NULL OR expires_at > now())) = $3)
           ORDER BY id
           LIMIT $4`,
          [after, kind, active, limit + 1],
        )
      ).rows;
      return paginate(rows, limit, 'id');
    },
  );
  paths['/v1/credentials'].get.parameters.push(
    { name: 'kind', in: 'query', schema: { enum: ['token', 'identity'] } },
    { name: 'active', in: 'query', schema: { enum: ['true', 'false'] } },
    { name: 'after', in: 'query', schema: text },
    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
  );

  write(
    'DELETE',
    '/v1/credentials/:id',
    'admin',
    'Revoke a management credential',
    {},
    async (tx, _b, a, c) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.credentials WHERE id=$1', [name]);
      await tx.query('UPDATE cms.credentials SET revoked=true WHERE id=$1', [name]);
      await audit(tx, a.id, 'credential.revoke', name);
      return { id: name, revoked: true };
    },
  );

  write(
    'POST',
    '/v1/identities',
    'admin',
    'Grant CMS access to an existing Supabase Auth subject',
    {
      id: text,
      subject: { type: 'string', format: 'uuid' },
      scopes: { type: 'array', items: text },
      models: { type: ['array', 'null'], items: text },
      policy: json,
    },
    async (tx, b, actor) => {
      id(b.id);
      if (
        typeof b.subject !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.subject)
      ) {
        throw new ApiError(422, 'invalid_subject', 'Use a Supabase Auth user UUID');
      }
      const policy = validatePolicy(b.policy ?? {});
      if (Array.isArray(b.scopes) && b.scopes.includes('admin') && Object.keys(policy).length > 0) {
        throw new ApiError(
          422,
          'invalid_policy',
          'Admin credentials cannot carry a content policy',
        );
      }
      await issueToken(tx, b.id, b.scopes, b.models ?? null);
      await tx.query('UPDATE cms.credentials SET subject=$2,policy=$3 WHERE id=$1', [
        b.id,
        b.subject,
        JSON.stringify(policy),
      ]);
      await audit(tx, actor.id, 'identity.grant', b.id, {
        subject: b.subject,
        scopes: b.scopes,
        models: b.models ?? null,
        policy,
      });
      return { id: b.id, subject: b.subject, scopes: b.scopes, models: b.models ?? null, policy };
    },
    ['id', 'subject', 'scopes'],
  );

  write(
    'PUT',
    '/v1/credentials/:id/policy',
    'admin',
    'Set record ownership and field grants',
    { policy: json },
    async (tx, b, actor, c) => {
      const name = id(c.req.param('id'));
      const policy = validatePolicy(b.policy);
      const credential = await one(tx, 'SELECT id, scopes FROM cms.credentials WHERE id=$1', [
        name,
      ]);
      if (credential.scopes.includes('admin') && Object.keys(policy).length > 0) {
        throw new ApiError(
          422,
          'invalid_policy',
          'Admin credentials cannot carry a content policy',
        );
      }
      await tx.query('UPDATE cms.credentials SET policy=$2 WHERE id=$1', [
        name,
        JSON.stringify(policy),
      ]);
      await audit(tx, actor.id, 'credential.policy', name, { policy });
      return { id: name, policy };
    },
  );

  read('/v1/policy', 'admin', 'Read publication approval policy', tx =>
    one(tx, 'SELECT require_approval,version FROM cms.policy WHERE id=true'),
  );

  write(
    'PUT',
    '/v1/policy',
    'admin',
    'Set the project-wide independent publication approval policy',
    { require_approval: { type: 'boolean' }, expected_version: number },
    async (tx, b, a) => {
      if (typeof b.require_approval !== 'boolean') {
        throw new ApiError(422, 'invalid_policy', 'require_approval must be boolean');
      }
      integer(b.expected_version, 'expected_version');
      const result = (
        await tx.query(
          'UPDATE cms.policy SET require_approval=$1,version=version+1 WHERE id=true AND version=$2 RETURNING require_approval,version',
          [b.require_approval, b.expected_version],
        )
      ).rows[0];
      if (!result) {
        throw new ApiError(409, 'version_conflict', 'Policy changed');
      }
      await audit(tx, a.id, 'policy.update', 'publication', result);
      return result;
    },
  );

  read('/v1/locales', 'content:read', 'List configured languages and fallbacks', async tx => ({
    items: (await tx.query('SELECT * FROM cms.locales ORDER BY code')).rows,
  }));

  write(
    'PUT',
    '/v1/locales/:id',
    'admin',
    'Configure a language with an acyclic fallback',
    { fallback: { type: ['string', 'null'] } },
    async (tx, b, actor, c) => {
      const code = localeCode(c.req.param('id'));
      let next = b.fallback === null ? null : localeCode(b.fallback);
      const seen = new Set([code]);
      while (next) {
        if (seen.has(next) || seen.size >= 8) {
          throw new ApiError(
            422,
            'locale_cycle',
            'Fallbacks must be acyclic and at most eight languages',
          );
        }
        seen.add(next);
        next = (await one(tx, 'SELECT fallback FROM cms.locales WHERE code=$1', [next])).fallback;
      }
      const descendantDepth = Number(
        (
          await tx.query(
            `WITH RECURSIVE descendants(code, depth) AS (
               SELECT code, 1 FROM cms.locales WHERE fallback = $1
               UNION ALL
               SELECT l.code, d.depth + 1
               FROM cms.locales l
               JOIN descendants d ON l.fallback = d.code
               WHERE d.depth < 16
             )
             SELECT COALESCE(MAX(depth), 0)::integer AS depth FROM descendants`,
            [code],
          )
        ).rows[0]?.depth ?? 0,
      );
      if (descendantDepth + seen.size > 8) {
        throw new ApiError(
          422,
          'locale_cycle',
          'Fallbacks must be acyclic and at most eight languages',
        );
      }
      await tx.query(
        'INSERT INTO cms.locales(code,fallback) VALUES($1,$2) ON CONFLICT(code) DO UPDATE SET fallback=$2',
        [code, b.fallback],
      );
      await audit(tx, actor.id, 'locale.configure', code);
      return { code, fallback: b.fallback };
    },
  );

  write(
    'POST',
    '/v1/webhooks',
    'admin',
    'Register a signed event subscription on an operator-allowlisted host',
    { id: text, url: text, topics: { type: 'array', items: { enum: topics } } },
    async (tx, b, a) => {
      id(b.id);
      const allowedHosts = (process.env.WEBHOOK_ALLOWED_HOSTS ?? '')
        .split(',')
        .map(h => h.trim())
        .filter(Boolean);
      const url = destination(b.url, allowedHosts);
      if (
        !Array.isArray(b.topics) ||
        !b.topics.length ||
        b.topics.some((t: unknown) => !topics.includes(t as string))
      ) {
        throw new ApiError(422, 'invalid_topics', 'Choose supported event topics');
      }
      const signingSecret = secret();
      const encrypted = seal(signingSecret, process.env.WEBHOOK_ENCRYPTION_KEY ?? '');
      await tx.query(
        'INSERT INTO cms.webhooks(id,url,topics,secret_encrypted) VALUES($1,$2,$3,$4)',
        [b.id, url.href, b.topics, encrypted],
      );
      await audit(tx, a.id, 'webhook.create', b.id);
      return { id: b.id, url: url.href, topics: b.topics, secret: signingSecret };
    },
    undefined,
    false,
  );

  read(
    '/v1/webhooks',
    'admin',
    'List webhook subscriptions without signing secrets',
    async (tx, c) => {
      const { after, limit } = parseCursor(c);
      const rows = (
        await tx.query(
          'SELECT id,url,topics,enabled,created_at FROM cms.webhooks WHERE id>$1 ORDER BY id LIMIT $2',
          [after, limit + 1],
        )
      ).rows;
      return paginate(rows, limit, 'id');
    },
  );
  paths['/v1/webhooks'].get.parameters.push(
    { name: 'after', in: 'query', schema: { type: 'string' } },
    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
  );

  write(
    'DELETE',
    '/v1/webhooks/:id',
    'admin',
    'Stop future delivery attempts for a subscription',
    {},
    async (tx, _b, a, c) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.webhooks WHERE id=$1', [name]);
      await tx.query('UPDATE cms.webhooks SET enabled=false WHERE id=$1', [name]);
      await audit(tx, a.id, 'webhook.disable', name);
      return { id: name, enabled: false };
    },
  );

  read('/v1/events', 'admin', 'Read durable publication events', async (tx, c) => {
    const { after, limit } = parseIntCursor(c);
    const rows = (
      await tx.query(
        'SELECT id::text,type,resource,detail,occurred_at FROM cms.events WHERE id>$1 ORDER BY id LIMIT $2',
        [after, limit + 1],
      )
    ).rows;
    return paginate(rows, limit, 'id');
  });

  read(
    '/v1/webhooks/:id/deliveries',
    'admin',
    'Inspect subscription delivery status and failures',
    async (tx, c) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.webhooks WHERE id=$1', [name]);
      const { after, limit } = parseIntCursor(c);
      const rows = (
        await tx.query(
          'SELECT id,event_id::text,webhook_id,state,attempts,last_status,last_error FROM cms.deliveries WHERE webhook_id=$1 AND event_id>$2 ORDER BY event_id LIMIT $3',
          [name, after, limit + 1],
        )
      ).rows;
      return paginate(rows, limit, 'event_id');
    },
  );

  for (const path of ['/v1/events', '/v1/webhooks/{id}/deliveries']) {
    paths[path].get.parameters.push(
      { name: 'after', in: 'query', schema: { type: 'integer', minimum: 0 } },
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
    );
  }

  write(
    'POST',
    '/v1/webhooks/:id/retry',
    'admin',
    'Requeue failed deliveries for this subscription',
    {},
    async (tx, _b, a, c) => {
      const name = id(c.req.param('id'));
      await one(tx, 'SELECT id FROM cms.webhooks WHERE id=$1 AND enabled', [name]);
      const rows = (
        await tx.query(
          "UPDATE cms.deliveries SET state='pending',attempts=0,next_attempt_at=now(),last_error=NULL,lease_token=NULL,lease_until=NULL WHERE webhook_id=$1 AND state='failed' RETURNING id",
          [name],
        )
      ).rows;
      await audit(tx, a.id, 'webhook.retry', name);
      return { id: name, requeued: rows.length };
    },
  );

  read('/v1/audit', 'admin', 'Page project audit history', async (tx, c) => {
    const { after, limit } = parseIntCursor(c);
    const rows = (
      await tx.query('SELECT * FROM cms.audit WHERE id>$1 ORDER BY id LIMIT $2', [after, limit + 1])
    ).rows;
    const page = paginate(rows, limit, 'id');
    return {
      items: page.items,
      next_cursor: page.next_cursor === null ? null : String(page.next_cursor),
    };
  });
  paths['/v1/audit'].get.parameters.push(
    { name: 'after', in: 'query', schema: { type: 'string' } },
    {
      name: 'limit',
      in: 'query',
      schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
    },
  );

  query(
    '/v1/environment/export',
    'admin',
    'Export up to 50 selected current drafts and their resolved models',
    { entries: { type: 'array', items: text, minItems: 1, maxItems: 50 } },
    async (tx, b) => {
      if (!Array.isArray(b.entries) || !b.entries.length || b.entries.length > 50) {
        throw new ApiError(422, 'invalid_batch', 'Select 1–50 entry IDs');
      }
      const entryIds = [...new Set(b.entries.map((name: unknown) => id(name)))];
      const entryRows = (
        await tx.query(
          'SELECT e.id,e.model_id,e.draft_revision,r.data FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=e.draft_revision WHERE e.id=ANY($1::text[]) AND e.archived_at IS NULL',
          [entryIds],
        )
      ).rows;
      const entryById = new Map(entryRows.map(row => [row.id as string, row]));
      const entries = [];
      const modelIds: string[] = [];
      const seenModels = new Set<string>();
      for (const name of entryIds) {
        const entry = entryById.get(name);
        if (!entry) {
          throw new ApiError(404, 'not_found', 'Resource not found');
        }
        entries.push({
          id: entry.id,
          model: entry.model_id,
          data: entry.data,
          source_revision: entry.draft_revision,
        });
        if (!seenModels.has(entry.model_id)) {
          seenModels.add(entry.model_id);
          modelIds.push(entry.model_id);
        }
      }
      const modelRows = (
        await tx.query(
          'SELECT v.model_id AS id,v.schema,m.kind,m.title,m.description,m.delivery,m.ui FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=ANY($1::text[])',
          [modelIds],
        )
      ).rows;
      const modelById = new Map(modelRows.map(row => [row.id as string, row]));
      const models = modelIds.map(modelId => {
        const model = modelById.get(modelId);
        if (!model) {
          throw new ApiError(404, 'not_found', 'Resource not found');
        }
        return model;
      });
      return {
        format: 'supacms-content-v1',
        models,
        entries,
      };
    },
  );

  write(
    'POST',
    '/v1/environment/import',
    'admin',
    'Stage portable content as drafts for review; publishing is a separate release',
    { id: text, bundle: json, expected_revisions: json },
    async (tx, b, actor) => {
      const bundle = object(b.bundle);
      fields(bundle, ['format', 'models', 'entries']);
      if (
        bundle.format !== 'supacms-content-v1' ||
        !Array.isArray(bundle.models) ||
        bundle.models.length > 50 ||
        !Array.isArray(bundle.entries) ||
        !bundle.entries.length ||
        bundle.entries.length > 50
      ) {
        throw new ApiError(422, 'invalid_bundle', 'Unsupported or oversized content bundle');
      }

      const parsedModels: {
        id: string;
        schema: Record<string, any>;
        kind: string;
        title: string | null;
        description: string | null;
        delivery: string;
        ui: Record<string, unknown>;
      }[] = [];
      const models = new Set<string>();
      for (const raw of bundle.models) {
        const model = object(raw);
        fields(model, ['id', 'schema', 'kind', 'title', 'description', 'delivery', 'ui']);
        id(model.id);
        if (models.has(model.id)) {
          throw new ApiError(422, 'duplicate_model', 'Model repeated');
        }
        const kind = model.kind ?? 'collection';
        if (!MODEL_KINDS.includes(kind)) {
          throw new ApiError(422, 'invalid_kind', 'kind must be collection or singleton');
        }
        const metadata = modelMetadata(model);
        models.add(model.id);
        parsedModels.push({
          id: model.id,
          schema: await resolveSchema(tx, model.schema),
          kind,
          title: (metadata.title as string | null | undefined) ?? null,
          description: (metadata.description as string | null | undefined) ?? null,
          delivery: (metadata.delivery as string | undefined) ?? 'public',
          ui: (metadata.ui as Record<string, unknown> | undefined) ?? {},
        });
      }
      const existingModelRows = parsedModels.length
        ? (
            await tx.query(
              'SELECT m.id, m.kind, v.schema FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=ANY($1::text[])',
              [parsedModels.map(m => m.id)],
            )
          ).rows
        : [];
      const existingModels = new Map(existingModelRows.map(row => [row.id as string, row]));
      for (const model of parsedModels) {
        const existing = existingModels.get(model.id);
        if (existing) {
          if (!isDeepStrictEqual(existing.schema, model.schema) || existing.kind !== model.kind) {
            throw new ApiError(
              409,
              'schema_conflict',
              'Destination schema differs; migrate it explicitly before import',
            );
          }
        } else {
          await tx.query(
            'INSERT INTO cms.models(id,kind,title,description,delivery,ui,current_version) VALUES ($1,$2,$3,$4,$5,$6,1)',
            [
              model.id,
              model.kind,
              model.title,
              model.description,
              model.delivery,
              JSON.stringify(model.ui),
            ],
          );
          await tx.query(
            'INSERT INTO cms.model_versions(model_id,version,schema) VALUES($1,1,$2)',
            [model.id, JSON.stringify(model.schema)],
          );
          await audit(tx, actor.id, 'model.create', model.id);
        }
      }

      const expected = object(b.expected_revisions);
      const parsedEntries = bundle.entries.map((raw: unknown) => {
        const entry = object(raw);
        fields(entry, ['id', 'model', 'data', 'source_revision']);
        id(entry.id);
        id(entry.model);
        if (!models.has(entry.model)) {
          throw new ApiError(422, 'missing_model', 'Bundle must include every model');
        }
        return {
          id: entry.id as string,
          model: entry.model as string,
          data: object(entry.data),
        };
      });
      const currentEntryRows = (
        await tx.query('SELECT id, model_id FROM cms.entries WHERE id=ANY($1::text[])', [
          parsedEntries.map((e: { id: string }) => e.id),
        ])
      ).rows;
      const currentEntries = new Map(currentEntryRows.map(row => [row.id as string, row]));
      const operations = [];
      for (const entry of parsedEntries) {
        const current = currentEntries.get(entry.id);
        if (current) {
          if (current.model_id !== entry.model) {
            throw new ApiError(409, 'model_conflict', 'Destination entry has a different model');
          }
          operations.push({
            action: 'entry.replace',
            entry: entry.id,
            expected_revision: integer(expected[entry.id], 'expected_revision'),
            data: entry.data,
          });
        } else {
          if (Object.hasOwn(expected, entry.id) && expected[entry.id] !== null) {
            throw new ApiError(409, 'revision_conflict', 'Destination entry is missing');
          }
          operations.push({
            action: 'entry.create',
            entry: entry.id,
            model: entry.model,
            data: entry.data,
          });
        }
      }

      return propose(tx, id(b.id), operations, actor.id);
    },
  );
}
