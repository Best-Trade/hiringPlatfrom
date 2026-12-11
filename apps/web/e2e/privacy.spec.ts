// Candidate privacy, job reports and company leads, against the stand-in API. Criteria E53-E58 of
// docs/phase-4/BATCH-8-PRIVACY-AND-TRUST.md.
import { expect, test, type Page } from '@playwright/test';

// One number per test and project, ending in 8888 so it already has an application.
const phone = (project: string, n: number) => `0101${project === 'desktop' ? 2 : 1}${n}0${'8888'}`;

async function enterCode(page: Page, number: string) {
  await page.getByLabel('رقم الموبايل').fill(number);
  await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
  await page.getByLabel('كود التحقق').fill('123456');
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.waitForURL((u) => u.pathname !== '/login');
}

test('E53-E56 who saw my data, a copy of it, an appeal and a deletion request', async ({ page }, info) => {
  await page.goto('/login?next=%2Fme%2Fprivacy');
  await enterCode(page, phone(info.project.name, 1));
  await expect(page.getByRole('list', { name: 'مين شاف بياناتي' })).toContainText('شركة تجريبية');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'نزّل كل بياناتي' }).click();
  expect((await download).suggestedFilename()).toBe('my-data.json');

  await page.getByRole('button', { name: 'ابعت الاعتراض' }).click();
  await expect(page.locator('p.error')).toContainText('اختار الطلب');
  await page.getByLabel('أنهي طلب؟').selectOption({ index: 1 });
  await page.getByLabel('اشرح').fill('عايز حد يراجع طلبي تاني لو سمحتم');
  await page.getByRole('button', { name: 'ابعت الاعتراض' }).click();
  await expect(page.getByRole('status')).toContainText('الاعتراض اتسجّل');
  await expect(page.getByRole('list', { name: 'اعتراضاتي' })).toContainText('عايز إنسان يراجع طلبي');

  await page.getByRole('button', { name: 'اطلب مسح بياناتي' }).click();
  await expect(page.locator('p.error')).toContainText('التأكيد');
  await page.getByLabel('فاهم إن بياناتي هتتمسح وطلباتي المفتوحة هتتسحب').check();
  await page.getByRole('button', { name: 'اطلب مسح بياناتي' }).click();
  await expect(page.getByText('طلب المسح اتسجّل')).toBeVisible();
});

test('E57 reporting a job needs a sign-in and a reason', async ({ page }, info) => {
  await page.goto('/jobs/synthetic-1');
  await page.getByRole('link', { name: 'بلّغ عن الوظيفة' }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await enterCode(page, phone(info.project.name, 2));
  await expect(page).toHaveURL(/\/jobs\/synthetic-1\/report$/);
  await page.getByRole('button', { name: 'ابعت البلاغ' }).click();
  await expect(page.locator('p.error')).toContainText('اختار السبب');
  await page.getByLabel('السبب').selectOption('money_request');
  await page.getByRole('button', { name: 'ابعت البلاغ' }).click();
  await expect(page.getByRole('status')).toContainText('البلاغ وصل');
});

test('E58 a company with no account leaves its details', async ({ page }) => {
  await page.goto('/employer/login');
  await page.getByRole('main').getByRole('link', { name: 'سجّل شركتك' }).click();
  await page.getByLabel('اسم الشركة').fill('مصنع تجريبي');
  await page.getByLabel('اسمك').fill('هالة التجريبية');
  await page.getByLabel('رقم الموبايل').fill('123');
  await page.getByLabel('محتاجين إيه؟').fill('محتاجين مندوبين');
  await page.getByRole('button', { name: 'ابعت الطلب' }).click();
  await expect(page.locator('p.error')).toContainText('رقم موبايل');
  await expect(page.getByLabel('اسم الشركة')).toHaveValue('مصنع تجريبي');
  await page.getByLabel('رقم الموبايل').fill('01012345678');
  await page.getByRole('button', { name: 'ابعت الطلب' }).click();
  await expect(page.getByRole('status')).toContainText('طلبكم وصل');
});

test('E62-E63 the profile is saved, a fact is confirmed, and a consent is withdrawn only when ticked', async ({ page }, info) => {
  await page.goto('/login?next=%2Fme%2Fprofile');
  await enterCode(page, phone(info.project.name, 3));
  await page.getByLabel('المحافظة').fill('القاهرة');
  await page.getByRole('button', { name: 'احفظ' }).click();
  await expect(page.getByRole('status')).toContainText('اتحفظت');
  await expect(page.getByLabel('المحافظة')).toHaveValue('القاهرة');
  await page.getByRole('button', { name: 'صح' }).click();
  await expect(page.getByText('أكدتها')).toBeVisible();

  await page.goto('/me/privacy');
  await page.getByLabel('فاهم إن سحب الموافقة نهائي').check();
  await page.getByRole('button', { name: 'اسحب الموافقة' }).click();
  await expect(page.getByText('سحبنا الموافقة.')).toBeVisible();
  await expect(page.getByText('مفيش موافقات سارية')).toBeVisible();
});
