import { test, expect } from '@playwright/test';

test('published menu, slides, FAQ, CTA and private form responses', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto('/?demo-site=story-6&published=1');
  const menu = page.getByRole('navigation', { name: 'Explore Ridgeline' });
  await menu.getByText('Field guides').click();
  await expect(menu.getByText('Cedar forest')).toHaveAttribute(
    'href',
    '/articles/into-the-cedar-forest',
  );
  await page.keyboard.press('Escape');
  await expect(menu.getByText('Cedar forest')).toBeHidden();
  const gallery = page.getByRole('region', { name: 'A day on the water' });
  await expect(gallery.locator('img:visible')).toHaveJSProperty('complete', true);
  await expect
    .poll(() =>
      gallery.locator('img:visible').evaluate(el => (el as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await gallery.getByLabel('Previous slide').click();
  await expect(gallery.locator('img:visible')).toHaveAttribute('alt', /After dusk/);
  await gallery.getByLabel('Next slide').click();
  await expect(gallery.locator('figcaption:visible')).toHaveText('Morning pass');
  await page.getByText('How long is the walk?').click();
  await expect(page.getByText(/Allow three hours/)).toBeVisible();
  await expect(page.getByText('Read the story')).toHaveAttribute(
    'href',
    '/articles/a-slower-kind-of-travel',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  const send = page.getByRole('button', { name: 'Send question' });
  await send.click();
  await expect(page.getByLabel(/Email address/)).toBeFocused();
  await page.getByLabel(/Email address/).fill('trail@example.com');
  await page.getByLabel(/Your question/).fill('What should I pack?');
  await send.click();
  await expect(page.getByRole('status')).toContainText('trail guide inbox');
  const responses = async () =>
    (await (await page.request.get('/v1/entries?model=form-submissions')).json()).items;
  const [entry] = await responses();
  expect(entry.data).toMatchObject({
    page: 'story-6',
    block: 'contact',
    answers: [
      { _key: 'email', value: 'trail@example.com' },
      { _key: 'message', value: 'What should I pack?' },
    ],
  });
  expect((await page.request.get('/v1/content/' + entry.id)).status()).toBe(404);
  const payload = {
    key: crypto.randomUUID(),
    block: 'contact',
    revision: 1,
    answers: { email: 'trail@example.com', message: 'Test' },
  };
  const submit = ({ answers, ...data }: typeof payload) =>
    page.request.post('/supacms/forms', {
      headers: { Origin: baseURL! },
      form: {
        page: 'story-6',
        field: 'composition',
        ...data,
        ...Object.fromEntries(Object.entries(answers).map(([k, v]) => ['answer.' + k, v])),
      },
    });
  for (const invalid of [
    { revision: 2 },
    { block: 'gallery' },
    { answers: { ...payload.answers, extra: 'unknown' } },
    { answers: { ...payload.answers, email: 'invalid' } },
    { answers: { ...payload.answers, message: '  ' } },
  ])
    expect((await submit({ ...payload, ...invalid })).status()).toBe(422);
  expect((await submit(payload)).ok()).toBeTruthy();
  expect((await submit(payload)).ok()).toBeTruthy();
  expect(await responses()).toHaveLength(2);
  await page.goto('/?demo-site=story-6');
  await expect(page.getByRole('button', { name: 'Send question' })).toBeDisabled();
});

test('add an FAQ in context and discover the nested block contract', async ({ page, baseURL }) => {
  const id = 'library-' + crypto.randomUUID();
  const sample = await (await page.request.get('/v1/entries/story-6')).json();
  const res = await page.request.post('/v1/entries', {
    headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
    data: { id, model: 'articles', data: { ...sample.data, composition: [] } },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto('/?demo-site=' + id);
  const root = page.locator('[data-cms-field="/composition"]');
  const button = (name: string) => root.getByRole('button', { name, exact: true });
  await button('Add to Composition').click();
  for (const name of [
    'Navigation menu',
    'Image carousel',
    'Form',
    'FAQ accordion',
    'Call to action',
  ])
    await expect(button(name)).toBeVisible();
  await button('FAQ accordion').click();
  await button('Add to Questions').first().click();
  await button('Question').click();
  await root.getByLabel('Question', { exact: true }).fill('Is there a campsite?');
  await root.getByLabel('Answer', { exact: true }).fill('Yes, near the lake.');
  await button('Save draft').click();
  await expect(root.locator('.siteFAQ summary')).toHaveText('Is there a campsite?');
  const tree = await (await page.request.get('/v1/entries/' + id + '/structure')).json();
  expect(
    tree.containers.find((c: { path: string }) => c.path.endsWith('/questions')).block_types,
  ).toEqual(['question']);
});

test('shared header uses draft revisions across pages and native form posts work without fetch', async ({
  page,
  baseURL,
}) => {
  await page.goto('/?demo-site=story-6');
  const button = page.getByRole('button', { name: 'Edit menu' });
  await button.click();
  const editor = page.getByRole('form', { name: 'Edit blocks' });
  await editor.getByLabel('Link text', { exact: true }).first().fill('Trail journal');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toContainText(
    'Trail journal',
  );
  await page.goto('/?demo-site=story-0');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toContainText(
    'Trail journal',
  );
  await page.goto('/?demo-site=story-6&published=1');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Journal', exact: true })).toBeVisible();
  const form = page.getByRole('form', { name: 'Ask a trail guide' });
  await expect(form).toHaveAttribute('method', 'post');
  await form.getByLabel(/Email address/).fill('native@example.com');
  await form.getByLabel(/Your question/).fill('From a standard HTML form');
  await form.evaluate(el => HTMLFormElement.prototype.submit.call(el));
  await expect(page).toHaveURL(baseURL + '/supacms/forms');
  await expect(page.locator('body')).toContainText('trail guide inbox');
});

test('published routes open directly and legacy bookmarks land on the canonical path', async ({
  page,
  baseURL,
}) => {
  await page.goto('/?demo-site=story-6&published=1');
  await expect(page).toHaveURL(baseURL + '/articles/life-on-the-trail');
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Journal', exact: true })
    .click();
  await expect(page).toHaveURL(baseURL + '/articles/above-the-tree-line');
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Above the tree line', exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Edit draft' }).click();
  await expect(page).toHaveURL(baseURL + '/_edit/story-0');
  await expect(page.getByRole('link', { name: 'View published page' })).toHaveAttribute(
    'href',
    '/articles/above-the-tree-line',
  );
  expect((await page.request.get('/articles/the-last-light-of-summer')).status()).toBe(404);
});

test('sample menu links across collections using public paths', async ({ page, baseURL }) => {
  await page.goto('/articles/life-on-the-trail');
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  await menu.getByText('Explore', { exact: true }).click();
  await expect(menu.getByRole('link', { name: 'Meet the writer' })).toHaveAttribute(
    'href',
    '/authors/maya-chen',
  );
  await expect(menu.getByRole('link', { name: 'Summit pack' })).toHaveAttribute(
    'href',
    '/products/summit-pack',
  );
  await menu.getByRole('link', { name: 'Weekend guide' }).click();
  await expect(page).toHaveURL(baseURL + '/articles/a-weekend-at-ridge-lake');
  await expect(page.getByRole('heading', { name: 'The basalt bluff' })).toBeVisible();
  await page.getByRole('link', { name: 'Meet Maya' }).click();
  await expect(page).toHaveURL(baseURL + '/authors/maya-chen');
  await expect(page.getByText('Maya Chen', { exact: true })).toBeVisible();
  await menu.getByText('Explore', { exact: true }).click();
  await menu.getByRole('link', { name: 'Summit pack' }).click();
  await expect(page).toHaveURL(baseURL + '/products/summit-pack');
  await expect(menu.getByRole('link', { name: 'Journal', exact: true })).toHaveAttribute(
    'href',
    '/articles/above-the-tree-line',
  );
});

test('mobile header expands in place and Escape closes one level at a time', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/articles/above-the-tree-line');
  const toggle = page.getByRole('button', { name: 'Menu', exact: true });
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const explore = menu.getByText('Explore', { exact: true });
  await explore.click();
  const guide = menu.getByRole('link', { name: 'Weekend guide' });
  await expect(guide).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await guide.press('Escape');
  await expect(guide).toBeHidden();
  await expect(explore).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();
  await page.setViewportSize({ width: 320, height: 700 });
  const edit = page.getByRole('link', { name: 'Edit draft' });
  expect((await toggle.boundingBox())?.y).toBe((await edit.boundingBox())?.y);
});
