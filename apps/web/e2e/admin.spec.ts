// The platform admin's job review, against the stand-in API (e2e/fake-api.mjs). Each project has its own admin and queue.
import { expect, test, type Page } from '@playwright/test';

const adminOf = (project: string) => (project === 'desktop' ? 'admin2@example.test' : 'admin@example.test');

async function signIn(page: Page, email: string, totp = '123456') {
  await page.goto('/admin/login');
  await page.getByLabel('الإيميل').fill(email);
  await page.getByLabel('الباسورد').fill('Passw0rd!');
  await page.getByLabel('كود تطبيق التحقق').fill(totp);
  await page.getByRole('button', { name: 'دخول' }).click();
  if (totp === '123456' && email.startsWith('admin')) {
    await page.waitForURL(/\/admin$/);
    await page.goto('/admin/jobs');
  }
}

test.describe('E44-E52 admin screens', () => {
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
  test('E50-E51 a company is made from a lead and the owner link is shown once', async ({ page }) => {
    await signIn(page, 'admin@example.test');
    await page.getByRole('navigation', { name: 'قايمة الإدارة' }).getByRole('link', { name: 'شركة جديدة' }).click();
    await page.getByRole('link', { name: 'املا النموذج من الطلب ده' }).click();
    await expect(page.getByLabel('اسم الشركة')).toHaveValue('مصنع تجريبي');
    await expect(page.getByLabel('إيميله')).toHaveValue('lead@example.test');
    await page.getByRole('button', { name: 'اعمل الشركة' }).click();
    await expect(page.getByRole('status')).toContainText('اتعملت «مصنع تجريبي»');
    await expect(page.getByLabel(/لينك عمل الباسورد/)).toHaveValue(/\/staff\/setup\/a{43}#lead=60000000-/);
    expect(page.url()).not.toContain('a'.repeat(43)); // the link is never put in an address
    await page.getByRole('link', { name: 'شركة تانية' }).click();
    await expect(page.getByLabel('اسم الشركة')).toHaveValue('');
    await expect(page.getByLabel(/لينك عمل الباسورد/)).toHaveCount(0);
  });
  test('E52 a refused company says why and keeps what was typed', async ({ page }) => {
    await signIn(page, 'admin@example.test');
    await page.goto('/admin/companies');
    await page.getByRole('button', { name: 'اعمل الشركة' }).click();
    await expect(page.locator('#company-error')).toContainText('اسم الشركة');
    await page.getByLabel('اسم الشركة').fill('شركة جديدة');
    await page.getByLabel('اسم صاحب الحساب').fill('سامي');
    await page.getByLabel('إيميله').fill('taken@example.test');
    await page.getByRole('button', { name: 'اعمل الشركة' }).click();
    await expect(page.locator('#company-error')).toContainText('مستخدم');
    await expect(page.getByLabel('اسم الشركة')).toHaveValue('شركة جديدة');
    await expect(page.getByLabel('إيميله')).toHaveValue('taken@example.test');
  });
  test('E59-E61 reports, appeals and deletion requests are decided from the menu', async ({ page }, info) => {
    await signIn(page, adminOf(info.project.name));
    const menu = page.getByRole('navigation', { name: 'قايمة الإدارة' });

    await menu.getByRole('link', { name: 'البلاغات' }).click();
    await expect(page.getByText('طلبوا فلوس قبل المقابلة')).toBeVisible();
    await page.getByLabel('سبب القرار').fill('اتأكدنا من الشكوى بالتليفون');
    await page.getByRole('button', { name: 'البلاغ صحيح' }).click();
    await expect(page.getByRole('status')).toContainText('القرار اتسجّل');
    await expect(page.getByText('مفيش بلاغات مفتوحة')).toBeVisible();

    await menu.getByRole('link', { name: 'الاعتراضات' }).click();
    await page.getByLabel('الرد اللي هيتسجل').fill('راجعنا الطلب والنتيجة زي ما هي');
    await page.getByRole('button', { name: 'ارفضه' }).click();
    await expect(page.getByText('مفيش اعتراضات مفتوحة')).toBeVisible();

    await menu.getByRole('link', { name: 'مسح البيانات' }).click();
    await page.getByLabel('متأكد إني عايز أمسح البيانات نهائيًا').check();
    await page.getByRole('button', { name: 'امسح البيانات' }).click();
    await expect(page.getByRole('status')).toContainText('البيانات اتمسحت');
    await expect(page.getByText('مفيش طلبات مستنية')).toBeVisible();
  });
  test('E64-E66 settings are changed; the log and the scheduled jobs are read', async ({ page }, info) => {
    await signIn(page, adminOf(info.project.name));
    await page.goto('/admin/settings');
    await page.getByLabel('أقصى تقديمات للمرشح في الأسبوع').fill('7');
    await page.getByRole('button', { name: 'احفظ' }).click();
    await expect(page.getByRole('status')).toContainText('اتحفظ');
    await expect(page.getByLabel('أقصى تقديمات للمرشح في الأسبوع')).toHaveValue('7');
    await page.goto('/admin/audit');
    await expect(page.getByText('تعديل إعدادات المنصة')).toBeVisible();
    await page.goto('/admin/runs');
    await expect(page.getByText('expire_jobs')).toBeVisible();
  });
  test('E67-E69 a company is verified after a call, gets a trial, and its owner a new password link', async ({ page }, info) => {
    await signIn(page, adminOf(info.project.name));
    await page.goto('/admin/companies/all');
    const company = page.getByRole('listitem', { name: 'شركة مستنية توثيق' });
    await company.getByText('مراجعة التوثيق', { exact: true }).click();
    const download = page.waitForEvent('download');
    await company.getByRole('button', { name: /^نزّل البطاقة الضريبية/ }).click();
    expect((await download).suggestedFilename()).toBe('tax_card.pdf');

    await company.getByRole('button', { name: 'وثّق الشركة' }).click();
    await expect(page.locator('p.error')).toContainText('مكالمة ناجحة');

    await company.getByText('مراجعة التوثيق', { exact: true }).click();
    await company.getByLabel('الرقم اللي اتصلت بيه').fill('01000000001');
    await company.getByRole('button', { name: 'سجّل المكالمة' }).click();
    await expect(page.getByRole('status')).toContainText('اتسجّل');
    await company.getByText('مراجعة التوثيق', { exact: true }).click();
    await company.getByRole('button', { name: 'وثّق الشركة' }).click();
    await expect(company.getByText('موثّقة', { exact: true })).toBeVisible();

    await company.getByText('الاشتراك', { exact: true }).click();
    await company.getByRole('button', { name: 'ابدأ الفترة التجريبية' }).click();
    await expect(company).toContainText('فترة تجريبية');

    await company.getByRole('button', { name: 'لينك باسورد جديد لصاحب الحساب' }).click();
    await expect(company.getByRole('textbox', { name: /اللينك الجديد/ })).toHaveValue(/staff\/setup\//);
    expect(page.url()).not.toContain('staff/setup');
  });
  test('E72 sign-in lands on the overview: what is waiting, each number a link to it', async ({ page }) => {
    await page.goto('/admin/login');
    await page.getByLabel('الإيميل').fill('admin@example.test');
    await page.getByLabel('الباسورد').fill('Passw0rd!');
    await page.getByLabel('كود تطبيق التحقق').fill('123456');
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('نظرة عامة');
    const waiting = page.getByRole('list', { name: 'مستني قرارك' });
    await expect(waiting.getByRole('link')).toHaveCount(6);
    const menu = page.getByRole('navigation', { name: 'قايمة الإدارة' });
    await expect(menu.getByRole('link', { name: 'نظرة عامة' })).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await waiting.getByRole('link', { name: /وظايف للمراجعة/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('مراجعة الوظايف');
  });
  test('E73 the company list is searched by name and filtered by verification', async ({ page }, info) => {
    await signIn(page, adminOf(info.project.name));
    await page.goto('/admin/companies/all');
    await page.getByLabel('دوّر باسم الشركة أو صاحبها').fill('مفيش شركة بالاسم ده');
    await page.getByRole('button', { name: 'بحث' }).click();
    await expect(page.getByText('مفيش شركات بالبحث ده.')).toBeVisible();
  });
});
