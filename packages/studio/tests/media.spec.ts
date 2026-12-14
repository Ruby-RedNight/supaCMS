import { test, expect } from '@playwright/test';

test('browse folders and navigate immutable file versions after reloading', async ({ page }) => {
  const image = (name: string) => ({
    name,
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page.goto('/');
  const media = page.getByRole('navigation').getByText('Media', { exact: true });
  await media.click();
  await page.getByText('Upload files').click();
  await page.getByLabel('Folder', { exact: true }).fill('Portraits');
  await page.getByLabel('Choose files').setInputFiles(image('profile.png'));
  await page.getByRole('button', { name: 'Portraits', exact: true }).click();
  await page.getByRole('button', { name: /profile.png/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('img')).toHaveJSProperty('naturalWidth', 1);
  const original = await dialog.locator('p').first().textContent();
  await dialog.getByLabel('Upload new version').setInputFiles(image('profile-new.png'));
  await expect(dialog.getByRole('heading')).toHaveText('profile-new.png');
  await page.reload();
  await media.click();
  await page.getByRole('button', { name: /profile-new.png/ }).click();
  await dialog.getByText('Version 1').click();
  await expect(dialog.getByRole('heading')).toHaveText('profile.png');
  await expect(dialog.locator('p').first()).toHaveText(original!);
  await dialog.getByText('Version 2').click();
  await expect(dialog.getByRole('heading')).toHaveText('profile-new.png');
});
