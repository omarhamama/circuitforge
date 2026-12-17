import { expect, test } from '@playwright/test';
import { register, testCredentials } from './helpers';

const htmlLocale = (page: import('@playwright/test').Page) => page.evaluate(() => `${document.documentElement.lang}/${document.documentElement.dir}`);

test('the browser language picks French on first visit', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'fr-FR' });
  const page = await context.newPage();
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  expect(await htmlLocale(page)).toBe('fr/ltr');
  await expect(page).toHaveTitle('Connexion · CircuitForge');
  await context.close();
});

test('switching language on the sign-in page: Arabic is right-to-left and the choice is remembered', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await htmlLocale(page)).toBe('en/ltr');

  await page.getByTestId('locale-select').selectOption('ar');
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  expect(await htmlLocale(page)).toBe('ar/rtl');
  await expect(page.getByLabel('البريد الإلكتروني')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  expect(await htmlLocale(page)).toBe('ar/rtl');
  await expect(page).toHaveTitle('تسجيل الدخول · CircuitForge');

  await page.getByTestId('locale-select').selectOption('en');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await htmlLocale(page)).toBe('en/ltr');
});

test('a signed-in user switches language from the account menu', async ({ page }) => {
  await register(page, testCredentials('i18n'));
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByTestId('locale-fr').click();
  await expect(page.getByRole('button', { name: 'Menu du compte' })).toBeVisible();
  expect(await htmlLocale(page)).toBe('fr/ltr');

  await page.getByRole('button', { name: 'Menu du compte' }).click();
  await page.getByTestId('locale-ar').click();
  await expect(page.getByRole('button', { name: 'قائمة الحساب' })).toBeVisible();
  expect(await htmlLocale(page)).toBe('ar/rtl');

  await page.getByRole('button', { name: 'قائمة الحساب' }).click();
  await page.getByTestId('locale-en').click();
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
});
