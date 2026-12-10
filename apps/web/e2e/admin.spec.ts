// The platform admin's job review, against the stand-in API (e2e/fake-api.mjs). Each project has its own admin and queue.
import { expect, test, type Page } from '@playwright/test';

const adminOf = (project: string) => (project === 'desktop' ? 'admin2@example.test' : 'admin@example.test');

async function signIn(page: Page, email: string, totp = '123456') {
  await page.goto('/admin/login');
  await page.getByLabel('الإيميل').fill(email);
  await page.getByLabel('الباسورد').fill('Passw0rd!');
  await page.getByLabel('كود تطبيق التحقق').fill(totp);
  await page.getByRole('button', { name: 'دخول' }).click();
}

test.describe('E44-E49 admin job review', () => {
  test('E44 sign-in needs the app code; a company account is not let in', async ({ page, context }) => {
    await signIn(page, 'admin@example.test', '000000');
    await expect(page.locator('#admin-error')).toContainText('غلط');
    await expect(page.getByLabel('الإيميل')).toHaveValue('admin@example.test');
    await signIn(page, 'owner@example.test');
    await expect(page.locator('#admin-error')).toContainText('مش حساب مشرف');
    expect((await context.cookies()).filter((c) => c.name.startsWith('hp_admin'))).toEqual([]);
  });
  test('E45 the queue needs a session', async ({ page }) => {
    await page.goto('/admin/jobs');
    await expect(page).toHaveURL(/\/admin\/login\?next=%2Fadmin%2Fjobs$/);
  });
  test('E46-E48 the queue shows what to check; publish and return decide it', async ({ page }, info) => {
    await signIn(page, adminOf(info.project.name));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('مراجعة الوظايف');
    const good = page.getByRole('article', { name: 'محاسب تجريبي' });
    const bad = page.getByRole('article', { name: 'سواق تجريبي' });
    await expect(bad.getByRole('list', { name: 'حاجات تتراجع' })).toContainText('الشركة مش موثّقة');

    await bad.getByRole('button', { name: 'انشر الوظيفة' }).click();
    await expect(page.locator('p.error')).toContainText('لسه مش موثّقة');

    await bad.getByText('رجّعها للشركة').click();
    await bad.getByLabel('السبب').selectOption('missing_info');
    await bad.getByLabel('ملاحظة للشركة (اختياري)').fill('اكتب مواعيد الشغل');
    await bad.getByRole('button', { name: 'ابعت الإرجاع' }).click();
    await expect(page.getByRole('status')).toContainText('رجعت للشركة');
    await expect(bad).toHaveCount(0);

    await good.getByRole('button', { name: 'انشر الوظيفة' }).click();
    await expect(page.getByRole('status')).toContainText('اتنشرت');
    await expect(page.getByText('مفيش وظايف مستنية مراجعة')).toBeVisible();

    await page.getByRole('button', { name: 'خروج' }).click();
    await expect(page).toHaveURL(/\/admin\/login$/);
  });
});
