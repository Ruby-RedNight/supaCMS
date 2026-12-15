import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { serve } from '@hono/node-server';
import { studioServer } from '../server';

test('Supabase access requires a CMS grant, supports the first model and signs out', async ({
  page,
}) => {
  let rotated = false;
  const api = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.headers.authorization !== (rotated ? 'Bearer rotated' : 'Bearer approved')) {
      res.writeHead(401);
      res.end(JSON.stringify({ error: { message: 'Access denied', code: 'unauthorized' } }));
      return;
    }
    if (req.url === '/functions/v1/supacms/v1/me')
      return res.end(JSON.stringify({ id: 'editor', scopes: ['admin'] }));
    if (req.url === '/functions/v1/supacms/v1/models' && req.method === 'POST') {
      let value = '';
      for await (const part of req) value += part;
      return res.end(JSON.stringify({ ...JSON.parse(value), version: 1 }));
    }
    res.end(JSON.stringify({ items: [] }));
  });
  await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
  const addr = api.address();
  if (!addr || typeof addr === 'string') throw Error('Missing test port');
  const port = 14353;
  const origin = 'http://127.0.0.1:' + port;
  const options = {
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    CMS_URL: 'http://127.0.0.1:' + addr.port + '/functions/v1/supacms',
    CMS_TOKEN: 'test-bootstrap-never-send',
  };
  expect(() =>
    studioServer(port, { ...options, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_rejected' }),
  ).toThrow();
  const app = studioServer(port, options);
  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' });
  try {
    let token = 'unmapped';
    let loggedOut = 0;
    await page.route('http://127.0.0.1:54321/auth/v1/**', async route => {
      const req = route.request();
      const headers = {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': '*',
      };
      if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
      if (req.url().includes('/logout')) {
        loggedOut++;
        return route.fulfill({ status: 204, headers });
      }
      if (req.url().includes('refresh_token')) {
        token = 'rotated';
        rotated = true;
      }
      if (req.postDataJSON().password === 'bad')
        return route.fulfill({
          headers,
          status: 400,
          json: { error_code: 'invalid_credentials', message: 'Bad password' },
        });
      return route.fulfill({
        headers,
        json: {
          access_token: token,
          refresh_token: 'test-refresh',
          token_type: 'bearer',
          expires_in: token === 'approved' ? 130 : 3600,
          user: { id: 'user', email: 'editor@example.org' },
        },
      });
    });
    expect(await (await page.request.get(origin + '/studio-demo')).json()).toEqual({
      demo: false,
      supabase: { url: options.SUPABASE_URL, key: options.SUPABASE_PUBLISHABLE_KEY },
    });
    await page.clock.install();
    await page.goto(origin);
    await page.getByRole('heading', { name: 'Sign in to Studio' }).waitFor();
    await page.setViewportSize({ width: 375, height: 740 });
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeInViewport();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByLabel('Email address').fill('editor@example.org');
    const login = async (password: string) => {
      await page.getByLabel('Password').fill(password);
      await page.getByRole('button', { name: 'Sign in' }).click();
    };
    await login('bad');
    await expect(page.getByRole('alert')).toContainText('Check your email');
    await login('test');
    await expect(page.getByRole('alert')).toContainText('CMS grant');
    token = 'approved';
    await login('test');
    await expect(page.getByText('editor@example.org')).toBeVisible();
    await page.getByRole('button', { name: 'New model' }).click();
    await page.getByLabel('Model name').fill('Essays');
    await page.getByLabel('Model ID').fill('essays');
    await page.getByLabel('Field ID').fill('title');
    await page.getByRole('button', { name: 'Add field' }).click();
    await page.clock.fastForward(65000);
    await expect.poll(() => rotated).toBe(true);
    await page.getByRole('button', { name: 'Create model' }).click();
    await expect(page.getByText('Model saved.')).toBeVisible();
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-refresh');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(loggedOut).toBe(2);
  } finally {
    server.close();
    api.close();
  }
});
