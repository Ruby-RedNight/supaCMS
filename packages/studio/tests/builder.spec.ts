import { test, expect } from '@playwright/test';
import { layoutSchema, type Section } from '../src/layout';

test('compose a page, reuse a section, rearrange and save through the visual canvas', async ({
  page,
  baseURL,
}) => {
  const model = 'z-builder-' + crypto.randomUUID();
  const id = 'page-' + crypto.randomUUID();
  const headers = () => ({ Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() });
  const result = await page.request.post('/v1/models', {
    headers: headers(),
    data: {
      id: model,
      title: 'Page fixtures',
      schema: { type: 'object', properties: { title: { type: 'string' }, design: layoutSchema } },
    },
  });
  expect(result.ok()).toBe(true);
  for (const [entry, data] of [
    [id, { title: 'Landing page' }],
    [
      id + '-source',
      {
        title: 'About us',
        design: [
          {
            _key: 'source',
            kind: 'quote',
            body: 'See the world',
            heading: 'A. Writer',
            tone: 'sand',
          },
        ],
      },
    ],
  ]) {
    const res = await page.request.post('/v1/entries', {
      headers: headers(),
      data: { id: entry, model, data },
    });
    expect(res.ok()).toBe(true);
  }
  await page.goto('/#entry=' + id + '&field=%2Fdesign');
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  const canvas = page.locator('.sectionCanvas');
  await b('Build page layout').click();
  await b('Hero').click();
  await page.getByLabel('Heading', { exact: true }).fill('Discover the valley');
  await expect(canvas.locator('h3')).toHaveText('Discover the valley');
  await page.getByLabel('Button label').fill('Read more');
  await expect(b('Save draft')).toBeDisabled();
  await expect(page.locator('.quality summary')).toContainText('1 issue');
  await page.getByLabel('Button URL').fill('https://example.com/valley');
  await b('Add section').click();
  await b('Reuse').click();
  await page.getByRole('button', { name: /A\. Writer.*About us.*Copy/ }).click();
  await expect(canvas.locator('blockquote')).toHaveText('See the world');
  await b('Duplicate section').click();
  await page.getByLabel('Quotation').fill('Travel far');
  await b('Move section up').click();
  await expect(canvas.locator('blockquote')).toHaveText(['Travel far', 'See the world']);
  await b('Remove section').click();
  await expect(canvas.locator('blockquote')).toHaveCount(1);
  await b('Undo').click();
  await expect(canvas.locator('blockquote')).toHaveCount(2);
  await b('Edit section 3 · Quote').click();
  await expect(page.getByLabel('Quotation')).toHaveValue('See the world');
  await b('Paper').click();
  await expect(canvas.locator('.pageSlice').last()).toHaveAttribute('data-tone', 'paper');
  await b('Insert after section 1').click();
  await canvas.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(canvas.locator('.pageSlice').nth(1)).toHaveAttribute('data-kind', 'text');
  await b('Remove section').click();
  // Moving a closed section must never select it in either editor.
  const cards = page.locator('.sectionCard');
  const collapsed = page.locator('.sectionHeading button[aria-expanded=true]');
  if (await collapsed.count()) await collapsed.click();
  await cards.first().locator('[draggable=true]').dragTo(cards.last());
  await expect(collapsed).toHaveCount(0);
  await expect(canvas.locator('.pageSlice').last()).toHaveAttribute('data-kind', 'hero');
  await canvas.locator('.pickSlice').last().dragTo(canvas.locator('.pickSlice').first());
  await expect(collapsed).toHaveCount(0);
  await expect(canvas.locator('.pageSlice').first()).toHaveAttribute('data-kind', 'hero');
  await b('Save draft').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const entry = await (await page.request.get('/v1/entries/' + id)).json();
  const sections: Section[] = entry.data.design;
  expect(sections.map(s => s.kind)).toEqual(['hero', 'quote', 'quote']);
  expect(new Set(sections.map(s => s._key)).size).toBe(3);
  expect(sections[2]._key).not.toBe('source');
  const source = await (await page.request.get('/v1/entries/' + id + '-source')).json();
  expect(source.data.design[0].tone).toBe('sand');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await expect(page.locator('.sectionCard')).toHaveCount(3);
  await b('Preview').click();
  await b('Edit section 2 · Quote').click();
  await expect(page.getByLabel('Quotation')).toHaveValue('Travel far');
  expect(await page.locator('.pageBuilder').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
});
