import { test, expect } from '@playwright/test';

test('edit Portable Text on the site, switch fields, cancel, and save a mixed draft', async ({
  page,
  baseURL,
}) => {
  const id = 'site-' + crypto.randomUUID();
  const sections = [
    {
      _type: 'block',
      _key: 'paragraph',
      style: 'normal',
      markDefs: [],
      children: [{ _key: 'words', _type: 'span', marks: [], text: 'A long walk' }],
    },
  ];
  const res = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      model: 'articles',
      id,
      data: {
        title: 'Hiking',
        body: 'Notes',
        category: 'Essay',
        cover: 'Blue hour',
        summary: 'Summary',
        sections,
      },
    },
  });
  expect(res.ok()).toBe(true);
  await page.goto('/?demo-site=' + id);
  const field = page.locator('[data-supacms-edit=rich]');
  const editor = field.getByLabel('Formatted text');
  await field.click();
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Temp');
  await page.locator('h1').click();
  await page.locator('h1').fill('Temp heading');
  await field.click();
  await expect(editor).toHaveText('Temp');
  await page.keyboard.press('Escape');
  await expect(field).toHaveText('A long walk');
  await expect(page.locator('h1')).toHaveText('Hiking');
  await page.setViewportSize({ width: 390, height: 820 });
  await field.click();
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('A forest path');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  await field.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(editor.locator('strong')).toHaveText('path');
  await page.keyboard.press('ControlOrMeta+k');
  await field.getByLabel('Link address').fill('https://example.org/path');
  await field.getByRole('button', { name: 'Apply link' }).click();
  await expect(editor.locator('.richLink')).toHaveText('path');
  await page.locator('h1').click();
  await page.locator('h1').fill('Into the woods');
  await expect(page.getByText('2 changes')).toBeVisible();
  await field.click();
  await expect(editor.locator('strong')).toHaveText('path');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.waitForURL(/_preview=1/);
  await expect(field.locator('.strong')).toHaveText('path');
  const entry = await (await page.request.get('/v1/entries/' + id)).json();
  expect(entry.revision).toBe(2);
  expect(entry.data.title).toBe('Into the woods');
  const block = entry.data.sections[0];
  expect(block._key).toBe('paragraph');
  expect(block.markDefs[0].href).toBe('https://example.org/path');
  expect(block.children[1].marks).toEqual(['strong', block.markDefs[0]._key]);
});
