import { test, expect } from '@playwright/test';
test('find the shared header and create and reopen a separate menu', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await button('Navigation').click();
  await expect(page).toHaveURL(/#navigation$/);
  await expect(page.getByRole('link', { name: 'View published site' })).toHaveAttribute(
    'href',
    '/articles/above-the-tree-line',
  );
  await page.reload();
  await page.getByRole('button', { name: /Main navigation.*Site settings/ }).click();
  const draft = await (await page.request.get('/v1/entries/settings')).json();
  await expect(page.getByLabel('Link text', { exact: true }).first()).toHaveValue(
    draft.data.navigation[0].items[0].label,
  );
  await button('Navigation').click();
  await button('New shared menu').click();
  await page.getByLabel('Menu name').fill('Footer links');
  await page.getByLabel('Model ID').fill('footer_' + crypto.randomUUID().replaceAll('-', ''));
  await button('Create model and edit menu').click();
  await expect(page.getByLabel('Accessible name')).toHaveValue('Footer links');
  await button('Add to Menu items').click();
  await button('Dropdown').click();
  await page.getByLabel('Menu label').fill('About');
  await button('Add to Links').click();
  await button('Link').click();
  await page.getByLabel('Link text', { exact: true }).last().fill('Our team');
  await page.getByRole('button', { name: 'Choose page' }).last().click();
  await page.getByLabel('Filter by model').selectOption('products');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Summit pack/ })
    .click();
  await expect(page.getByLabel('Link text', { exact: true }).last()).toHaveValue('Our team');
  await expect(page.getByText('/products/summit-pack', { exact: true })).toBeVisible();
  await button('Use URL').click();
  await expect(page.getByLabel('Destination', { exact: true }).last()).toHaveValue(
    '/products/summit-pack',
  );
  await page.getByLabel('Destination', { exact: true }).last().fill('/team');
  await button('Save draft').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await button('Navigation').click();
  await page.getByRole('button', { name: /Footer links.*About/ }).click();
  await expect(page.getByLabel('Destination', { exact: true }).last()).toHaveValue('/team');
});

test('nested menu items use the available field width', async ({ page }) => {
  await page.goto('/#entry=settings&field=%2Fnavigation');
  const items = page.locator('[data-container="items"]');
  await expect(items).toBeVisible();
  await expect(items.getByLabel('Destination', { exact: true }).first()).toContainText(
    'Above the tree line',
  );
  await items.getByRole('button', { name: 'Use URL' }).first().click();
  await expect(items.getByLabel('Destination', { exact: true }).first()).toHaveJSProperty(
    'tagName',
    'INPUT',
  );
  await expect(items.getByLabel('Link target').first().locator('option:checked')).toHaveText(
    'Same tab',
  );
  for (const width of [1390, 539, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const sizes = await items.evaluate(el => ({
      width: el.clientWidth,
      panel: el.closest('.structuredRow')!.clientWidth,
      overflow: el.scrollWidth - el.clientWidth,
    }));
    expect(sizes.width).toBeGreaterThan(sizes.panel * 0.9);
    expect(sizes.overflow).toBeLessThanOrEqual(1);
  }
});

test('pick an existing page on the canvas and publish a tracked link', async ({
  page,
  baseURL,
}) => {
  const id = 'linked-' + crypto.randomUUID();
  const sample = await (await page.request.get('/v1/entries/story-6')).json();
  const post = (url: string, data: unknown) =>
    page.request.post(url, {
      headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
      data,
    });
  expect(
    (
      await post('/v1/entries', {
        id,
        model: 'articles',
        data: { ...sample.data, composition: [] },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/?demo-site=' + id);
  const root = page.locator('[data-cms-field="/composition"]');
  const button = (name: string) => root.getByRole('button', { name, exact: true });
  await button('Add to Composition').click();
  await button('Call to action').click();
  await root.getByLabel('Heading', { exact: true }).fill('Continue reading');
  await button('Choose page').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search published pages').fill('cedar forest');
  await dialog.getByRole('button', { name: /Into the cedar forest/ }).click();
  await expect(root.getByLabel('Link text', { exact: true })).toHaveValue('Into the cedar forest');
  await button('Save draft').click();
  await expect(root.locator('[data-site-block=cta]')).toContainText('Continue reading');
  const entry = await (await page.request.get('/v1/entries/' + id)).json();
  expect(entry.data.composition[0].href).toEqual({
    _type: 'link',
    kind: 'internal',
    entry: 'story-3',
  });
  const refs = await (await page.request.get('/v1/entries/' + id + '/references')).json();
  expect(refs.outgoing).toContainEqual({ entry: 'story-3', path: '/composition/0/href' });
  const published = await page.context().newPage();
  expect(
    (
      await post('/v1/entries/' + id + '/publish', {
        revision: entry.revision,
        expected_published_revision: null,
      })
    ).ok(),
  ).toBeTruthy();
  await published.goto('/?demo-site=' + id + '&published=1');
  await expect(published.getByRole('link', { name: 'Into the cedar forest' })).toHaveAttribute(
    'href',
    '/articles/into-the-cedar-forest',
  );
});

test('page picker skips unrouted batches and explains an outdated demo', async ({ page }) => {
  await page.route('**/studio-demo', route => route.fulfill({ json: { demo: true } }));
  let legacy = false;
  await page.route(/\/v1\/content\?/, async route => {
    if (new URL(route.request().url()).searchParams.has('after'))
      return route.fulfill({
        json: {
          items: [
            {
              id: 'ridge-flask',
              model: 'products',
              data: { title: 'Ridge flask' },
              url: '/products/ridge-flask',
            },
          ],
        },
      });
    await route.fulfill({
      json: {
        items: [{ id: 'settings', model: 'settings', data: { title: 'Settings' }, url: null }],
        next_cursor: legacy ? undefined : 'more',
      },
    });
  });
  await page.goto('/#entry=settings&field=%2Fnavigation');
  const change = page.getByRole('button', { name: 'Change page' }).first();
  await change.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: /Ridge flask/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  legacy = true;
  await change.click();
  await expect(dialog.getByRole('status')).toContainText('older demo');
});
