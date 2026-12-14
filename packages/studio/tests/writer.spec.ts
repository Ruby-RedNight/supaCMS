import { expect, test } from '@playwright/test';
test('format a selection, link, use slash commands and keep block keys across saves', async ({
  page,
  baseURL,
}) => {
  const id = 'write-' + crypto.randomUUID();
  const result = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      model: 'articles',
      id,
      data: {
        title: 'Writing test',
        body: 'Notes',
        category: 'Essay',
        cover: 'Blue hour',
        summary: 'Summary',
      },
    },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto('/#entry=' + id + '&field=%2Fsections');
  const editor = page.getByLabel('Formatted text');
  await expect(editor).toBeFocused();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Focus mode').click();
  await page.keyboard.type('High road');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  await button('Bold').click();
  await expect(editor.locator('strong')).toHaveText('road');
  await button('Undo typing').click();
  await expect(editor.locator('strong')).toHaveCount(0);
  await button('Redo typing').click();
  await expect(editor.locator('strong')).toHaveText('road');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByLabel('Link address').fill('https://example.org/walk');
  await button('Apply link').click();
  await expect(editor.locator('.richLink')).toHaveText('road');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/quo');
  await expect(button('Quote')).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Keep walking');
  await expect(editor.locator('[data-style=blockquote]')).toHaveText('Keep walking');
  await page.keyboard.press('Escape');
  await expect(button('Focus mode')).toBeVisible();
  await button('Save draft').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const read = async () =>
    (await (await page.request.get('/v1/entries/' + id)).json()).data.sections;
  const saved = await read();
  expect(saved).toHaveLength(2);
  expect(saved[0].markDefs[0].href).toBe('https://example.org/walk');
  expect(saved[0]._key).not.toBe(saved[1]._key);
  await page.reload();
  await expect(editor.locator('.richLink')).toHaveText('road');
  await editor.locator('p').last().click();
  await page.keyboard.type('!');
  await button('Save draft').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const edited = await read();
  expect(edited[0]).toEqual(saved[0]);
  expect(edited[1]._key).toBe(saved[1]._key);
});

test('mobile writing supports Markdown lists and entry links', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/#entry=story-0&field=%2Fsections');
  const editor = page.getByLabel('Formatted text');
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('- Trail');
  await expect(editor.locator('[data-list=bullet]')).toHaveText('Trail');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Lake');
  await expect(editor.locator('[data-list=bullet]')).toHaveCount(2);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(editor.locator('p').last()).not.toHaveAttribute('data-list', 'bullet');
  await page.keyboard.type('More');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.getByRole('button', { name: 'Edit link' }).click();
  await page.getByLabel('Link type').selectOption('entry');
  await page.getByLabel('Link destination').selectOption('story-1');
  await page.getByRole('button', { name: 'Apply link' }).click();
  await expect(editor.locator('.richLink')).toHaveAttribute('title', 'story-1');
  await expect(editor.locator('.richLink')).toHaveText('More');
  expect(await page.locator('.writer').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await editor.locator('.richLink').click();
  await page.getByRole('button', { name: 'Edit link' }).click();
  await page.getByRole('button', { name: 'Remove link' }).click();
  await expect(editor.locator('.richLink')).toHaveCount(0);
  await expect(editor.locator('p').last()).toHaveText('More');
});
