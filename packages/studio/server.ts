import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';

function originUrl(value: string | undefined, name: string) {
  const url = URL.parse(value || '');
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error(`Set ${name} to an HTTPS or loopback URL without credentials`);
  return url;
}

function publicKey(key: string | undefined): key is string {
  if (!key) return false;
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  // A legacy anon JWT can also be public. Never send a service-role key.
  if (key.split('.').length !== 3) return false;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'anon';
  } catch {
    return false;
  }
}

export function studioServer(port: number, env = process.env) {
  const auth = originUrl(env.SUPABASE_URL, 'SUPABASE_URL');
  const cms = originUrl(env.CMS_URL, 'CMS_URL');
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  if (auth.pathname !== '/') throw new Error('Use the project origin for SUPABASE_URL');
  if (!publicKey(key)) {
    throw new Error('Set SUPABASE_PUBLISHABLE_KEY to your public sb_publishable_ key');
  }
  const origin = 'http://127.0.0.1:' + port;
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (
      c.req.header('Host') !== new URL(origin).host ||
      (c.req.header('Origin') && c.req.header('Origin') !== origin) ||
      (c.req.method !== 'GET' && c.req.header('Origin') !== origin)
    )
      return c.text('Local Studio only', 403);
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('X-Frame-Options', 'DENY');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
  });
  // Explicit allowlist. Never return the bootstrap token or server environment.
  app.get('/studio-demo', c => c.json({ demo: false, supabase: { url: auth.origin, key } }));
  app.all('/v1/*', async c => {
    const req = c.req.raw;
    const path = new URL(req.url);
    const target = new URL(cms);
    target.pathname = cms.pathname.replace(/\/$/, '') + path.pathname;
    target.search = path.search;
    const headers = new Headers();
    for (const field of ['authorization', 'content-type', 'idempotency-key', 'if-match']) {
      const value = req.headers.get(field);
      if (value) headers.set(field, value);
    }
    try {
      const result = await fetch(target, {
        method: req.method,
        headers,
        redirect: 'error',
        signal: req.signal,
        body: req.body ? await req.arrayBuffer() : undefined,
      });
      // The SDK only consumes JSON. Do not serve arbitrary upstream HTML or cookies on Studio's origin.
      return new Response(result.body, {
        status: result.status,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      return c.json(
        { error: { code: 'connection_failed', message: 'Studio cannot reach the CMS.' } },
        502,
      );
    }
  });
  app.use('*', serveStatic({ root: './packages/studio/dist' }));
  return app;
}

export function startConnectedStudio(port: number) {
  const app = studioServer(port);
  serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () => {
    console.log('Sign in to supaCMS Studio at http://127.0.0.1:' + port);
  });
}
