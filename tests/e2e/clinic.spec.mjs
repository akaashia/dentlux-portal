import { test, expect } from '@playwright/test';

test('public schedule opens the selected time, services filter and visit guide work', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/');
  const row = page.locator('.clinic-specialist').first();
  const slot = row.locator('.clinic-times > div button').first();
  await expect(slot).toBeVisible();
  await page.locator('.clinic-intro img').evaluate((img) => img.decode());
  await page.screenshot({ path: '.work/screenshots/clinic-wide.png' });
  const selected = await slot.textContent();
  await slot.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: selected, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog.getByRole('button', { name: 'Продолжить' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await row.getByRole('button', { name: 'Все даты' }).click();
  await expect(dialog.getByLabel('Другая дата')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#services select').selectOption('children');
  await expect(page.locator('.clinic-service')).toHaveCount(1);
  await page.locator('.clinic-service button').click();
  await expect(dialog.locator('#service-choice')).toHaveValue('children');
  await page.keyboard.press('Escape');
  await page.locator('#about summary').nth(1).click();
  await expect(page.locator('#about details').nth(1).locator('p')).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await page.locator('.clinic-intro img').evaluate((img) => img.decode());
  await expect(slot).toBeVisible();
  await page.screenshot({ path: '.work/screenshots/clinic-small.png' });
});
