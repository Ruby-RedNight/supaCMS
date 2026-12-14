import { expect, test, type Page } from '@playwright/test';

async function setup(page: Page, baseURL: string, empty = false) {
  const id = 'compose-' + crypto.randomUUID();
  const sample = await (await page.request.get('/v1/entries/story-0')).json();
  if (empty) delete sample.data.composition;
  const headers = () => ({ Origin: baseURL, 'Idempotency-Key': crypto.randomUUID() });
  const res = await page.request.post('/v1/entries', {
    headers: headers(),
    data: { id, model: 'articles', data: sample.data },
  });
  expect(res.ok()).toBeTruthy();
  const read = async () => (await page.request.get('/v1/entries/' + id)).json();
  return { id, headers, read };
}

test('render registered blocks, transfer cards on the canvas and save stable keys', async ({
  page,
  baseURL,
}) => {
  const { id, read } = await setup(page, baseURL!);
  await page.goto('/#entry=' + id + '&field=%2Fcomposition');
  const canvas = page.locator('article .compositionView');
  const left = canvas.locator('[data-slot=left]');
  const right = canvas.locator('[data-slot=right]');
  await expect(canvas.locator('.gearCard strong')).toHaveText([
    'Summit pack',
    'Ridge flask',
    'Coast shell',
  ]);
  await left.locator('[data-child=packing]').dragTo(right.locator('[data-child=guide]'));
  await expect(left.locator('[data-child]')).toHaveCount(0);
  await expect(right.locator('[data-child]')).toHaveCount(2);
  await right.getByText('Pack for the ridge').click();
  const controls = page.locator('[data-container=right]');
  await expect(controls.getByLabel('Eyebrow', { exact: true })).toBeFocused();
  await controls.getByLabel('Heading', { exact: true }).fill('Ready for the ridge');
  await expect(right.getByText('Ready for the ridge')).toBeVisible();
  await controls.getByRole('button', { name: 'Move to Left' }).first().click();
  await expect(left.getByText('Ready for the ridge')).toBeVisible();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const row = (await read()).data.composition[0];
  expect(row.left).toMatchObject([{ _key: 'packing', heading: 'Ready for the ridge' }]);
  expect(row.right).toMatchObject([{ _key: 'guide' }]);
});

test('start a responsive layout on site with two columns and linked products', async ({
  page,
  baseURL,
}) => {
  const { id, read } = await setup(page, baseURL!, true);
  await page.goto('/?demo-site=' + id);
  const root = page.locator('[data-cms-field="/composition"]');
  const button = (name: string) => root.getByRole('button', { name, exact: true });
  await button('Add to Composition').click();
  await button('Two columns').click();
  await root.getByLabel('Column widths', { exact: true }).selectOption({ label: 'Wider left' });
  await root.getByLabel('On small screens', { exact: true }).selectOption({ label: 'Right first' });
  await button('Add Left').click();
  await button('Product grid').click();
  await button('Add Products').click();
  for (const title of ['Summit pack', 'Coast shell', 'Ridge flask']) await button(title).click();
  await button('Done').click();
  await button('Add Right').click();
  await button('Testimonial').click();
  await root.getByLabel('Quote', { exact: true }).fill('I would go again.');
  await button('Save draft').click();
  await expect(page).toHaveURL(/_preview=1/);
  await expect(root.locator('.gearCard strong')).toHaveText([
    'Summit pack',
    'Coast shell',
    'Ridge flask',
  ]);
  const row = (await read()).data.composition[0];
  expect(row).toMatchObject({
    kind: 'columns',
    split: 'Wider left',
    mobile: 'Right first',
    left: [{ kind: 'product-grid', products: ['summit-pack', 'coast-shell', 'ridge-flask'] }],
    right: [{ kind: 'testimonial', quote: 'I would go again.' }],
  });
  await page.setViewportSize({ width: 375, height: 820 });
  await expect.poll(async () => root.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const left = await root.locator('[data-slot=left]').boundingBox();
  const right = await root.locator('[data-slot=right]').boundingBox();
  expect(right!.y).toBeLessThan(left!.y);
  await root.locator('.testimonialCard').click();
  await expect(root.getByLabel('Quote', { exact: true })).toBeFocused();
  await button('Cancel').click();
});
test('a harness can discover an insertion point and preview a proposed composition before acceptance', async ({
  page,
  baseURL,
}) => {
  const { id, headers, read } = await setup(page, baseURL!);
  const structure = await (await page.request.get('/v1/entries/' + id + '/structure')).json();
  const list = structure.containers.find(
    (c: { path: string }) => c.path === '/composition/@trail-pair/left',
  );
  expect(list.add_op).toBe('insert');
  expect(structure.templates[list.template].definitions.map((d: { id: string }) => d.id)).toContain(
    'testimonial',
  );
  const title = 'Proposed field note ' + id;
  const res = await page.request.post('/v1/changesets', {
    headers: headers(),
    data: {
      title,
      operations: [
        {
          ...structure.proposal,
          operations: [
            {
              op: list.add_op,
              path: list.path,
              value: { kind: 'testimonial', _key: 'new-quote', quote: 'Only in the proposal' },
            },
          ],
        },
      ],
    },
  });
  expect(res.ok()).toBeTruthy();
  const proposal = await res.json();
  await page.goto('/');
  await page.getByRole('navigation').getByText('Reviews').click();
  await page.getByText(title, { exact: true }).click();
  const link = page.getByRole('link', { name: /Preview proposed page/ });
  await expect(link).toHaveAttribute('href', '/_review/' + proposal.id + '/' + id);
  const preview = await page.context().newPage();
  await preview.goto((await link.getAttribute('href'))!);
  const quote = preview.getByText(/Only in the proposal/);
  await expect(quote).toBeVisible();
  await expect(preview.locator('[data-supacms-edit]')).toHaveCount(0);
  await preview.getByRole('button', { name: 'Original' }).click();
  await expect(quote).toHaveCount(0);
  await preview.getByRole('button', { name: 'Proposed' }).click();
  await expect(quote).toBeVisible();
  expect((await read()).revision).toBe(1);
  await page.getByRole('button', { name: 'Accept draft changes' }).click();
  await expect(page.getByText(/Draft changes accepted/)).toBeVisible();
  const result = await read();
  expect(result.revision).toBe(2);
  expect(result.published_revision).toBeNull();
  expect(result.data.composition[0].left[1].quote).toBe('Only in the proposal');
});

test('reuse a restricted registry in another model and compose a card grid', async ({
  page,
  baseURL,
}) => {
  const model = 'registry-' + crypto.randomUUID();
  const id = 'card-' + crypto.randomUUID();
  await page.goto('/');
  await page.getByRole('navigation').getByText('Content models').click();
  await page.getByText('New model').click();
  await page.getByLabel('Model name').fill(model);
  await page.getByLabel('Model ID').fill(model);
  await page.getByLabel('Field ID').fill('showcase');
  await page.getByLabel('Field type').selectOption('registered blocks');
  for (const name of ['Feature', 'Two columns', 'Product grid', 'Testimonial'])
    await page.getByRole('checkbox', { name, exact: true }).uncheck();
  await page.getByText('Add field').click();
  await page.getByText('Create model').click();
  await expect(page.getByRole('status')).toHaveText('Model saved.');
  const res = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: { id, model, data: {} },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto('/#entry=' + id);
  await page.getByRole('button', { name: 'Add to Showcase', exact: true }).click();
  const picker = page.getByRole('group', { name: 'Choose block type' });
  await expect(picker.getByRole('button', { name: 'Product grid' })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Card grid' }).click();
  await page.getByLabel('Cards per row', { exact: true }).selectOption({ label: '2' });
  await page.getByRole('button', { name: 'Add to Cards', exact: true }).click();
  await expect(picker.getByRole('button', { name: 'Product grid' })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Feature', exact: true }).click();
  await page
    .locator('[data-container=cards]')
    .getByLabel('Heading', { exact: true })
    .fill('Going further');
  await expect(page.locator('article .featureCard')).toContainText('Going further');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const entry = await (await page.request.get('/v1/entries/' + id)).json();
  expect(entry.data.showcase[0]).toMatchObject({
    kind: 'grid',
    count: 2,
    cards: [{ kind: 'feature', heading: 'Going further' }],
  });
});

test('review nested harness edits in place, undo and save only the accepted draft changes', async ({
  page,
  baseURL,
}) => {
  const { id, headers, read } = await setup(page, baseURL!);
  const original = (await read()).data;
  const data = structuredClone(original);
  data.summary = 'A new approach to the ridge';
  data.composition[0].left[0].heading = 'Gear for the climb';
  data.composition.unshift({ _key: 'extra', kind: 'testimonial', quote: 'New trail quote' });
  const res = await page.request.post('/v1/changesets', {
    headers: headers(),
    data: {
      title: 'Gear proposal',
      operations: [{ action: 'entry.replace', entry: id, expected_revision: 1, data }],
    },
  });
  expect(res.ok()).toBeTruthy();
  const proposal = await res.json();
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto('/_review/' + proposal.id + '/' + id);
  const save = page.getByRole('button', { name: 'Save review' });
  await expect(save).toBeDisabled();
  const summary = page.getByRole('group', { name: 'Summary change' });
  await expect(summary).toContainText(original.summary);
  await expect(summary).toContainText(data.summary);
  await summary.getByText('Reject', { exact: true }).click();
  await expect(page.locator('[data-cms-field="/summary"]')).toHaveText(original.summary);
  await summary.getByText('Undo').click();
  await expect(page.locator('[data-cms-field="/summary"]')).toHaveText(data.summary);
  await summary.getByText('Reject', { exact: true }).click();
  const heading = page.getByRole('group', { name: /Left › Heading change/ });
  await expect(page.locator('[data-child=packing]')).toHaveAttribute(
    'data-review-state',
    'pending',
  );
  await page.getByLabel('Jump to change').selectOption({ value: '0' });
  await expect(heading).toBeFocused();
  const top = await page.locator('.proposalBar').evaluate(el => el.getBoundingClientRect().bottom);
  expect(
    await page.locator('[data-child=packing]').evaluate(el => el.getBoundingClientRect().top),
  ).toBeGreaterThan(top);
  await heading.getByText('Accept', { exact: true }).click();
  const added = page.getByRole('group', { name: /Testimonial change/ });
  await added.getByText('See exact values').click();
  await expect(added).toContainText('/composition/@extra');
  await added.getByText('Reject', { exact: true }).click();
  await expect(page.locator('[data-composition-key=extra]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Proposed', exact: true }).click();
  await expect(page.locator('[data-composition-key=extra]')).toBeVisible();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.locator('[data-composition-key=extra]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  expect((await read()).revision).toBe(1);
  await save.click();
  await expect(page.getByRole('status')).toContainText('1 accepted · 2 rejected');
  const result = await read();
  expect(result.revision).toBe(2);
  expect(result.published_revision).toBeNull();
  original.composition[0].left[0].heading = 'Gear for the climb';
  expect(result.data).toEqual(original);
  const review = await (await page.request.get('/v1/changesets/' + proposal.id + '/review')).json();
  expect(review.receipt.accepted_edits).toEqual([true, false, false]);
});

test('decline every change on page without saving a revision', async ({ page, baseURL }) => {
  const { id, headers, read } = await setup(page, baseURL!);
  const data = { ...(await read()).data, title: 'Decline this title' };
  const res = await page.request.post('/v1/changesets', {
    headers: headers(),
    data: { operations: [{ action: 'entry.replace', entry: id, expected_revision: 1, data }] },
  });
  const proposal = await res.json();
  await page.goto('/_review/' + proposal.id + '/' + id);
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await page.getByRole('button', { name: 'Reject proposal' }).click();
  await expect(page.getByRole('status')).toContainText('No drafts changed');
  expect((await read()).revision).toBe(1);
  expect((await (await page.request.get('/v1/changesets/' + proposal.id)).json()).state).toBe(
    'rejected',
  );
});

test('linked sections and products preview their own proposal snapshots and decisions', async ({
  page,
  baseURL,
}) => {
  const { id, headers, read } = await setup(page, baseURL!);
  const get = async (key: string) => (await page.request.get('/v1/entries/' + key)).json();
  const shared = await get('shared-trail'),
    product = await get('summit-pack');
  const article = await read();
  article.data.summary = 'A linked review';
  shared.data.section.heading = 'Proposed linked note';
  product.data.title = 'Proposed summit bag';
  const res = await page.request.post('/v1/changesets', {
    headers: headers(),
    data: {
      operations: [article, shared, product].map(item => ({
        action: 'entry.replace',
        entry: item.id,
        expected_revision: item.revision,
        data: item.data,
      })),
    },
  });
  expect(res.ok()).toBeTruthy();
  const proposal = await res.json();
  await page.goto('/_review/' + proposal.id + '/' + id);
  const card = page.locator('.gearCard[data-review-entry="summit-pack"]');
  const note = page.locator('.siteSection[data-review-entry="shared-trail"]');
  await expect(card).toContainText('Proposed summit bag');
  await expect(note).toContainText('Proposed linked note');
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  await expect(card).not.toContainText('Proposed summit bag');
  await expect(note).not.toContainText('Proposed linked note');
  await page
    .getByRole('group', { name: 'Section › Heading change' })
    .getByText('Reject', { exact: true })
    .click();
  await expect(card).toContainText('Proposed summit bag');
  await expect(note).not.toContainText('Proposed linked note');
  await page
    .getByRole('group', { name: 'Title change' })
    .getByText('Reject', { exact: true })
    .click();
  await page
    .getByRole('group', { name: 'Summary change' })
    .getByText('Accept', { exact: true })
    .click();
  await page.getByRole('button', { name: 'Save review' }).click();
  await expect(page.getByRole('status')).toContainText('1 accepted · 2 rejected');
  expect((await get(shared.id)).revision).toBe(shared.revision);
  expect((await get(product.id)).revision).toBe(product.revision);
  expect((await read()).data.summary).toBe('A linked review');
});
