// "Forgot my password", the Arabic error pages and the two policy drafts.
import { expect, test } from '@playwright/test';

test('a member finds their way back from a forgotten password', async ({ page }) => {
  await page.goto('/employer/login');
  await page.getByRole('link', { name: 'نسيت الباسورد؟' }).click();
  await expect(page.getByRole('heading', { name: 'نسيت الباسورد' })).toBeVisible();
});

test('the owner makes a new password link for a member', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one account, one project');
  await page.goto('/employer/login?next=%2Femployer%2Fteam');
  await page.getByLabel('الإيميل').fill('owner@example.test');
  await page.getByLabel('الباسورد').fill('Passw0rd!');
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.getByRole('button', { name: 'لينك باسورد جديد' }).first().click();
  await expect(page.getByLabel(/اللينك الجديد/)).toHaveValue(/\/staff\/setup\//);
  expect(page.url()).not.toContain('setup');
});

test('an unknown address answers 404 in Arabic', async ({ page }) => {
  const r = await page.goto('/no-such-page');
  expect(r?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'الصفحة دي مش موجودة' })).toBeVisible();
});

test('the footer leads to the privacy policy and the terms, with no sideways scroll', async ({ page }) => {
  for (const [link, heading] of [
    ['سياسة الخصوصية', 'سياسة الخصوصية'],
    ['الشروط', 'شروط الاستخدام'],
  ] as const) {
    await page.goto('/jobs');
    await page.getByRole('contentinfo').getByRole('link', { name: link }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
});
