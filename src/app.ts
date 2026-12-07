import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Database } from './db.js';
import { hash, type IdentityVerifier } from './auth.js';
import { supabaseStorage, type StorageDriver } from './assets.js';
import { attachResponses, responseSchemas } from './contract.js';
import { ApiError } from './errors.js';
import { hookContext, type ContentHooks } from './hooks.js';
import { consumeRate, createMemoryRateLimiter, registerOperations } from './operations.js';
import { createRouter } from './router.js';
import { registerAdmin } from './routes/admin.js';
import { registerAssets } from './routes/assets.js';
import { registerEntries } from './routes/entries.js';
import { registerModels } from './routes/models.js';
import { registerPreviews } from './routes/previews.js';
import { registerQuery } from './routes/query.js';
import { registerWorkflows } from './routes/workflows.js';

export { canonicalJson } from './utils.js';

export type AppOptions = {
  rateLimit?: number;
  rateLimitStore?: 'memory' | 'database';
  rateLimitWindowMs?: number;
  hooks?: ContentHooks;
  storage?: StorageDriver;
  verifyIdentity?: IdentityVerifier;
};

export function createApp(db: Database, options: AppOptions = {}) {
  const app = new Hono();
  const metrics = { requests: 0, failures: 0, total_ms: 0 };
  const rawRateLimit = process.env.API_RATE_LIMIT_PER_MINUTE;
  const rateLimit =
    options.rateLimit ??
    (rawRateLimit === undefined || rawRateLimit.trim() === '' ? 600 : Number(rawRateLimit));
  if (!Number.isInteger(rateLimit) || rateLimit < 0) {
    throw new Error('Invalid API rate limit');
  }
  const rateLimitWindowMs = options.rateLimitWindowMs ?? 60_000;
  if (
    !Number.isInteger(rateLimitWindowMs) ||
    rateLimitWindowMs < 1 ||
    rateLimitWindowMs > 86_400_000
  ) {
    throw new Error('Invalid API rate limit window');
  }
  const rateLimitStore =
    options.rateLimitStore ??
    (process.env.API_RATE_LIMIT_STORE === 'memory' ? 'memory' : 'database');
  const memoryRateLimiter =
    rateLimitStore === 'memory' ? createMemoryRateLimiter(rateLimitWindowMs) : undefined;

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Request-Id', randomUUID());
    const start = performance.now();

    try {
      if (rateLimit && c.req.path.startsWith('/v1/')) {
        const bucket = c.req.path.startsWith('/v1/preview/')
          ? 'preview'
          : c.req.path.startsWith('/v1/content')
            ? 'delivery'
            : 'management';
        const decision = memoryRateLimiter
          ? memoryRateLimiter.check(bucket, rateLimit)
          : await consumeRate(db, bucket, rateLimit, rateLimitWindowMs);
        if (!decision.allowed) {
          c.header('Retry-After', String(Math.max(1, Math.ceil(decision.retryAfterSeconds))));
          throw new ApiError(
            429,
            'rate_limited',
            'Project request budget exceeded; retry after the Retry-After interval',
          );
        }
      }

      await hookContext.run(options.hooks ?? {}, next);
    } catch (error) {
      metrics.requests++;
      metrics.failures++;
      metrics.total_ms += performance.now() - start;
      throw error;
    }
    metrics.requests++;
    metrics.total_ms += performance.now() - start;
    if (c.res.status >= 400) {
      metrics.failures++;
    }

    if (
      c.req.method === 'GET' &&
      c.req.path.startsWith('/v1/content') &&
      !c.req.path.includes('/assets/') &&
      c.res.status === 200
    ) {
      const etag = '"' + hash(await c.res.clone().text()) + '"';
      c.header('ETag', etag);
      c.header('Cache-Control', 'public, max-age=0, must-revalidate');
      if (
        c.req
          .header('If-None-Match')
          ?.split(',')
          .map(s => s.trim().replace(/^W\//, ''))
          .some(s => s === etag || s === '*')
      ) {
        c.res = new Response(null, { status: 304, headers: c.res.headers });
      }
    }
  });

  app.use(
    '*',
    bodyLimit({
      maxSize: 256_000,
      onError: () => {
        throw new ApiError(413, 'body_too_large', 'Request exceeds 256 KB');
      },
    }),
  );

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json(
        { error: { code: error.code, message: error.message, details: error.details } },
        error.status as any,
      );
    }
    const code = (error as { code?: string } | null)?.code;
    if (code && ['23505', '40001', '40P01'].includes(code)) {
      return c.json(
        {
          error: {
            code: 'conflict',
            message:
              'Resource exists or concurrent transaction changed state; refetch before retrying',
          },
        },
        409,
      );
    }
    if (code === '23503') {
      return c.json(
        { error: { code: 'invalid_reference', message: 'A referenced resource does not exist' } },
        422,
      );
    }
    console.error('API failure', error instanceof Error ? error.message : String(error));
    return c.json({ error: { code: 'internal_error', message: 'Unexpected server error' } }, 500);
  });

  app.notFound(c => c.json({ error: { code: 'not_found', message: 'Route not found' } }, 404));

  app.get('/health', c => c.json({ status: 'ok', version: '0.1.0' }));

  // Probe migration-008 and migration-009 tables under the actual runtime role. Do not expose
  // database errors or credentials to an unauthenticated health checker.
  app.get('/ready', async c => {
    try {
      const result = await db.query('SELECT version FROM cms.delivery_version WHERE id=true');
      if (result.rows.length !== 1) throw new Error('Missing delivery version');
      await db.query('SELECT 1 FROM cms.publication_history LIMIT 1');
      return c.json({ status: 'ready', version: '0.1.0' });
    } catch {
      return c.json({ status: 'unavailable' }, 503);
    }
  });

  const router = createRouter(app, db, { verifyIdentity: options.verifyIdentity });
  const storage = options.storage ?? supabaseStorage();

  registerOperations(router, metrics);
  registerModels(router);
  registerEntries(router);
  registerWorkflows(router);
  registerPreviews(router);
  registerAssets(router, storage);
  registerQuery(router);
  registerAdmin(router);
  attachResponses(router.paths);

  app.get('/openapi.json', c =>
    c.json({
      openapi: '3.1.0',
      info: {
        title: 'supaCMS',
        version: '0.1.0',
        description:
          'Single-project content and preview API. Published delivery is public. Schema profile: JSON Schema 2020-12, object root, local $defs only, no regex keywords.',
      },
      paths: router.orderedPaths(),
      components: {
        securitySchemes: {
          managementToken: { type: 'http', scheme: 'bearer' },
          previewToken: { type: 'http', scheme: 'bearer' },
        },
        schemas: responseSchemas,
      },
    }),
  );

  return app;
}
