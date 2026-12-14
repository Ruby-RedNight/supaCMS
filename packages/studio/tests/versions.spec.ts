import { test, expect } from '@playwright/test';

test('compare saved revisions with formatted blocks and restore without changing publication', async ({
  page,
  baseURL,
}) => {
  const id = 'history-' + crypto.randomUUID();
  const headers = () => ({ Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() });
  const data = (n: number) => ({
    title: 'Dispatch ' + n,
    category: 'Essay',
    cover: 'Blue hour',
    summary: 'Synopsis',
    body: 'Unchanged copy',
    sections: [
      {
        _type: 'block',
        _key: 'paragraph',
        style: 'normal',
        markDefs: [],
        children: [{ _type: 'span', _key: 'phrase', text: 'Chapter ' + n, marks: ['strong'] }],
      },
    ],
    blocks: [{ _key: 'caption', text: 'Illustration ' + n }],
  });
  const path = '/v1/entries/' + id;
  expect(
    (
      await page.request.post('/v1/entries', {
        headers: headers(),
        data: { id, model: 'articles', data: data(1) },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await page.request.post(path + '/publish', {
        headers: headers(),
        data: { revision: 1, expected_published_revision: null },
      })
    ).ok(),
  ).toBe(true);
  for (let n = 2; n <= 12; n++) {
    expect(
      (
        await page.request.put(path, {
          headers: headers(),
          data: { expected_revision: n - 1, data: data(n) },
        })
      ).ok(),
    ).toBe(true);
  }
  await page.goto('/#entry=' + id);
  await page.getByRole('button', { name: 'Changes', exact: true }).click();
  const comparison = page.getByRole('region', { name: 'Revision comparison' });
  const left = comparison.getByRole('combobox', { name: 'From revision' });
  const right = comparison.getByRole('combobox', { name: 'To revision' });
  await expect(left).toHaveValue('1');
  await expect(right).toHaveValue('12');
  await expect(comparison.locator('del .strong')).toHaveText('Chapter 1');
  await expect(comparison.locator('ins .strong')).toHaveText('Chapter 12');
  await expect(comparison.locator('ins dd')).toHaveText('Illustration 12');
  await expect(comparison.getByText('Unchanged copy')).toHaveCount(0);
  await comparison.getByLabel('Show unchanged').check();
  await expect(comparison.getByText('Unchanged copy')).toHaveCount(2);
  await page.getByRole('button', { name: 'Older revisions' }).click();
  await left.selectOption('2');
  await right.selectOption('3');
  await comparison.getByRole('button', { name: 'Swap revisions' }).click();
  await expect(comparison.locator('del .strong')).toHaveText('Chapter 3');
  await expect(comparison.locator('ins .strong')).toHaveText('Chapter 2');
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: 'Compare revisions' }).click();
  await expect(left).toHaveValue('11');
  await expect(right).toHaveValue('12');
  const published = page
    .locator('details')
    .filter({ has: page.locator('summary').filter({ hasText: 'Published' }) });
  await expect(published.locator('summary')).toContainText('demo-editor');
  await expect(published.locator('summary time')).toHaveCount(1);
  await published.locator('summary').click();
  page.once('dialog', d => d.accept());
  await published.getByRole('button', { name: 'Restore as draft' }).click();
  await expect(page.getByLabel(/^Title/)).toHaveValue('Dispatch 1');
  const restored = await (await page.request.get(path)).json();
  expect(restored.revision).toBe(13);
  expect(restored.published_revision).toBe(1);
});
