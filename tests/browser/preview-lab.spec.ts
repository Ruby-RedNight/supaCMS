import { test, expect } from '@playwright/test';

test('save, publish, unpublish, frozen snapshot, one-use launch, and mobile layout', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#status')).toContainText('Ready');
  await expect(page.locator('header .tag')).toHaveText('LOCAL PREVIEW LAB / 1.0');
  for (const panel of ['#published', '#live', '#snapshot']) {
    await expect(page.locator(`${panel} .brand`)).toHaveText('FIELDNOTES / STUDIO · v1.0');
  }
  const badge = page.locator('#entry-status');
  const diff = page.locator('#diff');
  await expect(badge).toHaveAttribute('data-status', 'draft_changes');
  await expect(diff.locator('li[data-path="/heading"]')).toContainText('Built for your next idea.');
  const published = await page.locator('#published h2').textContent();
  const snapshot = await page.locator('#snapshot h2').textContent();
  await page.screenshot({ path: 'preview-lab.png', fullPage: true });

  await page.getByLabel('Heading', { exact: true }).fill('The next chapter starts here.');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Saved revision');
  await expect(page.locator('#live h2')).toHaveText('The next chapter starts here.');
  await expect(page.locator('#published h2')).toHaveText(published!);
  await expect(page.locator('#snapshot h2')).toHaveText(snapshot!);
  await expect(diff.locator('li[data-path="/heading"] ins')).toHaveText('The next chapter starts here.');
  await expect(diff.locator('li[data-path="/heading"] del')).toHaveText(published!);
  await expect(badge).toHaveText('Draft changes');

  await page.getByRole('button', { name: 'Publish draft', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Published revision');
  await expect(page.locator('#published h2')).toHaveText('The next chapter starts here.');
  await expect(page.locator('#snapshot h2')).toHaveText(snapshot!);
  await expect(diff).toHaveText('In sync with published');
  await expect(badge).toHaveAttribute('data-status', 'published');

  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open new snapshot' }).click();
  const popup = await popupPromise;
  await expect(popup.locator('h1')).toHaveText('The next chapter starts here.');
  await expect(popup).toHaveURL(/\/preview$/);
  const cookie = (await popup.context().cookies()).find(c => c.name === 'supacms_preview');
  expect(cookie?.httpOnly).toBe(true);

  const longHeading = 'Another private change. '.repeat(4).trim();
  await page.getByLabel('Heading', { exact: true }).fill(longHeading);
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('#live h2')).toHaveText(longHeading);
  await expect(badge).toHaveAttribute('data-status', 'draft_changes');
  await expect(diff.locator('li[data-path="/heading"]')).toBeVisible();
  await popup.reload();
  await expect(popup.locator('h1')).toHaveText('The next chapter starts here.');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1100 });

  await page.getByRole('button', { name: 'Unpublish', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Unpublished');
  await expect(page.locator('#published h2')).toHaveText('Not published — draft only');
  await expect(page.locator('#published .rev')).toHaveText('—');
  await expect(badge).toHaveAttribute('data-status', 'draft');
  await expect(page.getByRole('button', { name: 'Unpublish', exact: true })).toBeDisabled();
  await expect(page.locator('#live h2')).toHaveText(longHeading);
  expect((await page.request.get('/v1/content/homepage')).status()).toBe(404);

  await page.getByRole('button', { name: 'Publish draft', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Published revision');
  await expect(page.locator('#published h2')).toHaveText(longHeading);
  await expect(badge).toHaveAttribute('data-status', 'published');
  await expect(diff).toHaveText('In sync with published');
  await expect(page.getByRole('button', { name: 'Unpublish', exact: true })).toBeEnabled();
  expect(errors).toEqual([]);
});
