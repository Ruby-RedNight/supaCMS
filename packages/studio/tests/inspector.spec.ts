import { test, expect } from '@playwright/test';
test('draft checks link to missing fields and update word count before keyboard save', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New entry', exact: true }).click();
  await page.getByRole('dialog').getByText('Articles', { exact: true }).click();
  const checks = page.locator('.quality');
  await checks.getByText('Checks', { exact: true }).click();
  await checks.getByRole('button', { name: /Title.*Required/ }).click();
  const title = page.getByLabel(/^Title/);
  await expect(title).toBeFocused();
  await title.fill('City lights');
  await page.getByLabel(/^Category/).selectOption('Essay');
  await page.getByLabel(/^Cover/).selectOption('Blue hour');
  await page.getByLabel(/^Summary/).fill('Slow evening');
  await page.getByLabel(/^Body/).fill('Night shift');
  await expect(checks.locator('summary')).toContainText('6 words · 1 min read');
  await expect(checks.getByText('No local field issues found.')).toBeVisible();
  await page.keyboard.press('Control+s');
  await expect(page.locator('h1')).toHaveText('City lights');
  await page.getByText('Checks', { exact: true }).click();
  await expect(checks.getByText(/Saved draft references/)).toBeVisible();
  await page.getByLabel(/^Body/).fill('Street '.repeat(210));
  await expect(checks.locator('summary')).toContainText('214 words · 2 min read');
});
