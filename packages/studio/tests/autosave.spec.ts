import { test, expect } from '@playwright/test';

test('optional autosave retains focus and later keystrokes across an in-flight patch', async ({
  page,
}) => {
  await page.goto('/#entry=story-1');
  const toggle = page.getByRole('checkbox', { name: 'Autosave' });
  await expect(toggle).not.toBeChecked();
  const title = page.getByLabel(/^Title/);
  const initial = await title.inputValue();
  const original = await (await page.request.get('/v1/entries/story-1')).json();
  let release!: () => void;
  const gate = new Promise<void>(r => {
    release = r;
  });
  await page.route('**/v1/entries/story-1', async route => {
    if (route.request().method() === 'PATCH') await gate;
    await route.continue();
  });
  await toggle.check();
  await title.fill('First draft title');
  try {
    await expect(page.locator('.saved')).toHaveText('Saving…');
    await expect(title).toBeFocused();
    await title.fill(initial);
  } finally {
    release();
  }
  await expect(page.locator('.saved')).toHaveText('Saved', { timeout: 7000 });
  await expect(title).toBeFocused();
  const saved = await (await page.request.get('/v1/entries/story-1')).json();
  expect(saved.data.title).toBe(initial);
  expect(saved.revision).toBe(original.revision + 2);
  expect(saved.published_revision).toBe(original.published_revision);
});

test('revision conflict requires explicit field choices and combines independent edits', async ({
  page,
  baseURL,
}) => {
  await page.goto('/#entry=story-1');
  const title = page.getByLabel(/^Title/);
  await title.fill('Local story');
  await page.getByLabel(/^Category/).selectOption('Interview');
  await page.getByLabel(/^Summary/).fill('Local summary');
  // Simulate an external integration updating the entry outside the live room.
  const entry = await (await page.request.get('/v1/entries/story-1')).json();
  const other = await page.request.patch('/v1/entries/story-1', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      expected_revision: entry.revision,
      operations: [
        { op: 'set', path: '/title', value: 'Remote story' },
        { op: 'set', path: '/category', value: 'Field guide' },
        { op: 'set', path: '/body', value: 'Remote body' },
      ],
    },
  });
  expect(other.ok()).toBe(true);
  await page.getByText('Save draft', { exact: true }).click();
  await page.getByRole('button', { name: 'Review changes' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Remote story')).toBeVisible();
  const apply = dialog.getByText('Apply changes');
  await expect(apply).toBeDisabled();
  await dialog
    .locator('section')
    .filter({ hasText: 'Remote story' })
    .getByText('Keep mine')
    .click();
  await expect(apply).toBeDisabled();
  await dialog
    .locator('section')
    .filter({ hasText: 'Field guide' })
    .getByText('Use latest')
    .click();
  await apply.click();
  await expect(title).toHaveValue('Local story');
  await expect(page.getByLabel(/^Body/)).toHaveValue('Remote body');
  await expect(page.getByLabel(/^Summary/)).toHaveValue('Local summary');
  await expect(page.locator('.saved')).toHaveText('Unsaved changes');
  await page.getByText('Save draft', { exact: true }).click();
  await expect(page.locator('h1')).toHaveText('Local story');
  await page.reload();
  await expect(page.getByLabel(/^Category/)).toHaveValue('Field guide');
  await expect(page.getByLabel(/^Body/)).toHaveValue('Remote body');
  await expect(page.getByLabel(/^Summary/)).toHaveValue('Local summary');
});
