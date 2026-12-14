import { test, expect } from '@playwright/test';

test('structured blocks preserve field types and unique keys across duplicate, reorder and undo', async ({
  page,
  baseURL,
}) => {
  const model = 'z-layout-' + crypto.randomUUID();
  const id = 'z-pages-' + crypto.randomUUID();
  const headers = () => ({ Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() });
  const schema = {
    type: 'object',
    properties: {
      title: { type: 'string' },
      blocks: {
        type: 'array',
        'x-cms-keyed': true,
        maxItems: 2,
        items: {
          type: 'object',
          required: ['_key', 'text', 'scale'],
          properties: {
            _key: { type: 'string' },
            text: { type: 'string' },
            scale: { type: 'integer', minimum: 1, maximum: 5, default: 1 },
            visible: { type: 'boolean', default: true },
            tone: { type: 'string', enum: ['Quiet', 'Bold'] },
            detail: { type: 'object', properties: { caption: { type: 'string' } } },
          },
        },
      },
    },
  };
  const created = await page.request.post('/v1/models', {
    headers: headers(),
    data: { id: model, title: 'Layout fixtures', schema },
  });
  expect(created.ok()).toBeTruthy();
  const draft = await page.request.post('/v1/entries', {
    headers: headers(),
    data: { id, model, data: { title: 'A draft with structured blocks' } },
  });
  expect(draft.ok()).toBeTruthy();
  await page.goto('/#entry=' + id);
  await page.getByRole('button', { name: 'Add block', exact: true }).click();
  await page.getByLabel('Text', { exact: true }).fill('First block');
  await expect(page.getByLabel('Scale', { exact: true })).toHaveValue('1');
  await page.getByLabel('Scale', { exact: true }).fill('3');
  await page.getByLabel('Visible', { exact: true }).selectOption({ label: 'No' });
  await page.getByLabel('Tone', { exact: true }).selectOption({ label: 'Bold' });
  await page.getByRole('button', { name: 'Add Detail' }).click();
  await page.getByLabel('Caption', { exact: true }).fill('A nested caption');
  await page.getByRole('button', { name: 'Duplicate block' }).click();
  await expect(page.getByRole('button', { name: 'Add block', exact: true })).toBeDisabled();
  await page.getByLabel('Text', { exact: true }).nth(1).fill('Second block');
  await page.getByRole('button', { name: 'Move block up' }).nth(1).click();
  await page.getByRole('button', { name: 'Collapse block 1' }).click();
  await expect(page.getByRole('button', { name: 'Expand block 1' })).toHaveText('Second block');
  await page.getByRole('button', { name: 'Remove block' }).first().click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByLabel('Text', { exact: true }).first()).toHaveValue('Second block');
  await page.getByText('Save draft', { exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const entry = await (await page.request.get('/v1/entries/' + id)).json();
  expect(entry.data.blocks.map((b: { text: string }) => b.text)).toEqual([
    'Second block',
    'First block',
  ]);
  expect(entry.data.blocks[0]._key).not.toEqual(entry.data.blocks[1]._key);
  for (const block of entry.data.blocks)
    expect(block).toMatchObject({
      scale: 3,
      visible: false,
      tone: 'Bold',
      detail: { caption: 'A nested caption' },
    });
});

test('choose block types before insertion and keep legacy text intact', async ({
  page,
  baseURL,
}) => {
  const id = 'block-picker-' + crypto.randomUUID();
  const old = { _key: 'old', text: 'Existing paragraph' };
  const result = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      id,
      model: 'articles',
      data: {
        title: 'Block selection',
        category: 'Essay',
        cover: 'Blue hour',
        summary: 'Walking up the mountain',
        body: 'The day began in the valley.',
        blocks: [old],
      },
    },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto('/#entry=' + id + '&field=%2Fblocks');
  const add = page.getByRole('button', { name: 'Add block', exact: true });
  const picker = page.getByRole('group', { name: 'Choose block type' });
  await add.click();
  await expect(picker.getByRole('button', { name: 'Text', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  await expect(page.locator('.structuredRow')).toHaveCount(1);
  await add.click();
  await picker.getByRole('button', { name: 'Heading' }).click();
  const heading = page.locator('.structured').getByLabel('Heading', { exact: true });
  await expect(heading).toBeFocused();
  await heading.fill('Trail conditions');
  await add.click();
  await picker.getByRole('button', { name: 'Quote' }).click();
  await page.getByLabel('Quotation', { exact: true }).fill('Clear to the summit');
  await page.getByLabel('Attribution', { exact: true }).fill('Pat');
  await page.getByText('Save draft', { exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(heading).toHaveValue('Trail conditions');
  await expect(page.locator('article .contentBlock.quote')).toContainText('Pat');
  const entry = await (await page.request.get('/v1/entries/' + id)).json();
  expect(entry.data.blocks).toEqual([
    old,
    { _key: expect.any(String), kind: 'heading', text: 'Trail conditions' },
    { _key: expect.any(String), kind: 'quote', text: 'Clear to the summit', attribution: 'Pat' },
  ]);
});

test('add, reorder and edit blocks on site without opening Studio', async ({
  page,
  baseURL,
  context,
}) => {
  const id = 'inline-' + crypto.randomUUID();
  const sample = await (await page.request.get('/v1/entries/story-0')).json();
  delete sample.data.blocks;
  const result = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: { id, model: 'articles', data: sample.data },
  });
  expect(result.ok()).toBeTruthy();
  const agent = await (await page.request.get('/v1/agent/context')).json();
  const field = agent.models
    .find((m: { id: string }) => m.id === 'articles')
    .fields.find((f: { name: string }) => f.name === 'blocks');
  expect(field).toMatchObject({
    keyed: true,
    discriminator: 'kind',
    block_types: ['text', 'heading', 'quote', 'callout', 'image'],
  });
  await page.goto('/?demo-site=' + id);
  const blocks = page.locator('.siteBlocks[data-cms-field="/blocks"]');
  const b = (name: string) => blocks.getByRole('button', { name, exact: true });
  await b('Add block').click();
  await expect(b('Quote')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(blocks.locator('form')).toHaveCount(0);
  await b('Add block').click();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await b('Copy context').click();
  const brief = await page.evaluate(() => navigator.clipboard.readText());
  expect(brief).toContain(id);
  expect(JSON.parse(brief)).toMatchObject({
    entry: id,
    path: '/blocks',
    expected_revision: 1,
    keys: [],
  });
  await b('Quote').click();
  await blocks.getByLabel('Quotation', { exact: true }).fill('Into the hills');
  await b('Add block').click();
  await b('Heading').click();
  await blocks.getByLabel('Heading', { exact: true }).fill('A new day');
  await b('Collapse all').click();
  await b('Drag block').last().dragTo(blocks.locator('.structuredRow').first());
  await expect(blocks.locator('.blockFold[aria-expanded=true]')).toHaveCount(0);
  await b('Save draft').click();
  await expect(blocks.locator('.contentBlock').first()).toHaveText('A new day');
  await expect(page).toHaveURL(/_preview=1/);
  await blocks.getByText('Into the hills', { exact: true }).click();
  await expect(blocks.getByLabel('Quotation', { exact: true })).toBeFocused();
  await blocks.getByLabel('Quotation', { exact: true }).fill('Discard this');
  await b('Cancel').click();
  await expect(blocks.locator('.contentBlock.quote')).toHaveText('Into the hills');
  expect(context.pages()).toHaveLength(1);
  const saved = await (await page.request.get('/v1/entries/' + id)).json();
  expect(saved.data.blocks.map((r: { kind: string }) => r.kind)).toEqual(['heading', 'quote']);
  expect(saved.revision).toBe(2);
});
