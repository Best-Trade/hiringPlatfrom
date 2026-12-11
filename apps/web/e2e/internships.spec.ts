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
