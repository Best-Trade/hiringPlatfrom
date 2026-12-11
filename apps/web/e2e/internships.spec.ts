// Paid internships against the stand-in API (docs/phase-4/BATCH-13-INTERNSHIPS.md, E80-E81).
import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page, next: string) {
  await page.goto(`/employer/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('الإيميل').fill('owner@example.test');
  await page.getByLabel('الباسورد').fill('Passw0rd!');
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.waitForURL((u) => !u.pathname.endsWith('/employer/login'));
}

test('E80 an internship needs its plan and the commitment, then it is published', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one account, one project');
  await signIn(page, '/employer/internships/new');
  await page.getByLabel('الدفعة').selectOption('p1');
  await page.getByLabel('المسمى').fill('متدرب محتوى');
  await page.getByLabel('وصف التدريب').fill('هتتعلم تخطيط وكتابة المحتوى');
  await page.getByLabel('المكافأة الشهرية (صافي، جنيه)').fill('4000');
  await page.getByLabel('المدرب (من فريقك)').selectOption('m1');
  await page.getByLabel('خبرته في التخصص').fill('خمس سنين إدارة محتوى لبراندات أكل');
  await page.getByLabel('المهمة', { exact: true }).fill('اكتب 3 أفكار بوست لمنتج');
  await page.getByRole('button', { name: 'انشر التدريب' }).click();
  await expect(page.locator('p.error')).toContainText('3 مخرجات');
  for (const n of [1, 2, 3]) {
    await page.getByLabel(`هيتعلم إيه ${n}`).fill(`الجزء ${n}`);
    await page.getByLabel(`هيسلّم إيه ${n}`).fill('خطة مكتوبة ومعاها نماذج');
  }
  await page.getByRole('button', { name: 'انشر التدريب' }).click();
  await expect(page.locator('p.error')).toContainText('التزام');
  await expect(page.getByLabel('المسمى')).toHaveValue('متدرب محتوى');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'انشر التدريب' }).click();
  await expect(page.getByRole('status')).toContainText('نشرنا التدريب');
  await expect(page.getByRole('list', { name: 'التدريبات' })).toContainText('منشور');
});

test('E81 the public page lists the places with their pay', async ({ page }) => {
  await page.goto('/internships');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('دفعة صناع المحتوى التجريبية');
  await expect(page.getByRole('list', { name: 'أماكن التدريب' })).toContainText('شركة تجريبية');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

const INTERNSHIP = '95000000-0000-4000-8000-000000000001';

test('E82 a candidate applies, accepts the terms, says the pay arrived and hands in work', async ({ page }, info) => {
  const phone = `0101${info.project.name === 'desktop' ? 2 : 1}640000`;
  await page.goto('/login?next=%2Finternships%2Fn1%2Fapply');
  await page.getByLabel('رقم الموبايل').fill(phone);
  await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
  await page.getByLabel('كود التحقق').fill('123456');
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.getByRole('button', { name: 'ابعت طلب التدريب' }).click();
  await expect(page.locator('p.error')).toContainText('ليه عايز');
  await page.getByLabel('ليه المجال ده؟ (سطرين)').fill('بحب كتابة المحتوى');
  await page.getByLabel('إجابة مهمة الدخول').fill('تلات أفكار لمنتج');
  await page.getByRole('button', { name: 'ابعت طلب التدريب' }).click();
  await expect(page.getByRole('status')).toContainText('طلبك اتبعت');
  await page.getByRole('button', { name: 'موافق، أبدأ' }).click();
  await expect(page.getByRole('status')).toContainText('التدريب بدأ');
  await page.getByRole('button', { name: 'وصلتني' }).click();
  await expect(page.getByRole('status')).toContainText('وصلت');
  await page.getByLabel('اسم التسليم').fill('خطة الشهر');
  await page.getByLabel('اللينك (https)').fill('https://example.test/plan');
  await page.getByRole('button', { name: 'ابعت للمدرب' }).click();
  await expect(page.getByRole('status')).toContainText('بعتنا تسليمك');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('E83-E84 the company accepts an applicant, reviews work and marks the pay', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one account, one project');
  await signIn(page, `/employer/internships/${INTERNSHIP}`);
  await page.getByRole('button', { name: 'اقبله' }).click();
  await expect(page.getByRole('status')).toContainText('اتسجّل');
  await page.goto('/employer/internships/tracker');
  await page.getByRole('button', { name: 'اقبل', exact: true }).click();
  await expect(page.locator('p.error')).toContainText('ملاحظتك');
  await page.getByLabel('ملاحظتك على التسليم').fill('شغل ممتاز');
  await page.getByRole('button', { name: 'اقبل', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('اتسجّل');
  await page.getByRole('navigation', { name: 'أقسام المتابعة' }).getByRole('link', { name: 'المكافآت' }).click();
  await page.getByRole('button', { name: 'دفعتها' }).click();
  await expect(page.getByText('الشركة دفعتها')).toBeVisible();
});
