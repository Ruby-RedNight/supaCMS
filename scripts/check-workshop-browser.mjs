import { chromium, expect } from '@playwright/test';

// Run against a seeded local Fieldnotes demo. Only the two new records are published.
const origin = process.env.FIELDNOTES_ORIGIN ?? 'http://127.0.0.1:4321';
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage();
  page.on('dialog', dialog => dialog.accept());
  const action = async name => {
    await page.locator(`[data-action="${name}"]`).click();
    await expect(page.locator(`[data-action="${name}"]`)).toBeEnabled();
    await expect(page.locator('#status')).not.toHaveClass(/error/);
  };
  const tab = name => page.locator(`[data-tab="${name}"]`).click();
  const badge = page.locator('#entry-status');
  const published = page.locator('#published');
  await page.goto(origin + '/workshop');
  await page.locator('#new-story').click();
  await page.waitForURL(/entry=fn-draft-/);
  await expect(badge).toHaveText('Draft only');
  await page.locator('#title').fill('Unsaved work');
  await tab('release');
  await action('stage');
  await action('approve');
  await action('publish');
  await expect(badge).toHaveText('Live');
  await expect(published).toHaveText('Published 1');
  await expect(page.locator('#title')).toHaveValue('Unsaved work');
  await action('unpublish');
  await expect(badge).toHaveText('Draft only');
  await expect(published).toHaveText('Published —');
  await expect(page.locator('#title')).toHaveValue('Unsaved work');

  await tab('portability');
  await action('scratch');
  const experiment = await page.locator('#experiment-id').inputValue();
  await action('stage-experiment');
  await expect(page.locator('#release-id')).toBeVisible();
  const staged = JSON.parse(await page.locator('#response-output').innerText());
  expect(staged.entries.map(item => item.entry)).toEqual([experiment]);
  await action('approve');
  await action('publish');
  await expect(badge).toHaveText('Draft only');
  await action('policy');
  if (JSON.parse(await page.locator('#response-output').innerText()).require_approval) {
    await action('unpublish');
  } else {
    await tab('portability');
    await action('unpublish-entry');
    await expect(page.locator('#status')).toContainText('Unpublished ' + experiment);
  }
  console.log('Fieldnotes workshop publication checks passed.');
} finally {
  await browser.close();
}
