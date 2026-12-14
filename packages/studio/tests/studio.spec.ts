import { test, expect, type Page } from '@playwright/test';

// The header and page menus now reference the sample stories. Use an
// independent published entry for workflows that intentionally unpublish.
async function independentStory(page: Page, baseURL: string, title: string) {
  const id = 'independent-' + crypto.randomUUID();
  const data = {
    title,
    category: 'Essay',
    cover: 'Alpine lake',
    summary: 'Introducing the trail',
    body: 'First edition',
  };
  const write = async (method: 'post' | 'put', path: string, data: unknown) => {
    const res = await page.request[method]('/v1/entries' + path, {
      headers: { Origin: baseURL, 'Idempotency-Key': crypto.randomUUID() },
      data,
    });
    expect(res.ok()).toBeTruthy();
  };
  await write('post', '', { id, model: 'articles', data });
  await write('post', '/' + id + '/publish', { revision: 1, expected_published_revision: null });
  await write('put', '/' + id, { expected_revision: 1, data: { ...data, body: 'Second edition' } });
  return id;
}

test('preview edits save, compare, publish, unpublish and restore real revisions', async ({
  page,
  baseURL,
}) => {
  page.on('dialog', d => d.accept());
  const id = await independentStory(page, baseURL!, 'Above the tree line');
  await page.goto('/#entry=' + id);
  const title = page.getByLabel(/^Title/);
  await page.getByRole('button', { name: 'Edit Title', exact: true }).click();
  await expect(title).toBeFocused();
  await title.fill('Alpine spring');
  await expect(page.locator('article h2')).toHaveText('Alpine spring');
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await page.getByText('Save draft', { exact: true }).click();
  await expect(page.locator('h1')).toHaveText('Alpine spring');
  await page.getByLabel('Publishing options').click();
  await page.getByText('View published version').click();
  await expect(page.locator('dialog article h2')).toHaveText('Above the tree line');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByText('Changes', { exact: true }).click();
  await expect(page.locator('ins').filter({ hasText: 'Alpine spring' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('.badge')).toHaveText('Published');
  await page.getByLabel('Publishing options').click();
  await page.getByText('Unpublish', { exact: true }).click();
  await expect(page.locator('.badge')).toHaveText('Draft');
  await page.getByText('History', { exact: true }).click();
  await page.locator('summary').filter({ hasText: 'Revision 1' }).click();
  await page.getByText('Restore as draft').last().click();
  await expect(title).toHaveValue('Above the tree line');
  await page.getByText('History', { exact: true }).click();
  await expect(page.locator('summary').first()).toContainText('Revision 4');
});
test('mobile field deep link, device switch and conflict preserve unsaved text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 810 });
  await page.goto('/#entry=story-2&field=%2Fsummary');
  await expect(page.getByLabel(/^Summary/)).toBeFocused();
  await page.getByText('Preview', { exact: true }).click();
  await page.getByLabel('Mobile preview').click();
  await page.getByLabel('Edit Title', { exact: true }).click();
  const title = page.getByLabel(/^Title/);
  await expect(title).toBeFocused();
  await title.fill('My unsaved text');
  const original = await (await page.request.get('/v1/entries/story-2')).json();
  const external = await page.request.patch('/v1/entries/story-2', {
    headers: { Origin: new URL(page.url()).origin, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      expected_revision: original.revision,
      operations: [{ op: 'set', path: '/title', value: 'Concurrent save' }],
    },
  });
  expect(external.ok()).toBeTruthy();
  await page.getByText('Save draft', { exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('current_revision');
  await expect(title).toHaveValue('My unsaved text');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('create, filter and reload a draft from a different model', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation').getByText('Authors', { exact: true }).click();
  await page.getByRole('button', { name: /Maya Chen/ }).click();
  await expect(page.locator('h1')).toHaveText('Maya Chen');
  await page.getByLabel('New entry').click();
  await page.getByLabel(/^Name/).fill('Noah Fields');
  await page.getByText('Save draft', { exact: true }).click();
  await expect(page.locator('h1')).toHaveText('Noah Fields');
  await page.getByLabel('Filter by status').selectOption('draft');
  await page.getByLabel('Search loaded entries').fill('Noah');
  await expect(page.locator('nav button')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Noah Fields');
});

test('live site dock opens the correct Studio field and frozen snapshots omit edit links', async ({
  page,
  baseURL,
}) => {
  const { buildSync } = await import('esbuild');
  const bundle = buildSync({
    entryPoints: ['packages/client/dist/preview-dock.js'],
    bundle: true,
    write: false,
    globalName: 'Dock',
    format: 'iife',
  }).outputFiles[0].text;
  await page.route('https://journal.test/**', route =>
    route.request().url().includes('/api/')
      ? route.fulfill({ json: { session: 'session', version: 1 } })
      : route.fulfill({
          contentType: 'text/html',
          body: '<h1 data-cms-entry="story-3" data-cms-field="/title">Field story</h1>',
        }),
  );
  await page.goto('https://journal.test/');
  await page.addScriptTag({ content: bundle });
  for (const mode of ['snapshot', 'live']) {
    await page.evaluate(
      ({ mode, baseURL }) =>
        (window as any).Dock.mountPreviewDock({
          studioUrl: baseURL,
          context: {
            entry: 'story-3',
            session: 'session',
            mode,
            expires_at: new Date(Date.now() + 60000).toISOString(),
          },
        }),
      { mode, baseURL },
    );
    await page.getByText('Inspect', { exact: true }).click();
    await page.locator('h1').click();
    const link = page.getByText('Edit in Studio');
    if (mode === 'snapshot') {
      await expect(link).toHaveCount(0);
      continue;
    }
    const popup = page.waitForEvent('popup');
    await link.click();
    const studio = await popup;
    await expect(studio.locator('h1')).toHaveText('Into the cedar forest');
    await expect(studio.getByLabel(/^Title/)).toBeFocused();
  }
});

test('review, publish and unpublish a mixed selection as a unit', async ({ page, baseURL }) => {
  await independentStory(page, baseURL!, 'Weekend notes');
  await page.goto('/');
  await page.getByRole('navigation').getByText('Articles', { exact: true }).click();
  await page.getByLabel('Select Weekend notes').check();
  await page.getByLabel('Select Where the river turns').check();
  const bar = page.getByRole('region', { name: 'Bulk actions' });
  await bar.getByText('Publish 2').click();
  await page.getByLabel('Release name').fill('Weekend edition');
  await page.getByText('Stage and review').click();
  await page.getByText('Preview revisions').click();
  await expect(page.locator('dialog pre')).toHaveCount(2);
  await page.getByText('Publish 2 now').click();
  await expect(page.getByRole('status')).toHaveText('Release published.');
  for (const name of ['Weekend notes', 'Where the river turns']) {
    await expect(page.getByRole('row').filter({ hasText: name })).toContainText('Published');
    await page.getByLabel('Select ' + name).check();
  }
  await bar.getByText('Unpublish 2').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Unpublish 2' }).click();
  await expect(page.getByRole('status')).toContainText('Unpublish completed');
  await expect(page.getByRole('row').filter({ hasText: 'Weekend notes' })).toContainText('Draft');
  await page.getByText('Releases', { exact: true }).click();
  await expect(page.getByText('Weekend edition')).toBeVisible();
});
test('edit selected drafts, duplicate, archive and restore', async ({ page, baseURL }) => {
  for (const [id, title] of [
    ['batch-1', 'Forest notes'],
    ['batch-2', 'Island notes'],
  ]) {
    const response = await page.request.post('/v1/entries', {
      headers: { Origin: baseURL!, 'Idempotency-Key': crypto.randomUUID() },
      data: {
        model: 'articles',
        id,
        data: { title, category: 'Essay', cover: 'Blue hour', summary: 'Intro', body: 'Paragraph' },
      },
    });
    expect(response.ok()).toBe(true);
  }
  await page.goto('/');
  await page.getByRole('navigation').getByText('Articles', { exact: true }).click();
  const bar = page.getByRole('region', { name: 'Bulk actions' });
  const select = async () => {
    for (const title of ['Forest notes', 'Island notes'])
      await page
        .getByLabel('Select ' + title)
        .first()
        .check();
  };
  await select();
  await bar.getByText('Edit', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Field' }).selectOption('category');
  await page.getByLabel('New value').selectOption({ label: 'Interview' });
  await page.getByRole('button', { name: 'Edit drafts 2' }).click();
  await expect(page.getByRole('status')).toContainText('Edit drafts completed');
  for (const id of ['batch-1', 'batch-2'])
    expect((await (await page.request.get('/v1/entries/' + id)).json()).data.category).toBe(
      'Interview',
    );
  await select();
  await bar.getByText('Archive 2').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive 2' }).click();
  await expect(page.getByRole('status')).toContainText('Archive completed');
  await page.getByRole('navigation').getByText('Archive').click();
  await select();
  await bar.getByText('Restore').click();
  await page.getByRole('button', { name: 'Restore 2' }).click();
  await expect(page.getByRole('status')).toContainText('Restore completed');
  await page.getByRole('button', { name: 'Articles', exact: true }).click();
  await select();
  await bar.getByText('Duplicate').click();
  await page.getByRole('button', { name: 'Duplicate 2' }).click();
  await expect(page.getByRole('status')).toContainText('Duplicate completed');
  await expect(page.getByLabel('Select Forest notes')).toHaveCount(2);
});
test('schedule, inspect, cancel from release manager on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 810 });
  await page.goto('/');
  await page.getByRole('navigation').getByText('Articles', { exact: true }).click();
  await page.getByLabel('Select Into the cedar forest').check();
  await page.getByRole('region').getByText('Stage release').click();
  await page.getByLabel('Release name').fill('Later issue');
  await page.getByText('Save release').click();
  await expect(page.getByRole('status')).toContainText('Release staged');
  await page.getByText('Releases', { exact: true }).click();
  await page.getByText('Later issue').click();
  await page.getByText('Schedule', { exact: true }).click();
  await page.locator('input[type=datetime-local]').fill('2099-05-10T12:00');
  await page.getByText('Save schedule').click();
  await expect(page.getByRole('status')).toContainText('Publication scheduled');
  await expect(page.getByText(/Scheduled ·/)).toBeVisible();
  await page.getByText('Later issue').click();
  await page.getByText('Cancel schedule').click();
  await expect(page.getByRole('status')).toContainText('Schedule cancelled');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('overview and keyboard navigation', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Workspace overview' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const q = page.getByRole('searchbox').or(page.getByLabel('Find commands and entries'));
  await q.fill('Into the cedar');
  await expect(page.locator('dialog').getByText('Into the cedar forest')).toBeVisible();
  await q.press('Enter');
  await expect(page.locator('h1')).toHaveText('Into the cedar forest');
  await page.keyboard.press('Control+k');
  await page.getByLabel('Find commands and entries').fill('calendar');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Scheduled releases', exact: true }),
  ).toBeVisible();
});
test('upload, choose media and save structured content', async ({ page }) => {
  await page.goto('/#entry=story-3');
  await page.getByText('Choose media').click();
  await page.getByText('Upload files').click();
  await page.getByLabel('Choose files').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page.getByText('sample.png').click();
  await page.getByText('Choose entry').click();
  await page.getByText('Maya Chen').click();
  await page.getByLabel('Formatted text').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('Field day');
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.getByText('Add block').click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByLabel('Text', { exact: true }).fill('New block');
  const chooser = page.getByRole('group', { name: 'Choose block type' });
  await page.getByText('Add block').click();
  await chooser.getByRole('button', { name: 'Callout' }).click();
  await page.getByLabel('Text', { exact: true }).last().fill('Check the weather');
  await page.getByText('Add block').click();
  await chooser.getByRole('button', { name: 'Image' }).click();
  await page.locator('.structured').getByText('Choose media').click();
  await page.getByText('sample.png').click();
  await page.getByLabel('Caption', { exact: true }).fill('Lake view');
  await page.getByText('Save draft', { exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Formatted text')).toHaveText('Field day');
  await expect(page.locator('article .strong')).toHaveText('Field day');
  await expect(page.locator('article .art img')).toHaveJSProperty('naturalWidth', 1);
  await expect(page.locator('article .contentBlock.image img')).toHaveJSProperty('naturalWidth', 1);
  await expect(page.locator('article .contentBlock.callout')).toHaveText('Check the weather');
});
test('create a content model and add a field in a new version', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation').getByText('Content models').click();
  await page.getByText('New model').click();
  await page.getByLabel('Model name').fill('Places');
  await page.getByLabel('Model ID').fill('places');
  await page.getByLabel('Field ID').fill('title');
  await page.getByText('Add field').click();
  await page.getByLabel('Field ID').fill('content');
  await page.getByLabel('Field type').selectOption('page builder');
  await page.getByText('Add field').click();
  await page.getByText('Create model').click();
  await expect(page.getByRole('status')).toHaveText('Model saved.');
  await page.locator('main').getByText('Places').click();
  await expect(
    page.getByRole('dialog').getByText('Page builder · Linking enabled', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Field ID').fill('photo');
  await page.getByLabel('Field type').selectOption('asset');
  await page.getByText('Add field').click();
  await page.getByText('Save new version').click();
  await expect(page.getByRole('button', { name: /Places .*Version 2/ })).toBeVisible();
});
test('edit on the canvas and protect unsaved work', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation').getByText('Visual editor').click();
  await page.getByRole('main').getByText('Into the cedar forest').click();
  await page.getByLabel('Inline Title').fill('Cedar walks');
  const canvas = page.locator('article');
  await canvas.getByRole('button', { name: 'Edit formatted text' }).click();
  await expect(canvas.getByLabel('Formatted text')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Wild ferns');
  await page.keyboard.press('ControlOrMeta+a');
  await canvas.getByRole('button', { name: 'Italic', exact: true }).click();
  await canvas.getByRole('button', { name: 'Done editing' }).click();
  await expect(canvas.locator('.em')).toHaveText('Wild ferns');
  await expect(page.locator('form .ProseMirror em')).toHaveText('Wild ferns');
  await expect(page.getByLabel(/^Title/)).toHaveValue('Cedar walks');
  page.once('dialog', d => d.dismiss());
  await page.getByLabel('All entries').click();
  await expect(page.getByLabel('Inline Title')).toHaveValue('Cedar walks');
});
test('save a filtered grid and review a proposed change', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation');
  await nav.getByText('Articles', { exact: true }).click();
  await page.getByText('View options').click();
  await page.getByLabel('Filter field').selectOption('title');
  await page.getByLabel('Contains').fill('cedar');
  await page.getByText('Grid view').click();
  page.once('dialog', d => d.accept('Cedar stories'));
  await page.getByText('Save view').click();
  await page.reload();
  await nav.getByText('Articles', { exact: true }).click();
  await page.getByText('Cedar stories').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByLabel('Select Into the cedar forest').check();
  await page.getByRole('region').getByText('Edit', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Field', exact: true }).selectOption('category');
  await page.getByLabel('New value').selectOption({ label: 'Interview' });
  await page.getByLabel('Review note').fill('Please check category');
  await page.getByLabel('Send for review').check();
  await page.getByText('Edit drafts 1').click();
  await expect(page.getByRole('status')).toContainText('Proposal sent');
  await nav.getByText('Reviews').click();
  await page.getByText('Edit drafts · 1').first().click();
  await expect(page.getByText(/Please check category/)).toBeVisible();
  await page.getByText('Accept draft changes').click();
  await expect(page.getByRole('status')).toContainText('Draft changes accepted');
});
test('create from Home and navigate the mobile menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto('/');
  await page.getByLabel('Workspace menu').click();
  await page.getByRole('navigation').getByText('Settings', { exact: true }).click();
  await expect(page.getByText('Granted permissions')).toBeVisible();
  await page.getByRole('navigation').getByText('Home', { exact: true }).click();
  await page.getByText('New entry').click();
  await page.getByRole('dialog').getByText('Authors').click();
  await expect(page.getByLabel(/^Name/)).toBeVisible();
});
