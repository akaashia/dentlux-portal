import { test, expect } from '@playwright/test';
import { localDate, addDays } from '../../backend/booking.mjs';

test('mobile patient profile, prefilled booking and receptionist decision', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const verify = async () => {
    await button('Получить код').click();
    await page
      .getByLabel('Код подтверждения')
      .fill(await page.getByTestId('demo-code').textContent());
    await button('Подтвердить номер').click();
  };
  await button('Войти').click();
  await page.getByLabel('Номер телефона').fill('+77001230123');
  await verify();
  await expect(page.getByText('Заполните профиль')).toBeVisible();
  await button('Личные данные').click();
  await page.getByLabel('Ваше имя и фамилия').fill('Алия Садыкова');
  await page.getByLabel('Email').fill('aliya@example.test');
  await page.getByLabel('Дата рождения').fill('1998-02-14');
  await button('Сохранить').click();
  await expect(page.getByText('Данные сохранены')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Здравствуйте, Алия!')).toBeVisible();
  await button('Записаться на приём').click();
  const dialog = page.getByRole('dialog');
  await button('Продолжить').click();
  let date = addDays(localDate(), 12);
  if (new Date(date + 'T12:00Z').getUTCDay() === 0) date = addDays(date, 1);
  await dialog.getByLabel('Другая дата').fill(date);
  await button('11:30').click();
  await button('Продолжить').click();
  await expect(dialog.getByLabel('Ваше имя и фамилия')).toHaveValue('Алия Садыкова');
  await dialog.getByRole('checkbox', { name: 'Я даю согласие' }).check();
  await button('Подтвердить запись').click();
  await button('Отлично').click();
  await expect(page.getByText('Ближайший приём')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await page.screenshot({ path: '.work/screenshots/account-mobile.png', fullPage: true });
  await button('Перенести').click();
  await button('12:00').click();
  await button('Отправить заявку').click();
  await expect(page.getByText(/На рассмотрении/)).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: '.work/screenshots/account.png' });
  await button('Выйти').click();
  await button('Сотрудникам').click();
  await page.getByRole('button', { name: /Регистратор/ }).click();
  await verify();
  await page.getByRole('button', { name: /Заявки пациентов.*1/ }).click();
  await expect(page.locator('.request-card')).toContainText('Алия Садыкова');
  await button('Одобрить').click();
  await expect(page.getByText('Нет ожидающих заявок')).toBeVisible();
});
