import { expect, test } from '@playwright/test';
import { layoutSchema, type PageRow } from '../src/layout';

test('promote a section, edit all linked drafts and detach one occurrence', async ({
  page,
  baseURL,
  context,
}) => {
  const model = 'z-share-' + crypto.randomUUID();
  const source = 'author-' + crypto.randomUUID();
  const destination = 'target-' + crypto.randomUUID();
  const headers = () => ({ Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() });
  const created = await page.request.post('/v1/models', {
    headers: headers(),
    data: {
      id: model,
      title: 'Linked pages',
      schema: { type: 'object', properties: { title: { type: 'string' }, layout: layoutSchema } },
    },
  });
  expect(created.ok()).toBe(true);
  for (const [id, data] of [
    [
      source,
      {
        title: 'Source article',
        layout: [{ _key: 'original', kind: 'quote', body: 'Starting text', heading: 'Ada' }],
      },
    ],
    [destination, { title: 'Destination article' }],
  ]) {
    const result = await page.request.post('/v1/entries', {
      headers: headers(),
      data: { id, model, data },
    });
    expect(result.ok()).toBe(true);
  }
  const read = async (id: string) => (await page.request.get('/v1/entries/' + id)).json();
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  const canvas = page.locator('.sectionCanvas blockquote');
  await page.goto('/#entry=' + destination + '&field=%2Flayout');
  await b('Add section').click();
  await b('Reuse').click();
  await page
    .locator('.libraryOption')
    .filter({ hasText: 'Source article' })
    .getByRole('button', { name: 'Link', exact: true })
    .click();
  await page.getByLabel('Section name').fill('Shared field note');
  await b('Create and link both drafts').click();
  await expect(canvas).toHaveText('Starting text');
  const sourceAfter = await read(source);
  expect(sourceAfter.revision).toBe(2);
  const original = sourceAfter.data.layout[0];
  expect(original).toMatchObject({ _key: 'original', kind: 'shared' });
  expect((await read(original.reference)).model).toBe('shared_sections');
  const other = await context.newPage();
  await other.goto('/#entry=' + source + '&field=%2Flayout');
  await expect(other.locator('.sectionCanvas blockquote')).toHaveText('Starting text');
  await b('Add section').click();
  await b('Reuse').click();
  await b('Link Shared field note').click();
  await expect(canvas).toHaveCount(2);
  await b('Edit shared section').click();
  await page.getByRole('dialog').getByLabel('Quotation').fill('Updated everywhere');
  await b('Save shared draft').click();
  await expect(canvas).toHaveText(['Updated everywhere', 'Updated everywhere']);
  await expect(other.locator('.sectionCanvas blockquote')).toHaveText('Updated everywhere');
  await b('Detach').click();
  await page.getByLabel('Quotation').fill('Just this one');
  await expect(canvas).toHaveText(['Updated everywhere', 'Just this one']);
  await b('Save draft').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const rows: PageRow[] = (await read(destination)).data.layout;
  expect(rows[0]).toMatchObject({ kind: 'shared', reference: original.reference });
  expect(rows[1]).toMatchObject({ kind: 'quote', body: 'Just this one' });
  expect(rows[0]._key).not.toBe(rows[1]._key);
  expect((await read(source)).revision).toBe(2);
  await other.goto('/#entry=' + original.reference);
  await expect(other.getByLabel('Quotation')).toHaveValue('Updated everywhere');
  await other.getByLabel('Quotation').fill('Edited in collection');
  await other.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(canvas).toHaveText(['Edited in collection', 'Just this one']);
  await other.close();
});

test('shared controls stay on the website, update two pages and allow a local copy', async ({
  page,
  context,
  baseURL,
}) => {
  const second = await context.newPage();
  const id = 'site-' + crypto.randomUUID();
  const sample = await (await page.request.get('/v1/entries/story-0')).json();
  expect(
    (
      await page.request.post('/v1/entries', {
        headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
        data: { id, model: 'articles', data: { ...sample.data, title: 'Off the path' } },
      })
    ).ok(),
  ).toBeTruthy();
  const url = '/_edit/' + id;
  await page.goto(url);
  await second.goto('/?demo-site=story-1');
  const other = second.locator('.siteLayout h3');
  await expect(other).toHaveText('Trail notes');
  const edit = page.getByRole('button', { name: 'Edit shared section 2' });
  const header = page.locator('.siteLayout h3');
  await edit.click();
  expect(page.url()).toBe(baseURL + url);
  expect(context.pages()).toHaveLength(2);
  await page.getByLabel('Heading', { exact: true }).fill('Walking guide');
  await expect(header).toHaveText('Walking guide');
  await page.getByRole('button', { name: 'Save shared draft' }).click();
  await expect(other).toHaveText('Walking guide');
  await expect(edit).toBeVisible();
  const read = async (id: string) => (await page.request.get('/v1/entries/' + id)).json();
  expect((await read('shared-trail')).published_revision).toBe(1);
  const parent = await read(id);
  expect(parent.data.layout[1].reference).toBe('shared-trail');
  await page.setViewportSize({ width: 390, height: 820 });
  await edit.click();
  await page.getByText('Detach for this page').click();
  await page.getByLabel('Heading', { exact: true }).fill('Private path');
  await page.getByRole('button', { name: 'Save page draft' }).click();
  await page.waitForURL(/_preview=1/);
  await expect(header).toHaveText('Private path');
  await expect(other).toHaveText('Walking guide');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.locator('.editSiteSection:visible')).toHaveCount(0);
  expect((await read(id)).data.layout[1].reference).toBeUndefined();
});

test('upgrade a legacy builder field without changing existing sections', async ({
  page,
  baseURL,
}) => {
  const id = 'legacy-' + crypto.randomUUID();
  const old = {
    ...layoutSchema,
    items: {
      type: 'object',
      properties: {
        _key: { type: 'string' },
        kind: { type: 'string', enum: ['hero', 'quote'] },
        heading: { type: 'string', maxLength: 55 },
      },
      required: ['_key', 'kind'],
      additionalProperties: false,
    },
  };
  const created = await page.request.post('/v1/models', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      id,
      title: 'Legacy page fixture',
      schema: { type: 'object', properties: { title: { type: 'string' }, layout: old } },
    },
  });
  expect(created.ok()).toBeTruthy();
  await page.goto('/');
  await page.getByRole('navigation').getByText('Content models').click();
  await page.getByRole('main').getByText('Legacy page fixture').click();
  await page.getByText('Enable linked sections').click();
  await page.getByText('Save new version').click();
  await expect(page.getByRole('status')).toHaveText('Model saved.');
  const model = (await (await page.request.get('/v1/models')).json()).items.find(
    (m: { id: string }) => m.id === id,
  );
  expect(model.schema.properties.layout.items.properties.heading.maxLength).toBe(55);
  expect(model.schema.properties.layout.items.properties.reference['x-cms-reference']).toBe(
    'shared_sections',
  );
});

test('start a page layout directly on a mobile site', async ({ page, baseURL, context }) => {
  const id = 'site-layout-' + crypto.randomUUID();
  const sample = await (await page.request.get('/v1/entries/story-0')).json();
  delete sample.data.layout;
  const created = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: { id, model: 'articles', data: sample.data },
  });
  expect(created.ok()).toBe(true);
  await page.setViewportSize({ width: 375, height: 810 });
  await page.goto('/?demo-site=' + id);
  const site = page.locator('.siteLayout');
  await site.getByText('Add section').click();
  await site.getByRole('button', { name: 'Hero', exact: true }).click();
  await site.getByLabel('Heading', { exact: true }).fill('Mountain country');
  await site.getByText('Save page draft').click();
  await expect(site.locator('h3')).toHaveText('Mountain country');
  await expect(site.getByText('Add section')).toBeVisible();
  expect(context.pages()).toHaveLength(1);
  const saved = await (await page.request.get('/v1/entries/' + id)).json();
  expect(saved.data.layout).toMatchObject([{ kind: 'hero', heading: 'Mountain country' }]);
});
