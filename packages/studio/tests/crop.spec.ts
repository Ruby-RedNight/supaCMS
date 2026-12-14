import { test, expect } from '@playwright/test';

test('crop a focal subject and save an immutable version with new pixels and metadata', async ({
  page,
}) => {
  await page.goto('/');
  const content = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 80;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 80, 80);
    ctx.fillStyle = 'blue';
    ctx.fillRect(80, 0, 80, 80);
    return canvas.toDataURL().split(',')[1];
  });
  const media = page.getByRole('navigation').getByText('Media', { exact: true });
  await media.click();
  await page.getByText('Upload files').click();
  await page.getByLabel('Choose files').setInputFiles({
    name: 'two-colors.png',
    mimeType: 'image/png',
    buffer: Buffer.from(content, 'base64'),
  });
  await page.getByRole('button', { name: /two-colors.png/ }).click();
  const dialog = page.getByRole('dialog');
  const originalId = (await dialog.locator('p').first().innerText()).split(' ')[0];
  await dialog.getByRole('button', { name: 'Crop and focal point' }).click();
  await page.setViewportSize({ width: 375, height: 780 });
  const source = dialog.getByTestId('crop-source');
  await expect(source).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const bounds = (await source.boundingBox())!;
  await source.click({ position: { x: bounds.width * 0.8, y: bounds.height * 0.3 } });
  const horizontal = dialog.getByLabel('Horizontal focal point');
  await expect.poll(async () => Number(await horizontal.inputValue())).toBeGreaterThan(75);
  await dialog.getByText('Reset crop').click();
  await expect(horizontal).toHaveValue('50');
  await dialog.getByRole('button', { name: 'Square' }).click();
  await dialog.getByLabel('Crop zoom').press('End');
  await expect(dialog.getByText('20 × 20 px')).toBeVisible();
  await dialog.getByLabel('Crop zoom').press('Home');
  await horizontal.press('End');
  await expect(dialog.getByText('80 × 80 px')).toBeVisible();
  await dialog.getByLabel('Alt text').fill('Blue square');
  await dialog.getByRole('button', { name: 'Save new version' }).click();
  await expect(dialog.getByRole('heading')).toHaveText('two-colors-80x80.png');
  const image = dialog.locator('img');
  await expect(image).toHaveJSProperty('naturalWidth', 80);
  await expect(image).toHaveJSProperty('naturalHeight', 80);
  expect(
    await image.evaluate((img: HTMLImageElement) => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(1, 1, 1, 1).data);
    }),
  ).toEqual([0, 0, 255, 255]);
  await dialog.getByText('File metadata').click();
  const data = JSON.parse(await dialog.locator('pre').innerText());
  expect(data.alt).toBe('Blue square');
  expect(data.focalPoint).toEqual({ x: 1, y: 0.5 });
  expect(data.crop).toEqual({ asset: originalId, x: 80, y: 0, width: 80, height: 80 });
  await dialog.getByText('Version 1').click();
  await expect(image).toHaveJSProperty('naturalWidth', 160);
  await dialog.getByText('Version 2').click();
  await dialog.getByRole('button', { name: 'Crop and focal point' }).click();
  await expect(horizontal).toHaveValue('100');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByRole('heading')).toHaveText('two-colors-80x80.png');
});
