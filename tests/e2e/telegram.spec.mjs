import { test, expect } from '@playwright/test';
import { addDays, localDate } from '../../backend/booking.mjs';

test('patient can switch devices, approve Telegram login and continue the selected booking', async ({
  page,
}) => {
  await page.route('**/api/catalog', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      json: { ...(await response.json()), telegramOtp: true, telegramAvailable: true },
    });
  });
  let approved = false;
  const secret = 'a'.repeat(64);
  await page.route('**/api/auth/telegram/request', (route) =>
    route.fulfill({
      json: {
        secret,
        pairing: '123456789',
        match: 'ABCD',
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        url: 'https://t.me/DentLuxExampleBot?start=login_example',
      },
    }),
  );
  await page.route('**/api/auth/telegram/status', (route) =>
    route.fulfill({
      json: approved ? { status: 'approved', lastFour: '1234' } : { status: 'pending' },
    }),
  );
  await page.route('**/api/auth/telegram/finish', (route) => {
    expect(route.request().postDataJSON()).toEqual({ secret });
    return route.fulfill({
      json: { user: { role: 'patient', phone: '+77005551234', id: 'example' } },
    });
  });
  await page.route('**/api/auth/telegram/cancel', (route) => route.fulfill({ json: { ok: true } }));
  await page.goto('/#login');
  await expect(page.getByRole('heading', { name: 'Кабинет пациента' })).toBeVisible();
  await page.getByRole('button', { name: 'Сотрудникам' }).click();
  await expect(page.getByRole('heading', { name: 'Вход для сотрудников' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/#book=arman');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Время позаботиться о себе' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Продолжить' }).click();
  let date = addDays(localDate(), 1);
  if (new Date(date + 'T12:00:00+05:00').getUTCDay() === 0) date = addDays(date, 1);
  await dialog.getByLabel('Другая дата').fill(date);
  await dialog.locator('button.slot:not(:disabled)').first().click();
  await dialog.getByRole('button', { name: 'Продолжить' }).click();
  await dialog.getByRole('button', { name: 'Войти через Telegram' }).click();
  await expect(dialog.getByRole('link', { name: 'Открыть бота в Telegram' })).toHaveAttribute(
    'href',
    /^https:\/\/t.me\//,
  );
  await dialog.getByText('Telegram уже открыт на телефоне?').click();
  await expect(dialog.getByText('123 456 789')).toBeVisible();
  await expect(dialog.getByText('ABCD')).toBeVisible();
  approved = true;
  await expect(dialog.getByText('•••• 1234')).toBeVisible();
  await dialog.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await expect(dialog.getByText('Номер подтверждён')).toBeVisible();
  await expect(dialog.getByLabel('Ваше имя и фамилия')).toBeVisible();
});
