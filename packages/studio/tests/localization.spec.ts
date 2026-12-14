import { expect, test } from '@playwright/test';

test('assign an unpublished source, translate, revise and filter by language', async ({
  page,
  baseURL,
}) => {
  const id = 'translation-' + crypto.randomUUID();
  const created = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      model: 'authors',
      id,
      data: { name: 'Mountain guide', biography: 'A walk in the woods.' },
    },
  });
  expect(created.ok()).toBeTruthy();
  await page.goto('/#entry=' + id);
  await page.getByRole('button', { name: 'Translations', exact: true }).click();
  await page.getByLabel('Source language').selectOption('en');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Assign language' }).click();
  await page.getByRole('button', { name: 'Translate to French' }).click();
  await page.getByLabel('French Name').fill('Guide de montagne');
  await page.route(
    '**/v1/entries/*/locale',
    route =>
      route.fulfill({
        status: 503,
        json: { error: { message: 'Please retry', code: 'temporary' } },
      }),
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Create translation' }).click();
  await expect(page.getByRole('alert')).toContainText('Please retry');
  await page.getByRole('button', { name: 'Retry linking' }).click();
  await page.getByRole('button', { name: 'Compare French' }).click();
  await expect(page.getByLabel('French Name')).toHaveValue('Guide de montagne');
  await page.getByLabel('French Biography').fill('Une promenade en forêt.');
  await page.getByRole('button', { name: 'Save translation' }).click();
  await page.getByRole('button', { name: 'Open French' }).click();
  await expect(page.locator('h1')).toHaveText('Guide de montagne');
  await expect(page.getByLabel(/^Biography/)).toHaveValue('Une promenade en forêt.');
  await page.getByRole('button', { name: 'All entries' }).click();
  await page.getByRole('navigation').getByText('Languages', { exact: true }).click();
  await page.getByRole('button', { name: /French fr/ }).click();
  await page.getByLabel('Language collection').selectOption('authors');
  await expect(page.getByText('Guide de montagne', { exact: true })).toBeVisible();
  await expect(page.getByText('Mountain guide', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Manage languages')).toHaveCount(0);
  const authors = await (await page.request.get('/v1/entries?model=authors&limit=100')).json();
  expect(
    authors.items.filter((a: { data: { name: string } }) => a.data.name === 'Guide de montagne'),
  ).toHaveLength(1);
  const group = await (await page.request.get('/v1/entries?translation_key=' + id)).json();
  expect(group.items).toHaveLength(2);
  expect(group.items).toContainEqual(expect.objectContaining({ id, locale: 'en', revision: 1 }));
  expect(group.items).toContainEqual(
    expect.objectContaining({ locale: 'fr', revision: 2, status: 'draft' }),
  );
});

test('translate rich text without losing its formatting', async ({ page, baseURL }) => {
  const id = 'rich-' + crypto.randomUUID();
  const headers = { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() };
  const sections = [
    {
      _type: 'block',
      _key: 'b1',
      style: 'normal',
      markDefs: [],
      children: [{ _type: 'span', _key: 's1', text: 'Hello', marks: ['strong'] }],
    },
  ];
  const result = await page.request.post('/v1/entries', {
    headers,
    data: {
      model: 'articles',
      id,
      data: {
        title: 'Field notes in English',
        summary: 'Summary',
        body: 'Body',
        category: 'Essay',
        cover: 'Blue hour',
        sections,
      },
    },
  });
  expect(result.ok()).toBeTruthy();
  const group = await page.request.put('/v1/entries/' + id + '/locale', {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    data: { locale: 'en', translation_key: id, expected_revision: 1 },
  });
  expect(group.ok()).toBeTruthy();
  await page.goto('/');
  await page.getByRole('navigation').getByText('Languages', { exact: true }).click();
  await page.getByText('Field notes in English', { exact: true }).click();
  await page.getByRole('button', { name: 'Translate to Spanish' }).click();
  await page.getByLabel('Formatted text').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('Hola');
  await page.getByRole('button', { name: 'Create translation' }).click();
  await page.getByRole('button', { name: 'Open Spanish' }).click();
  await expect(page.getByLabel('Formatted text')).toHaveText('Hola');
  await expect(page.locator('article .strong')).toHaveText('Hola');
});
