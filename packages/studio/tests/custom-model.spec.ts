import { test, expect } from '@playwright/test';

test('design a collection and a custom block, edit on the page and publish it', async ({
  page,
  baseURL,
}) => {
  const model = 'events-' + crypto.randomUUID(),
    id = 'event-' + crypto.randomUUID();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await page.getByRole('navigation').getByText('Content models').click();
  await page.getByText('New model').click();
  await page.getByLabel('Model name').fill('Events');
  await page.getByLabel('Model ID').fill(model);
  await page.getByLabel('Delivery').selectOption('public');
  await page.getByLabel('Field ID').fill('agenda');
  await page.getByLabel('Field type').selectOption('custom blocks');
  await page.getByLabel('Block ID').fill('event-card');
  await page.getByLabel('Block name').fill('Event card');
  await page.getByLabel('Property ID').fill('venue');
  await page.getByLabel('Property label').fill('Location');
  await page.getByLabel('Required property').check();
  await button('Add property').click();
  await page.getByLabel('Property ID').last().fill('capacity');
  await page.getByLabel('Property type').last().selectOption('Integer');
  await button('Add field').click();
  await button('Create model').click();
  await expect(page.getByRole('status')).toHaveText('Model saved.');
  const post = (url: string, data: unknown) =>
    page.request.post(url, {
      headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
      data,
    });
  const invalid = await post('/v1/entries', {
    id,
    model,
    data: { agenda: [{ _key: 'a', kind: 'event-card', capacity: 2 }] },
  });
  expect(invalid.status()).toBeGreaterThanOrEqual(400);
  const res = await post('/v1/entries', { id, model, data: { agenda: [] } });
  expect(res.ok()).toBeTruthy();
  await page.goto('/?demo-site=' + id);
  await button('Add to Agenda').click();
  await button('Event card').click();
  await page.getByLabel('Location', { exact: true }).fill('North hall');
  await page.getByLabel('Capacity', { exact: true }).fill('30');
  await button('Save draft').click();
  await expect(page.locator('[data-site-block=event-card]')).toContainText('North hall');
  const entry = await (await page.request.get('/v1/entries/' + id)).json();
  expect(entry.data.agenda[0]).toMatchObject({
    kind: 'event-card',
    venue: 'North hall',
    capacity: 30,
  });
  const published = await page.context().newPage();
  const publish = await post('/v1/entries/' + id + '/publish', {
    revision: entry.revision,
    expected_published_revision: null,
  });
  expect(publish.ok()).toBeTruthy();
  await published.goto('/?demo-site=' + id + '&published=1');
  await expect(published.locator('[data-site-block=event-card] dd')).toHaveText([
    'North hall',
    '30',
  ]);
});
