import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Database } from './db.js';
import { hash, type IdentityVerifier } from './auth.js';
import { supabaseStorage, type StorageDriver } from './assets.js';
import { attachResponses, responseSchemas } from './contract.js';
import { ApiError } from './errors.js';
import { hookContext, type ContentHooks } from './hooks.js';
import { mountMcp } from './mcp-http.js';
import { consumeRate, createMemoryRateLimiter, registerOperations } from './operations.js';
import { createRealtimeNotifier, readDeliveryVersion, type RealtimeNotifier } from './realtime.js';
import { createRouter } from './router.js';
import { registerAdmin } from './routes/admin.js';
import { registerAssets } from './routes/assets.js';
import { registerDiscussions } from './routes/discussions.js';
import { registerEntries } from './routes/entries.js';
import { registerModels } from './routes/models.js';
import { registerPreviews } from './routes/previews.js';
import { registerQuery } from './routes/query.js';
import { registerWorkflows } from './routes/workflows.js';
import { runTick, workerSecretMatches, type TickOptions } from './tick.js';

export { canonicalJson } from './utils.js';

export type AppOptions = {
  rateLimit?: number;
  rateLimitStore?: 'memory' | 'database';
  rateLimitWindowMs?: number;
  hooks?: ContentHooks;
  storage?: StorageDriver;
  verifyIdentity?: IdentityVerifier;
  corsAllowedOrigins?: string[];
  /** Bearer secret for POST /v1/internal/tick. Defaults to WORKER_SECRET; unset disables it. */
  workerSecret?: string;
  /** Webhook delivery settings for the tick. Default to WEBHOOK_ENCRYPTION_KEY/ALLOWED_HOSTS. */
  tick?: TickOptions;
  /** Delivery-version broadcaster. Defaults to SUPABASE_REALTIME_ENABLED config; false disables. */
  realtime?: RealtimeNotifier | false;
  /** Keeps post-response work alive on runtimes that end it early (EdgeRuntime.waitUntil). */
  waitUntil?: (promise: Promise<unknown>) => void;
};

export const TICK_PATH = '/v1/internal/tick';

const CORS_ALLOW_HEADERS =
  'Authorization, Content-Type, Idempotency-Key, If-None-Match, Mcp-Session-Id, Mcp-Protocol-Version';
const CORS_ALLOW_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const CORS_EXPOSE_HEADERS = 'ETag, X-Request-Id, Retry-After, Mcp-Session-Id';

function validateOrigin(origin: string): string {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new Error(`Invalid CORS allowed origin: ${origin}`);
  }
  if (
    origin === '*' ||
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.origin !== origin
  ) {
    throw new Error(`CORS allowed origins must be exact origins, not ${origin}`);
  }
  return origin;
}

export function parseAllowedOrigins(raw = process.env.CORS_ALLOWED_ORIGINS): string[] {
  if (!raw || !raw.trim()) {
    return [];
  }
  return raw.split(',').map(value => validateOrigin(value.trim()));
}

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
  const allowedOrigins = new Set(
    options.corsAllowedOrigins?.map(validateOrigin) ?? parseAllowedOrigins(),
  );
  const notifier =
    options.realtime === false ? undefined : (options.realtime ?? createRealtimeNotifier());
  const tickOptions: TickOptions = options.tick ?? {
    webhookKey: process.env.WEBHOOK_ENCRYPTION_KEY || undefined,
    webhookAllowedHosts: (process.env.WEBHOOK_ALLOWED_HOSTS ?? '')
      .split(',')
      .map(host => host.trim())
      .filter(Boolean),
  };
  // Runs after the response, outside every write transaction, so it never delays or fails one.
  const announce = (before: string | undefined) => {
    const work = (async () => {
      try {
        const after = await readDeliveryVersion(db);
        if (after !== before) await notifier!.broadcast(after);
      } catch (error) {
        console.error('Realtime delivery check failed', (error as Error).message);
      }
    })();
    options.waitUntil?.(work);
    return work;
  };

  if (allowedOrigins.size > 0) {
    // Runs before rate limiting and any database access so preflights stay cheap.
    app.use('*', async (c, next) => {
      const origin = c.req.header('Origin');
      const allowed = origin !== undefined && allowedOrigins.has(origin);
      if (c.req.method === 'OPTIONS' && c.req.header('Access-Control-Request-Method')) {
        const headers: Record<string, string> = { Vary: 'Origin', 'Cache-Control': 'no-store' };
        if (allowed) {
          headers['Access-Control-Allow-Origin'] = origin;
          headers['Access-Control-Allow-Methods'] = CORS_ALLOW_METHODS;
          headers['Access-Control-Allow-Headers'] = CORS_ALLOW_HEADERS;
          headers['Access-Control-Max-Age'] = '600';
        }
        return new Response(null, { status: allowed ? 204 : 403, headers });
      }
      c.header('Vary', 'Origin');
      if (allowed) {
        c.header('Access-Control-Allow-Origin', origin);
        c.header('Access-Control-Expose-Headers', CORS_EXPOSE_HEADERS);
      }
      await next();
    });
  }

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Request-Id', randomUUID());
    const start = performance.now();

    try {
      // Scheduled publication must not be starved by a burst of public or management traffic.
      if (
        rateLimit &&
        c.req.path !== TICK_PATH &&
        (c.req.path.startsWith('/v1/') || c.req.path === '/mcp')
      ) {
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

    const delivery = c.req.method === 'GET' && c.req.path.startsWith('/v1/content');
    // Anonymous callers can only receive public models, so only they may share caches.
    if (delivery && c.req.header('Authorization') !== undefined) {
      c.header('Cache-Control', 'private, no-store');
      c.header('Vary', 'Authorization', { append: true });
    } else if (delivery && !c.req.path.includes('/assets/') && c.res.status === 200) {
      const etag = '"' + hash(await c.res.clone().text()) + '"';
      c.header('ETag', etag);
      c.header('Cache-Control', 'public, max-age=0, must-revalidate');
      c.header('Vary', 'Authorization', { append: true });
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

  if (notifier) {
    // Compare around each write instead of listing routes, so changeset commits, imports and
    // unarchives that change what is published are announced too. Nested /mcp calls re-enter here.
    app.use('/v1/*', async (c, next) => {
      const path = c.req.path;
      if (
        c.req.method === 'GET' ||
        c.req.method === 'OPTIONS' ||
        path === TICK_PATH ||
        path.startsWith('/v1/content') ||
        path.startsWith('/v1/preview')
      ) {
        return next();
      }
      let before: string | undefined;
      try {
        before = await readDeliveryVersion(db);
      } catch {
        return next();
      }
      await next();
      if (c.res.status < 400) {
        void announce(before);
      }
    });
  }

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

  app.get('/health', c => c.json({ status: 'ok', version: '1.1.1' }));

  // Probe delivery tables under the actual runtime role. Do not expose database errors or
  // credentials to an unauthenticated health checker.
  app.get('/ready', async c => {
    try {
      const result = await db.query('SELECT version FROM cms.delivery_version WHERE id=true');
      if (result.rows.length !== 1) throw new Error('Missing delivery version');
      await db.query('SELECT 1 FROM cms.publication_history LIMIT 1');
      await db.query('SELECT kind, delivery FROM cms.models LIMIT 1');
      await db.query('SELECT updated_at, published_at FROM cms.entries LIMIT 1');
      await db.query(
        'SELECT d.id, d.field, m.version, p.expires_at FROM cms.discussions d JOIN cms.discussion_messages m ON m.thread_id=d.id JOIN cms.entry_presence p ON p.entry_id=d.entry_id LIMIT 0',
      );
      return c.json({ status: 'ready', version: '1.1.1' });
    } catch {
      return c.json({ status: 'unavailable' }, 503);
    }
  });

  // Internal pg_cron/pg_net target: not part of the OpenAPI contract, MCP or the rate limiter.
  app.post(TICK_PATH, async c => {
    const secret = options.workerSecret ?? process.env.WORKER_SECRET;
    if (!secret) {
      throw new ApiError(503, 'worker_not_configured', 'Set WORKER_SECRET to enable the tick');
    }
    if (!workerSecretMatches(c.req.header('Authorization'), secret)) {
      throw new ApiError(401, 'unauthorized', 'A valid worker bearer secret is required');
    }
    let before: string | undefined;
    if (notifier) {
      before = await readDeliveryVersion(db).catch(() => undefined);
    }
    const result = await runTick(db, tickOptions);
    if (notifier && (result.schedules > 0 || result.expirations > 0)) {
      void announce(before);
    }
    return c.json(result);
  });

  const router = createRouter(app, db, { verifyIdentity: options.verifyIdentity });
  const storage = options.storage ?? supabaseStorage();

  registerOperations(router, metrics);
  registerModels(router);
  registerEntries(router);
  registerDiscussions(router);
  registerWorkflows(router);
  registerPreviews(router);
  registerAssets(router, storage);
  registerQuery(router);
  registerAdmin(router);
  attachResponses(router.paths);

  let spec: Record<string, unknown> | undefined;
  const openapi = () =>
    (spec ??= {
      openapi: '3.1.0',
      info: {
        title: 'supaCMS',
        version: '1.1.1',
        description:
          'Single-project content and preview API. Published delivery honors each model delivery level (public, authenticated, private). Schema profile: JSON Schema 2020-12, object root, local $defs only, no regex keywords.',
      },
      paths: router.orderedPaths(),
      components: {
        securitySchemes: {
          managementToken: { type: 'http', scheme: 'bearer' },
          previewToken: { type: 'http', scheme: 'bearer' },
          supabaseAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
        schemas: responseSchemas,
      },
    });

  app.get('/openapi.json', c => c.json(openapi()));
  mountMcp(app, openapi);

  return app;
}
