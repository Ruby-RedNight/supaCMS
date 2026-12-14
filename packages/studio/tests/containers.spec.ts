import { test, expect } from '@playwright/test';
test('independent container rules on the site, in the harness and on direct writes', async ({
  page,
  baseURL,
}) => {
  const id = 'slots-' + crypto.randomUUID();
  const headers = () => ({ Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() });
  const sample = await (await page.request.get('/v1/entries/story-0')).json();
  const created = await page.request.post('/v1/entries', {
    headers: headers(),
    data: { id, model: 'articles', data: sample.data },
  });
  expect(created.ok()).toBe(true);
  const ctx = await (await page.request.get('/v1/agent/context')).json();
  const model = ctx.models.find((m: { id: string }) => m.id === 'articles');
  expect(model.containers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: '/lead',
        block_types: ['quote', 'callout'],
        maxItems: 1,
        region: 'lead',
      }),
      expect.objectContaining({
        path: '/closing/@{key}/children',
        block_types: ['text', 'quote'],
        maxItems: 3,
      }),
    ]),
  );
  const patch = (path: string, value: unknown) =>
    page.request.patch('/v1/entries/' + id, {
      headers: headers(),
      data: { expected_revision: 1, operations: [{ op: 'set', path, value }] },
    });
  const quote = { _key: 'a', kind: 'quote', text: 'Testing' };
  for (const bad of [
    [{ ...quote, kind: 'text' }],
    [{ _key: 'b', text: 'Missing kind' }],
    [quote, { ...quote, _key: 'b' }],
  ]) {
    expect((await patch('/lead', bad)).status()).toBe(422);
  }
  expect(
    (
      await patch('/closing', [
        { _key: 'g', kind: 'group', text: 'A', children: [{ ...quote, kind: 'callout' }] },
      ])
    ).status(),
  ).toBe(422);
  await page.goto('/?demo-site=' + id);
  const lead = page.locator('[data-cms-field="/lead"]');
  await lead.getByText('Add to Lead').click();
  await expect(lead.getByRole('button', { name: 'Image', exact: true })).toHaveCount(0);
  await lead.getByRole('button', { name: 'Quote', exact: true }).click();
  await lead.getByLabel('Quotation', { exact: true }).fill('Introductory quote');
  await expect(lead.getByRole('button', { name: 'Add to Lead' })).toBeDisabled();
  await lead.getByText('Save draft').click();
  await expect(page).toHaveURL(/_preview=1/);
  await expect(lead.locator('.contentBlock')).toHaveText('Introductory quote');
  const notes = page.locator('[data-cms-field="/closing"]');
  await notes.getByText('Add to Closing notes').click();
  await notes.getByRole('button', { name: 'Group', exact: true }).click();
  await notes.getByLabel('Group heading', { exact: true }).fill('Footnotes');
  await notes.getByRole('button', { name: 'Add to Notes' }).click();
  await notes.getByRole('button', { name: 'Text', exact: true }).click();
  await notes.getByLabel('Text', { exact: true }).fill('Bring water');
  await notes.getByText('Save draft').click();
  await expect(notes.locator('.contentBlock.group')).toContainText('Bring water');
  const saved = await (await page.request.get('/v1/entries/' + id)).json();
  expect(saved.data.lead[0].text).toBe('Introductory quote');
  expect(saved.data.closing[0].children[0]).toMatchObject({ kind: 'text', text: 'Bring water' });
});
test('define limits and allowed types through the model designer', async ({ page }) => {
  const id = 'containers-' + crypto.randomUUID();
  await page.goto('/');
  await page.getByRole('navigation').getByText('Content models').click();
  await page.getByText('New model').click();
  await page.getByLabel('Model name').fill(id);
  await page.getByLabel('Model ID').fill(id);
  await page.getByLabel('Field ID').fill('banner');
  await page.getByLabel('Field type').selectOption('blocks');
  await page.getByLabel('Maximum').fill('1');
  for (const kind of ['Text', 'Heading', 'Callout', 'Image'])
    await page.getByRole('checkbox', { name: kind, exact: true }).uncheck();
  await page.getByText('Add field').click();
  await page.getByText('Create model').click();
  await expect(page.getByRole('status')).toHaveText('Model saved.');
  const get = async () =>
    (await (await page.request.get('/v1/models/' + id + '/contract')).json()).input_schema
      .properties.data.properties.banner;
  expect((await get()).items.properties.kind.enum).toEqual(['quote']);
  await page.locator('main').getByText(id, { exact: true }).first().click();
  await page.getByText('Configure banner').click();
  await page.getByLabel('Maximum').fill('3');
  await page.getByText('Apply rules').click();
  await page.getByText('Save new version').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await get()).maxItems).toBe(3);
});
