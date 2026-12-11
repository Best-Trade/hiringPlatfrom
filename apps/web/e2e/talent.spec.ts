// The talent pool against the stand-in API (docs/phase-4/BATCH-15-TALENT-POOL.md, E86-E87).
import { expect, test } from '@playwright/test';

test('E86 the company searches its pool, rates and files a person, and removes them', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one account, one project');
  await page.goto('/employer/login?next=%2Femployer%2Ftalent-pool');
  await page.getByLabel('الإيميل').fill('owner@example.test');
  await page.getByLabel('الباسورد').fill('Passw0rd!');
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByRole('heading', { name: 'منى التجريبية' })).toBeVisible();
  await page.getByLabel('تقييم الفريق').selectOption('4');
  await page.getByLabel('الفولدر').fill('مبيعات');
  await page.getByRole('button', { name: 'احفظ' }).click();
  await expect(page.getByRole('status')).toContainText('اتسجّل');
  await expect(page.getByRole('navigation', { name: 'الفولدرات' })).toContainText('مبيعات');
  await page.getByText('شيله من البنك').click();
  await page.getByRole('button', { name: 'أيوه، شيله' }).click();
  await expect(page.getByText('البنك فاضي')).toBeVisible();
});

test('E87 a candidate reads the wording and agrees only by ticking', async ({ page }, info) => {
  const path = '/me/applications/30000000-0000-4000-8000-000000000001/talent-pool';
  await page.goto(`/login?next=${encodeURIComponent(path)}`);
  await page.getByLabel('رقم الموبايل').fill(`0101${info.project.name === 'desktop' ? 2 : 1}770000`);
  await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
  await page.getByLabel('كود التحقق').fill('123456');
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByText('نص موافقة بنك المواهب التجريبي.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'سجّل موافقتي' }).click();
  await expect(page.locator('p.error')).toContainText('علّم على الموافقة');
  await page.getByLabel('أيوه، موافق').check();
  await page.getByRole('button', { name: 'سجّل موافقتي' }).click();
  await expect(page.getByRole('status')).toContainText('إنت موافق');
});
