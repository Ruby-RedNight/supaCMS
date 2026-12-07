import { Hono } from 'hono';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { hash, issueToken } from './auth.js';
import { createApp } from './app.js';
import type { Database } from './db.js';

/** Optional server-to-server bridge for the showcase; never an admin UI. */
export function createShowcase(db: Database, options: { key: string; sessionsEnabled?: boolean }) {
  if (options.key.length < 32) {
    throw new Error('SHOWCASE_GATEWAY_KEY must contain at least 32 characters');
  }
  const app = new Hono();
  const api = createApp(db);
  const expected = Buffer.from(hash(options.key));

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Request-Id', randomUUID());
    const supplied = Buffer.from(hash(c.req.header('X-Dogfood-Key') ?? ''));
    if (!timingSafeEqual(supplied, expected)) {
      return c.json(
        { error: { code: 'unauthorized', message: 'Website gateway credential required' } },
        401,
      );
    }
    await next();
  });

  app.post('/_dogfood/session', async c => {
    if (!options.sessionsEnabled) {
      return c.json(
        { error: { code: 'playground_disabled', message: 'Interactive workspaces are disabled' } },
        503,
      );
    }
    let result: { token: string; entry: string } | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        result = await db.transaction(async tx => {
          const count = (
            await tx.query(
              "SELECT count(*)::integer AS n FROM cms.credentials WHERE id LIKE 'play-%' AND NOT revoked AND expires_at>now()",
            )
          ).rows[0].n;
          if (count >= 100) {
            return null;
          }
          const name = `play-${randomUUID()}`;
          const token = await issueToken(
            tx,
            name,
            ['content:read', 'content:write', 'content:publish'],
            ['playground-page', 'slideshow'],
          );
          await tx.query(
            "UPDATE cms.credentials SET policy=$2,expires_at=now()+interval '1 hour' WHERE id=$1",
            [name, JSON.stringify({ own_only: true })],
          );
          return { token, entry: name };
        });
        break;
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code === '40001' && attempt < 2) {
          continue;
        }
        throw error;
      }
    }
    if (!result) {
      return c.json(
        {
          error: { code: 'playground_capacity', message: 'Workspace capacity reached; try later' },
        },
        503,
      );
    }
    return c.json(result);
  });

  app.get('/_dogfood/status', async c => {
    const result = await db.query('SELECT version FROM cms.delivery_version WHERE id=true');
    if (result.rows.length !== 1) {
      return c.json({ error: { code: 'unavailable', message: 'CMS is not ready' } }, 503);
    }
    return c.json({
      backend: 'Supabase PostgreSQL',
      api: 'supaCMS',
      mode: 'live',
      storage: Boolean(process.env.SUPABASE_STORAGE_BUCKET),
    });
  });

  app.all('*', c => api.fetch(c.req.raw));
  app.onError((_error, c) =>
    c.json(
      { error: { code: 'unavailable', message: 'Showcase service is unavailable; retry later' } },
      503,
    ),
  );
  return app;
}
