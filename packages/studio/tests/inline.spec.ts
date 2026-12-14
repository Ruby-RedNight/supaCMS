import { test, expect } from '@playwright/test';
import { buildSync } from 'esbuild';

test('inline editing is limited to opted-in root text in live previews', async ({ page }) => {
  const dock = buildSync({
    entryPoints: ['packages/client/dist/preview-dock.js'],
    bundle: true,
    write: false,
    globalName: 'Dock',
    format: 'iife',
  }).outputFiles[0].text;
  await page.route('https://inline.test/**', route =>
    route.request().url().includes('/api/')
      ? route.fulfill({ json: { session: 's', version: 1 } })
      : route.fulfill({
          contentType: 'text/html',
          body: '<h1 data-cms-entry="a" data-cms-field="/title">Hello</h1><p data-cms-entry="b" data-cms-field="/title">Reference</p><span data-cms-entry="a" data-cms-field="/other">Protected</span>',
        }),
  );
  await page.goto('https://inline.test/');
  await page.addScriptTag({ content: dock });
  for (const mode of ['snapshot', 'live']) {
    await page.evaluate(
      mode =>
        (window as any).Dock.mountPreviewDock({
          context: {
            session: 's',
            mode,
            entry: 'a',
            expires_at: new Date(Date.now() + 60000).toISOString(),
          },
          inline: {
            revision: 9,
            fields: ['/title'],
            save: async (change: unknown) => {
              (window as any).change = change;
              throw Error('A newer draft exists');
            },
          },
        }),
      mode,
    );
    await expect(page.locator('[data-supacms-edit]')).toHaveCount(mode === 'live' ? 1 : 0);
    for (const t of ['Protected', 'Reference']) {
      await page.getByText(t, { exact: true }).click();
      await expect(page.locator('[contenteditable]')).toHaveCount(0);
    }
  }
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.locator('[data-supacms-edit]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('h1').focus();
  await page.keyboard.press('Enter');
  await page.locator('h1').fill('Keep me');
  await page.getByText('Save draft').click();
  await expect(page.getByText('A newer draft exists')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Keep me');
  expect(await page.evaluate(() => (window as any).change)).toEqual({
    entry: 'a',
    field: '/title',
    value: 'Keep me',
    expected_revision: 9,
  });
  await page.locator('h1').press('Escape');
  await expect(page.locator('h1')).toHaveText('Hello');
});
test('open Ridgeline, edit directly, and keep published content intact', async ({
  page,
  baseURL,
}) => {
  const response = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      model: 'articles',
      id: 'inline-draft',
      data: {
        title: 'Hill walk',
        body: 'Fog.',
        category: 'Essay',
        cover: 'Blue hour',
        summary: 'Field notes',
      },
    },
  });
  expect(response.ok()).toBe(true);
  const pub = await page.request.post('/v1/entries/inline-draft/publish', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: { revision: 1, expected_published_revision: null },
  });
  expect(pub.ok()).toBe(true);
  await page.goto('/#entry=inline-draft');
  const opened = page.context().waitForEvent('page');
  await page.getByText('Open site', { exact: true }).click();
  const site = await opened;
  await expect(site.locator('[data-supacms-edit]')).toHaveCount(10);
  await expect(site.locator('[data-supacms-edit="component"]')).toHaveCount(5);
  await site.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(site.locator('.siteAddBlock:visible')).toHaveCount(0);
  await site.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(site.locator('.siteAddBlock:visible')).toHaveCount(5);
  await site.locator('h1').click();
  await expect(site.locator('h1')).toBeFocused();
  await site.locator('h1').fill('Out on the hill');
  await site.locator('.printTitle p').click();
  await site.locator('.printTitle p').fill('A brighter morning');
  await site.locator('.siteCover').click();
  await site.getByLabel('Cover', { exact: true }).selectOption('Pine valley');
  await site.locator('.printTitle strong').click();
  await site.getByLabel('Category', { exact: true }).selectOption('Interview');
  await expect(site.getByText('4 changes')).toBeVisible();
  await site.getByText('Save draft').click();
  await site.waitForURL(/_preview=1/);
  await expect(site.locator('h1')).toHaveText('Out on the hill');
  const draft = await (await page.request.get('/v1/entries/inline-draft')).json();
  expect(draft.data).toMatchObject({
    category: 'Interview',
    cover: 'Pine valley',
    summary: 'A brighter morning',
  });
  expect(draft.revision).toBe(2);
  expect(draft.published_revision).toBe(1);
  expect(draft.data.title).toBe('Out on the hill');
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByLabel(/^Title/)).toHaveValue('Out on the hill');
});
test('touch the pencil and cancel multiple edits without saving', async ({ browser, baseURL }) => {
  const phone = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await phone.newPage();
    await page.goto(baseURL + '/?demo-site=story-0');
    const title = page.locator('h1');
    const initial = await title.innerText();
    await expect(title).toHaveAttribute('data-supacms-edit', 'text');
    const rect = (await title.boundingBox())!;
    await page.touchscreen.tap(rect.x + rect.width + 5, rect.y - 4);
    await expect(title).toHaveAttribute('contenteditable', 'plaintext-only');
    await title.fill('Temporary text');
    await page.locator('.printTitle p').tap();
    await page.locator('.printTitle p').fill('Another temporary edit');
    await page.getByRole('button', { name: 'Cancel' }).tap();
    await expect(title).toHaveText(initial);
    await expect(page.locator('.printTitle p')).not.toHaveText('Another temporary edit');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await phone.close();
  }
});
test('field controls follow the selected field on scroll and resize', async ({ page }) => {
  await page.goto('/?demo-site=story-0');
  const cover = page.locator('.siteCover');
  const tools = page.getByRole('group', { name: 'Field controls' });
  await cover.click();
  await expect(tools).toBeVisible();
  async function distance() {
    const field = await cover.boundingBox(),
      controls = await tools.boundingBox();
    if (!field || !controls) return Infinity;
    return Math.min(
      Math.abs(field.y - controls.y - controls.height),
      Math.abs(controls.y - field.y - field.height),
    );
  }
  await expect.poll(distance).toBeLessThan(35);
  await page.evaluate(() => window.scrollBy(0, 100));
  await expect.poll(distance).toBeLessThan(35);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(distance).toBeLessThan(35);
  // Height may already be correct while the next animation frame is still
  // repositioning the toolbar horizontally for the mobile viewport.
  await expect(async () => {
    const bounds = await tools.boundingBox();
    expect(bounds!.x).toBeGreaterThan(0);
    expect(bounds!.x + bounds!.width).toBeLessThan(390);
    expect(await distance()).toBeLessThan(35);
  }).toPass({ timeout: 3000 });
  await page.keyboard.press('Escape');
  await expect(tools).toHaveCount(0);
});
