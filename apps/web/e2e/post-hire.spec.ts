// Offers and new employees against the stand-in API (docs/phase-4/BATCH-12-FIRST-90-DAYS.md, E75-E77).
import { expect, test, type Page } from '@playwright/test';

const app = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function signIn(page: Page, next: string) {
  await page.goto(`/employer/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('الإيميل').fill('owner@example.test');
  await page.getByLabel('الباسورد').fill('Passw0rd!');
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.waitForURL((u) => !u.pathname.endsWith('/employer/login'));
}

test('E75 an offer is refused while incomplete, previewed as it is typed, sent, then withdrawn', async ({ page }, info) => {
  // Each browser project writes to its own application.
  await signIn(page, `/employer/applications/${app(info.project.name === 'desktop' ? 2 : 1)}/offer`);
  await page.getByLabel('المسمى').fill('مسؤول مبيعات');
  await page.getByRole('button', { name: 'ابعت العرض' }).click();
  await expect(page.locator('p.error')).toContainText('تاريخ البداية');
  await expect(page.getByLabel('المسمى')).toHaveValue('مسؤول مبيعات');
  await page.getByLabel('تاريخ البداية').fill('2027-02-01');
  await page.getByLabel('المرتب الشهري (جنيه)').fill('9000');
  await page.getByLabel('المواعيد').fill('الأحد–الخميس');
  await expect(page.getByRole('region', { name: 'معاينة العرض' })).toContainText('مسؤول مبيعات');
  await page.getByRole('button', { name: 'ابعت العرض' }).click();
  await expect(page.getByRole('status')).toContainText('بعتنا العرض');
  await page.getByText('سحب العرض', { exact: true }).click();
  await page.getByRole('button', { name: 'أيوه، اسحب العرض' }).click();
  await expect(page.getByRole('status')).toContainText('سحبنا العرض');
});

test('E76 the candidate opens the offer link without signing in and accepts it', async ({ page }, info) => {
  await page.goto(`/o/${(info.project.name === 'desktop' ? 'b' : 'a').repeat(48)}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('مسؤول مبيعات تجريبي');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'أقبل العرض' }).click();
  await expect(page.getByRole('status')).toContainText('قبلت العرض');
  await expect(page.getByRole('button', { name: 'أقبل العرض' })).toHaveCount(0);
});

test('E77 new employees are listed; one from outside the platform is added', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one account, one project');
  await signIn(page, '/employer/employees');
  await expect(page.getByText('لسه مفيش موظفين')).toBeVisible();
  await page.getByText('+ أضف موظف من بره المنصة').click();
  await page.getByLabel('اسم الموظف').fill('منى التجريبية');
  await page.getByLabel('المسمى').fill('مصممة');
  await page.getByLabel('تاريخ البداية').fill('2027-01-01');
  await page.getByRole('button', { name: 'أضف الموظف' }).click();
  await expect(page.getByRole('status')).toContainText('أضفنا الموظف');
  await expect(page.getByRole('list', { name: 'الموظفين' })).toContainText('منى التجريبية');
});
