import { test, expect } from '@playwright/test';
test('discussion posts and replies persist across reloads, link from Home and resolve independently of drafts', async ({
  page,
  baseURL,
}) => {
  const id = 'discussion-' + crypto.randomUUID();
  const response = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: { id, model: 'authors', data: { name: 'Thread tester' } },
  });
  expect(response.ok()).toBe(true);
  await page.goto('/#entry=' + id);
  await page.getByRole('button', { name: 'Discussion', exact: true }).click();
  await page.getByLabel('New comment').fill('Check the biography');
  await page.getByText('Assign to me').click();
  await page.getByText('Post comment').click();
  await expect(page.getByText('Check the biography')).toBeVisible();
  await page.goto('/');
  await page.getByRole('button', { name: /Check the biography/ }).click();
  await page.getByLabel('Reply', { exact: true }).fill('Everything looks good');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.getByText('Everything looks good')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Everything looks good')).toBeVisible();
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(page.getByText('Resolved by demo-editor')).toBeVisible();
  await page.getByRole('button', { name: 'Reopen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resolve', exact: true })).toBeVisible();
  expect((await (await page.request.get('/v1/entries/' + id)).json()).revision).toBe(1);
});

test('presence and inline threads update while a field is being edited', async ({
  page,
  baseURL,
}) => {
  const id = 'presence-' + crypto.randomUUID();
  const headers = { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() };
  expect(
    (
      await page.request.post('/v1/entries', {
        headers,
        data: { id, model: 'authors', data: { name: 'First draft' } },
      })
    ).ok(),
  ).toBe(true);
  const path = '/v1/entries/' + id;
  const session = crypto.randomUUID();
  const pulse = async (body: object) =>
    (
      await page.request.put(path + '/presence', {
        headers: { Origin: baseURL! },
        data: { session, ...body },
      })
    ).json();
  await pulse({ field: 'name' });
  await page.goto('/#entry=' + id);
  await expect(page.locator('.entryPresence')).toContainText('Another tab on Name');
  const input = page.getByRole('textbox', { name: /^Name/ });
  await input.fill('Unsaved field');
  await expect
    .poll(async () => (await pulse({ field: 'name' })).viewers)
    .toContainEqual({ actor: 'demo-editor', field: 'name' });
  const comments = page.getByRole('button', { name: 'Comments on Name' });
  await comments.click();
  await page.getByLabel('New comment').fill('Suggest a shorter name');
  await page.getByText('Post comment').click();
  await expect(page.getByText('Suggest a shorter name')).toBeVisible();
  await expect(comments).toHaveText('1');
  const result = await (await page.request.get(path + '/discussions?field=name')).json();
  const thread = result.items[0];
  expect(thread.field).toBe('name');
  const reply = page.getByLabel('Reply', { exact: true });
  await reply.fill('My pending reply');
  const other = await page.request.patch(path + '/discussions/' + thread.id, {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: { expected_version: 1, message: 'Another opinion' },
  });
  expect(other.ok()).toBe(true);
  await pulse({ leave: true });
  await expect(page.getByText('Another opinion')).toBeVisible({ timeout: 7000 });
  await expect(reply).toHaveValue('My pending reply');
  await expect(input).toHaveValue('Unsaved field');
  await expect(page.locator('.entryPresence')).toHaveCount(0);
  expect((await (await page.request.get(path)).json()).revision).toBe(1);
});
