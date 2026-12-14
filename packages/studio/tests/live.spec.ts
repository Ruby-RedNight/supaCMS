import { test, expect } from '@playwright/test';
test('two editors merge characters and formatted content, join late, save and keep typing', async ({
  page,
  browser,
  baseURL,
}) => {
  const id = 'live-' + crypto.randomUUID();
  const headers = { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() };
  const created = await page.request.post('/v1/entries', {
    headers,
    data: {
      id,
      model: 'articles',
      data: {
        title: 'River',
        category: 'Essay',
        cover: 'Blue hour',
        summary: 'A walk',
        body: 'Notes',
        sections: [
          {
            _type: 'block',
            _key: 'block1',
            style: 'normal',
            markDefs: [],
            children: [{ _key: 'span1', _type: 'span', marks: [], text: 'Tall trees' }],
          },
        ],
      },
    },
  });
  expect(created.ok()).toBe(true);
  const other = await browser.newPage();
  const path = baseURL + '/#entry=' + id;
  await Promise.all([page.goto(path), other.goto(path)]);
  for (const p of [page, other]) {
    await expect(p.locator('.liveIndicator')).toContainText('2 editors');
    await expect(p.locator('.saved')).toHaveText('Saved');
  }
  const a = page.getByLabel(/^Title/),
    b = other.getByLabel(/^Title/);
  await a.focus();
  await b.focus();
  await a.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));
  await b.evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 5));
  await Promise.all([page.keyboard.insertText('Cold '), other.keyboard.insertText(' trail')]);
  await expect(a).toHaveValue('Cold River trail');
  await expect(b).toHaveValue('Cold River trail');
  const left = page.getByLabel('Formatted text'),
    right = other.getByLabel('Formatted text');
  await left.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(right.locator('strong')).toHaveText('Tall trees');
  await right.click();
  await other.keyboard.press('ArrowLeft');
  await expect(left.locator('.richCaret')).toHaveCount(1);
  await other.keyboard.insertText(' fir');
  await expect(left).toContainText(' fir');
  const late = await browser.newPage();
  await late.goto(path);
  await expect(late.getByLabel(/^Title/)).toHaveValue('Cold River trail');
  await expect(late.getByLabel('Formatted text')).toContainText(' fir');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  for (const p of [page, other, late]) await expect(p.locator('.saved')).toHaveText('Saved');
  await b.fill('Another walk');
  await expect(a).toHaveValue('Another walk');
  await other.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.saved')).toHaveText('Saved');
  const saved = await (await page.request.get('/v1/entries/' + id)).json();
  expect(saved.revision).toBe(3);
  expect(saved.data.title).toBe('Another walk');
  expect(saved.data.sections[0]._key).toBe('block1');
  expect(saved.data.sections[0].children[0].marks).toContain('strong');
  await other.close();
  await late.close();
});

test('two autosaving writers create one revision and preserve concurrent section edits', async ({
  page,
  browser,
  baseURL,
}) => {
  const id = 'note-' + crypto.randomUUID();
  const created = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      model: 'shared_sections',
      id,
      data: {
        title: 'Writer test',
        section: { _key: 'note', kind: 'quote', heading: 'Author', body: 'Quote' },
      },
    },
  });
  expect(created.ok()).toBeTruthy();
  const other = await browser.newPage();
  const path = baseURL + '/#entry=' + id;
  await Promise.all([page.goto(path), other.goto(path)]);
  let writes = 0;
  for (const p of [page, other]) {
    p.on('request', req => {
      if (req.method() === 'PATCH' && req.url().endsWith('/' + id)) writes++;
    });
    await expect(p.locator('.liveIndicator')).toContainText('2 editors');
    await p.getByLabel('Autosave').check();
  }
  await Promise.all([
    page.getByLabel('Quotation').fill('All the way up'),
    other.getByLabel('Attribution').fill('Maya'),
  ]);
  await expect(page.getByLabel('Attribution')).toHaveValue('Maya');
  await expect(other.getByLabel('Quotation')).toHaveValue('All the way up');
  for (const p of [page, other])
    await expect(p.locator('.saved')).toHaveText('Saved', { timeout: 7500 });
  expect(writes).toBe(1);
  const saved = await (await page.request.get('/v1/entries/' + id)).json();
  expect(saved.revision).toBe(2);
  expect(saved.data.section).toMatchObject({ body: 'All the way up', heading: 'Maya' });
  await other.close();
});
