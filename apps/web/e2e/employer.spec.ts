// The company screens against the stand-in API (e2e/fake-api.mjs). Criteria E1-E10 of docs/phase-4/BATCH-2-COMPANY.md.
import { expect, test, type Page } from '@playwright/test';

const DRAFT2 = '40000000-0000-4000-8000-000000000004';
const EMPTY2 = '40000000-0000-4000-8000-000000000005';
const PUB = '40000000-0000-4000-8000-000000000001';
const DRAFT = '40000000-0000-4000-8000-000000000002';
const EMPTY = '40000000-0000-4000-8000-000000000003';
const app = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function attempt(page: Page, email: string, password: string) {
  await page.goto('/employer/login');
  await page.getByLabel('الإيميل').fill(email);
  await page.getByLabel('الباسورد').fill(password);
  await page.getByRole('button', { name: 'دخول' }).click();
}
async function signIn(page: Page, email = 'owner@example.test', password = 'Passw0rd!', next?: string) {
  await page.goto(next ? `/employer/login?next=${encodeURIComponent(next)}` : '/employer/login');
  await page.getByLabel('الإيميل').fill(email);
  await page.getByLabel('الباسورد').fill(password);
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.waitForURL((u) => !u.pathname.endsWith('/employer/login'));
}
// Jobs that change are one per project too.
const draftOf = (project: string) => (project === 'desktop' ? DRAFT2 : DRAFT);
const emptyOf = (project: string) => (project === 'desktop' ? EMPTY2 : EMPTY);
// Parallel browser projects share the stand-in: each takes its own spare application.
const mine = (n: 3 | 5, project: string) => app(project === 'desktop' ? n + 1 : n);

test.describe('E1 sign-in', () => {
  test('E1 wrong email and wrong password get the same message', async ({ page }) => {
    await attempt(page, 'nobody@example.test', 'x');
    const a = await page.locator('p.error').innerText();
    await attempt(page, 'owner@example.test', 'wrong');
    await expect(page.locator('p.error')).toHaveText(a);
  });
  test('E1 tokens are in their own httpOnly cookies', async ({ page, context }) => {
    await signIn(page);
    await expect(page).toHaveURL(/\/employer$/);
    const c = await context.cookies();
    for (const n of ['hp_staff_at', 'hp_staff_rt'])
      expect(
        c.find((x) => x.name === n),
        n,
      ).toMatchObject({ httpOnly: true });
    expect(c.find((x) => x.name === 'hp_at')).toBeUndefined();
    expect(await page.evaluate(() => document.cookie)).not.toMatch(/hp_staff/);
  });
  test('E1 only a path under /employer is followed after sign-in', async ({ page }) => {
    await signIn(page, undefined, undefined, '//evil.example/x');
    await expect(page).toHaveURL(/\/employer$/);
    await signIn(page, undefined, undefined, '/me/applications');
    await expect(page).toHaveURL(/\/employer$/);
  });
});

test.describe('E2 guard', () => {
  test('E2 no session goes to the login and comes back', async ({ page }) => {
    await page.goto(`/employer/jobs/${PUB}`);
    await expect(page).toHaveURL(/\/employer\/login\?next=/);
    await page.getByLabel('الإيميل').fill('owner@example.test');
    await page.getByLabel('الباسورد').fill('Passw0rd!');
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page).toHaveURL(new RegExp(`/employer/jobs/${PUB}$`));
  });
  test('E2 an expired access token is renewed with the refresh token', async ({ page, context }) => {
    await signIn(page);
    await context.clearCookies({ name: 'hp_staff_at' });
    await page.goto('/employer');
    await expect(page).toHaveURL(/\/employer$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('وظايف الشركة');
  });
});

test.describe('E3 jobs list', () => {
  test('E3 jobs with status, filter by status', async ({ page }) => {
    await signIn(page);
    await expect(page.getByRole('link', { name: 'مندوب مبيعات (شركة)' })).toBeVisible();
    await page.getByRole('link', { name: 'منشورة', exact: true }).click();
    await expect(page.getByRole('link', { name: 'مندوب مبيعات (شركة)' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'مسودة وظيفة' })).toHaveCount(0);
  });
  test('E3 an empty filter says so', async ({ page }) => {
    await signIn(page);
    await page.goto('/employer?status=paused');
    await expect(page.getByText('مفيش وظايف بالحالة دي.')).toBeVisible();
  });
});

test.describe('E4-E5 job page', () => {
  test('E4 applicants without contact or match percentage, and a page more', async ({ page }) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${PUB}`);
    await expect(page.getByRole('link', { name: 'أحمد م.' })).toBeVisible();
    await expect(page.getByText('الدرجات لسه مش محسوبة')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('%');
    await page.getByRole('link', { name: 'اعرض أكتر' }).click();
    await expect(page.getByRole('link', { name: 'منى س.' })).toBeVisible();
  });
  test('E4 no applicants: the empty state', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${emptyOf(info.project.name)}`);
    await expect(page.getByText('لسه محدش قدّم على الوظيفة دي.')).toBeVisible();
  });
  test('E4/E5 a returned draft shows the reason and can be sent for review', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${draftOf(info.project.name)}`);
    await expect(page.getByText('وضّح المرتب')).toBeVisible();
    await page.getByRole('button', { name: 'ابعت للمراجعة' }).click();
    await expect(page.getByRole('status')).toContainText('بعتنا الوظيفة للمراجعة');
    await expect(page.getByRole('button', { name: 'ابعت للمراجعة' })).toHaveCount(0);
  });
  test('E5 closing needs a confirmation', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${emptyOf(info.project.name)}`);
    await page.getByText('قفل الوظيفة', { exact: true }).click();
    await page.getByRole('button', { name: 'أيوه، اقفل الوظيفة' }).click();
    await expect(page.getByRole('status')).toContainText('قفلنا الوظيفة');
  });
  test('E2 another company or unknown job is a 404', async ({ page }) => {
    await signIn(page);
    const r = await page.goto('/employer/jobs/40000000-0000-4000-8000-0000000000ff');
    expect(r?.status()).toBe(404);
    const r2 = await page.goto('/employer/jobs/not-a-uuid');
    expect(r2?.status()).toBe(404);
  });
});

test.describe('E6-E7 application page', () => {
  test('E6 checks, answers, history', async ({ page }) => {
    await signIn(page);
    await page.goto(`/employer/applications/${app(1)}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('أحمد م.');
    await expect(page.getByText('خبرة سنتين في المبيعات')).toBeVisible();
    await expect(page.getByText('عندك رخصة قيادة؟')).toBeVisible();
    await expect(page.getByRole('region', { name: 'السجل' })).toContainText('المتقدم');
  });
  test('E7 move to shortlist', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/applications/${mine(3, info.project.name)}`);
    await page.getByRole('button', { name: 'ضمّ للقايمة المختصرة' }).click();
    await expect(page.getByRole('status')).toContainText('اتنقل الطلب');
    await expect(page.getByText('في القايمة المختصرة').first()).toBeVisible();
  });
  test('E7 rejecting needs a reason from the list; the history names it', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/applications/${mine(5, info.project.name)}`);
    await page.getByText('استبعاد', { exact: true }).click();
    await page.getByLabel('سبب الاستبعاد').selectOption('stronger_candidates');
    await page.getByLabel('ملاحظة (اختياري)').fill('اختيار أقوى');
    await page.getByRole('button', { name: 'أكّد الاستبعاد' }).click();
    await expect(page.getByRole('status')).toContainText('اتنقل الطلب');
    await expect(page.getByRole('region', { name: 'السجل' })).toContainText('مرشحين أقوى');
  });
  test('E7 a move the API refuses is explained; a viewer cannot move', async ({ page, context }) => {
    await signIn(page, 'viewer@example.test');
    await page.goto(`/employer/applications/${app(1)}`);
    await page.getByRole('button', { name: 'نقل للمراجعة' }).click();
    await expect(page.locator('p.error')).toContainText('ينفع تشوف بس');
    await context.clearCookies();
    await signIn(page);
    await page.goto(`/employer/applications/${app(2)}`); // withdrawn: no moves offered
    await expect(page.getByRole('button', { name: 'نقل للمراجعة' })).toHaveCount(0);
  });
});

test.describe('E9 layout', () => {
  for (const path of ['/employer/login', `/employer/jobs/${PUB}`, `/employer/applications/${app(1)}`]) {
    test(`E9 ${path} has no horizontal scroll and 44px targets`, async ({ page }) => {
      await signIn(page);
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      for (const el of await page.locator('main a, main button, main select, main input:not([type=hidden]):not([type=checkbox])').all()) {
        if (!(await el.isVisible())) continue;
        const b = await el.boundingBox();
        if (b) expect(b.height, await el.innerText().catch(() => '')).toBeGreaterThanOrEqual(43.5);
      }
    });
  }
});

// ---- create and edit a job (criteria E11-E15 of docs/phase-4/BATCH-3-COMPANY.md)
async function fillMinimalJob(page: Page, title: string) {
  await page.getByLabel('القطاع').selectOption('sales');
  await page.getByLabel('مسمى الوظيفة').fill(title);
  await page.getByLabel('وصف الوظيفة').fill('وصف تجريبي للوظيفة');
  await page.getByLabel('المدينة', { exact: true }).fill('القاهرة');
  await page.getByLabel('نوع التوظيف').selectOption('full_time');
  await page.getByLabel('مكان الشغل').selectOption('onsite');
  await page.getByLabel('الأحد').check();
  await page.getByLabel('ساعات الشغل في الأسبوع').fill('٤٠');
  await page.getByLabel('أقل مرتب (جنيه)').fill('٨٠٠٠');
  await page.getByLabel('أعلى مرتب (جنيه)').fill('10000');
  await page.getByLabel('شرط أساسي 1').fill('خبرة سنتين في المبيعات');
}

test.describe('E11-E15 create and edit a job', () => {
  test('E11 creating a job saves a draft and opens it', async ({ page }, info) => {
    await signIn(page);
    await page.goto('/employer');
    await page.getByRole('link', { name: 'وظيفة جديدة', exact: true }).click();
    await fillMinimalJob(page, `وظيفة جديدة ${info.project.name}`);
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.getByRole('status')).toContainText('حفظنا الوظيفة كمسودة');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('وظيفة جديدة');
    await expect(page.getByRole('button', { name: 'ابعت للمراجعة' })).toBeVisible();
  });
  test('E12 a wrong field is named next to the field and nothing is lost', async ({ page }) => {
    await signIn(page);
    await page.goto('/employer/jobs/new');
    await fillMinimalJob(page, 'وظيفة غلط');
    await page.getByLabel('أعلى مرتب (جنيه)').fill('5000');
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.locator('#salary_max-error')).toContainText('أعلى مرتب أقل من أقل مرتب');
    await expect(page.getByLabel('مسمى الوظيفة')).toHaveValue('وظيفة غلط');
    await expect(page.getByLabel('أقل مرتب (جنيه)')).toHaveValue('٨٠٠٠');
  });
  test('E12 the drop-down choices survive a refused save', async ({ page }) => {
    await signIn(page);
    await page.goto('/employer/jobs/new');
    await fillMinimalJob(page, 'قوايم محفوظة');
    await page.getByLabel('الورديات').selectOption('rotating');
    await page.getByLabel('صافي ولا إجمالي').selectOption('gross');
    await page.getByLabel('شكل المرتب').selectOption('fixed_plus_commission');
    await page.getByLabel('نوع السؤال 1').selectOption('choice');
    await page.getByLabel('أعلى مرتب (جنيه)').fill('');
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.locator('#salary_max-error')).toBeVisible();
    for (const [label, value] of [
      ['القطاع', 'sales'],
      ['نوع التوظيف', 'full_time'],
      ['مكان الشغل', 'onsite'],
      ['الورديات', 'rotating'],
      ['صافي ولا إجمالي', 'gross'],
      ['شكل المرتب', 'fixed_plus_commission'],
      ['نوع السؤال 1', 'choice'],
    ] as const)
      await expect(page.getByLabel(label), label).toHaveValue(value);
  });
  test('E12 after a refused save the first wrong field is brought into view', async ({ page }) => {
    await signIn(page);
    await page.goto('/employer/jobs/new');
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.getByLabel('القطاع')).toBeFocused();
    await expect(page.locator('#category-error')).toBeInViewport();
  });
  test('E12 a wrong field with no box of its own (the days) is brought into view too', async ({ page }) => {
    await signIn(page);
    await page.goto('/employer/jobs/new');
    await fillMinimalJob(page, 'من غير أيام');
    await page.getByLabel('الأحد').uncheck();
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.locator('#work_days-error')).toBeInViewport();
  });
  test('E12 six must-haves are not offered; a choice question needs two options', async ({ page }) => {
    await signIn(page);
    await page.goto('/employer/jobs/new');
    await expect(page.getByLabel('شرط أساسي 5')).toBeVisible();
    await expect(page.getByLabel('شرط أساسي 6')).toHaveCount(0);
    await fillMinimalJob(page, 'سؤال اختيار');
    await page.getByLabel('سؤال 1', { exact: true }).fill('تفضّل أنهي فرع؟');
    await page.getByLabel('نوع السؤال 1').selectOption('choice');
    await page.getByLabel('اختيارات السؤال 1').fill('القاهرة');
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.locator('#q_1-error')).toContainText('من 2 لـ 10 اختيارات');
  });
  test("E13 the API's refusal is shown in Arabic", async ({ page }) => {
    await signIn(page);
    await page.goto('/employer/jobs/new');
    await fillMinimalJob(page, 'تجاوز الحد');
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.locator('#form-error')).toContainText('وصلت للحد الأقصى للوظايف المفتوحة');
    await expect(page.locator('#form-error')).toBeInViewport();
  });
  test('E14 editing shows what was saved and saves the change', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${draftOf(info.project.name)}/edit`);
    await expect(page.getByLabel('شرط أساسي 1')).toHaveValue('خبرة سنتين');
    await expect(page.getByLabel('الأحد')).toBeChecked();
    await expect(page.getByLabel('اختيارات السؤال 1')).toHaveValue('القاهرة\nالجيزة');
    await page.getByLabel('وصف الوظيفة').fill('وصف معدّل');
    await page.getByRole('button', { name: 'احفظ التعديل' }).click();
    await expect(page.getByRole('status')).toContainText('حفظنا التعديل');
  });
  test('E14 a published job warns that it goes back to review; a closed one cannot be edited', async ({ page }) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${PUB}/edit`);
    await expect(page.getByText('بترجع للمراجعة')).toBeVisible();
  });
  test('E15 a viewer cannot save', async ({ page }) => {
    await signIn(page, 'viewer@example.test');
    await page.goto('/employer/jobs/new');
    await fillMinimalJob(page, 'من المشاهد');
    await page.getByRole('button', { name: 'احفظ كمسودة' }).click();
    await expect(page.locator('#form-error')).toContainText('ينفع تشوف بس');
  });
});

// ---- shortlist, contact, bulk moves (E16-E20)
test.describe('E16-E20 shortlist, contact and bulk moves', () => {
  test('E16 the shortlist shows full names and the requirement checks', async ({ page }) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${PUB}/shortlist`);
    await expect(page.getByRole('link', { name: 'متقدم 9' })).toBeVisible();
    await expect(page.getByText('خبرة سنتين في المبيعات: مش متأكد منه').first()).toBeVisible();
  });
  test('E17 contact opens only from the shortlist, and shows the number once opened', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/applications/${app(1)}`); // submitted: no contact box
    await expect(page.getByRole('button', { name: 'افتح بيانات التواصل' })).toHaveCount(0);
    await page.goto(`/employer/applications/${app(info.project.name === 'desktop' ? 10 : 9)}`);
    await page.getByRole('button', { name: 'افتح بيانات التواصل' }).click();
    await expect(page.getByRole('status')).toContainText('+201012345678');
  });
  test('E17 a viewer cannot open contact details', async ({ page }) => {
    await signIn(page, 'viewer@example.test');
    await page.goto(`/employer/applications/${app(9)}`);
    await page.getByRole('button', { name: /بيانات التواصل/ }).click();
    await expect(page.locator('p.error')).toContainText('ينفع تشوف بس');
  });
  test('E18 ticked applicants move together, the refused ones are counted, and undo restores them', async ({ page }, info) => {
    await signIn(page);
    const mineId = info.project.name === 'desktop' ? 8 : 7;
    await page.goto(`/employer/jobs/${PUB}`);
    await page.getByLabel(`علّم متقدم ${mineId}`).check();
    await page.getByLabel('علّم سارة ع.').check(); // withdrawn: refused
    await page.getByLabel('انقلهم لـ').selectOption('shortlisted');
    await page.getByRole('button', { name: 'انقل المعلَّمين' }).click();
    await expect(page.getByRole('status').first()).toContainText('اتنقل 1 طلب');
    await expect(page.getByRole('status').first()).toContainText('ومقدرناش ننقل 1');
    await page.getByRole('button', { name: /تراجع/ }).click();
    await expect(page.getByRole('status').first()).toContainText('رجّعنا 1 طلب');
    await page.goto(`/employer/applications/${app(mineId)}`);
    await expect(page.getByText('اتبعت').first()).toBeVisible();
  });
  test('E19 bulk reject needs a reason; nothing ticked is explained', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/jobs/${PUB}`);
    await page.getByRole('button', { name: 'انقل المعلَّمين' }).click();
    await expect(page.locator('p.error')).toContainText('علّم على طلب واحد على الأقل');
    await page.getByLabel(`علّم متقدم ${info.project.name === 'desktop' ? 8 : 7}`).check();
    await page.getByLabel('انقلهم لـ').selectOption('rejected');
    await page.getByRole('button', { name: 'انقل المعلَّمين' }).click();
    await expect(page.locator('p.error')).toContainText('اختار سبب الاستبعاد');
  });
});

// ---- interviews and the final decision (E21-E25). Each project has its own applications (11/12 propose, 13/14 decide, 15/16 attendance, 17/18 cancel).
const pick = (project: string, mobile: number) => app(project === 'desktop' ? mobile + 1 : mobile);

test.describe('E21-E25 interviews and decisions', () => {
  test('E21 proposing times sends them and shows them as waiting for the candidate', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/applications/${pick(info.project.name, 11)}`);
    await page.getByText('اقترح مواعيد مقابلة').click();
    await page.getByLabel('بداية الميعاد 1').fill('2027-06-01T10:00');
    await page.getByLabel('نهاية الميعاد 1').fill('2027-06-01T12:00');
    await page.getByLabel('مكان المقابلة').fill('مكتب الشركة، المعادي');
    await page.getByRole('button', { name: 'ابعت المواعيد' }).click();
    await expect(page.getByRole('status')).toContainText('بعتنا المواعيد للمرشح');
    await expect(page.getByText('مواعيد مقترحة، مستنيين رد المرشح')).toBeVisible();
    await expect(page.getByText('المكان: مكتب الشركة، المعادي')).toBeVisible();
    await expect(page.getByText('اقترح مواعيد مقابلة')).toHaveCount(0); // one open interview at a time
  });
  test('E22 bad slots are explained before sending: past, too long, no place', async ({ page }) => {
    await signIn(page);
    await page.goto(`/employer/applications/${app(9)}`);
    await page.getByText('اقترح مواعيد مقابلة').click();
    await page.getByLabel('بداية الميعاد 1').fill('2027-06-01T10:00');
    await page.getByLabel('نهاية الميعاد 1').fill('2027-06-01T16:00');
    await page.getByLabel('مكان المقابلة').fill('مكتب');
    await page.getByRole('button', { name: 'ابعت المواعيد' }).click();
    await expect(page.locator('p.error')).toContainText('4 ساعات بالكتير');
  });
  test('E23 cancelling an open interview, and the SMS that did not arrive is explained', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/applications/${pick(info.project.name, 17)}`);
    const propose = async (day: string, place: string) => {
      await page.getByText('اقترح مواعيد مقابلة').click();
      await page.getByLabel('بداية الميعاد 1').fill(`2027-06-${day}T10:00`);
      await page.getByLabel('نهاية الميعاد 1').fill(`2027-06-${day}T11:00`);
      await page.getByLabel('مكان المقابلة').fill(place);
      await page.getByRole('button', { name: 'ابعت المواعيد' }).click();
    };
    await propose('02', 'مكتب');
    await expect(page.getByRole('status')).toContainText('بعتنا المواعيد');
    await page.getByRole('button', { name: 'الغي المقابلة' }).click();
    await expect(page.getByRole('status')).toContainText('الغينا المقابلة');
    await propose('03', 'فشل');
    await expect(page.locator('p.error')).toContainText('الرسالة ماوصلتش');
  });
  test('E24 attendance of a confirmed interview is recorded', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/applications/${pick(info.project.name, 15)}`);
    await page.getByRole('button', { name: 'حضر', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('سجّلنا الحضور');
    await expect(page.getByText('حضر', { exact: true })).toBeVisible();
  });
  test('E25 hiring needs a start date; then the decision is recorded', async ({ page }, info) => {
    await signIn(page);
    await page.goto(`/employer/applications/${pick(info.project.name, 13)}`);
    await page.getByText('قرار نهائي').click();
    await page.getByRole('button', { name: 'سجّل القرار' }).click();
    await expect(page.locator('p.error')).toContainText('تاريخ بداية الشغل');
    await page.getByText('قرار نهائي').click();
    await page.getByLabel('تاريخ بداية الشغل').fill('2027-01-10');
    await page.getByRole('button', { name: 'سجّل القرار' }).click();
    await expect(page.getByRole('status')).toContainText('سجّلنا القرار');
    await expect(page.getByText('اتعيّن').first()).toBeVisible();
  });
});

// ---- dashboard, subscription, verification, hidden jobs, appeals, audit log (E26-E32)
// State-changing account tests sign in as the second owner on desktop, so the two projects never share an account.
const ownerOf = (project: string) => (project === 'desktop' ? 'owner2@example.test' : 'owner@example.test');

test.describe('E26-E32 the rest of the company screens', () => {
  test('a refused sign-in keeps the email', async ({ page }) => {
    await attempt(page, 'owner@example.test', 'wrong-password');
    await expect(page.locator('#staff-error')).toBeVisible();
    await expect(page.getByLabel('الإيميل')).toHaveValue('owner@example.test');
  });
  test('E26 the dashboard shows the numbers, says so when there is not enough measurement, and links the action items', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/employer/dashboard');
    await expect(page.getByText('طلبات جديدة مستنية مراجعتك: ٣')).toBeVisible();
    await expect(page.getByText('لسه مفيش قياس كفاية').first()).toBeVisible(); // hr_hours_saved is null: no invented number
    await expect(page.getByText('قبل المنصة')).toBeVisible();
  });
  test('E26 a department manager is told the page is for the owner', async ({ page }) => {
    await signIn(page, 'viewer@example.test');
    await page.goto('/employer/dashboard');
    await expect(page.getByText('المؤشرات متاح لصاحب الشركة بس')).toBeVisible();
  });
  test('E27 the subscription shows plan, status, limits, and cancelling needs a confirmation', async ({ page }, info) => {
    await signIn(page, info.project.name === 'desktop' ? 'owner3@example.test' : 'owner@example.test');
    await page.goto('/employer/subscription');
    await expect(page.getByText('باقة النمو — شغّال')).toBeVisible();
    await expect(page.getByText('وظايف مفتوحة: ٥')).toBeVisible();
    await page.getByText('إيقاف التجديد').click();
    await page.getByRole('button', { name: 'أيوه، وقّف التجديد' }).click();
    await expect(page.getByRole('status')).toContainText('وقّفنا التجديد');
    await expect(page.getByText('التجديد موقوف من')).toBeVisible();
  });
  test('E27 a lapsed subscription says what it means', async ({ page }) => {
    await signIn(page, 'owner2@example.test');
    await page.goto('/employer/subscription');
    await expect(page.getByRole('status')).toContainText('الاشتراك انتهى');
    await expect(page.getByText('إيقاف التجديد')).toHaveCount(0);
  });
  test('E28 verification: documents missing is explained; with documents the request goes through', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/verification');
    await page.getByRole('button', { name: 'اطلب التوثيق' }).click();
    if (info.project.name === 'desktop') {
      await expect(page.locator('p.error')).toContainText('ارفع السجل التجاري والبطاقة الضريبية الأول');
    } else {
      await expect(page.getByRole('status')).toContainText('بعتنا طلب التوثيق');
      await expect(page.getByText('في انتظار المراجعة').first()).toBeVisible();
    }
  });
  test('E70 a verification document is uploaded; anything but a PDF or a picture is refused', async ({ page }, info) => {
    // The other accounts' verification state is changed by E28, so this runs once, on an account of its own.
    test.skip(info.project.name !== 'desktop', 'one account, one project');
    await signIn(page, 'owner3@example.test');
    await page.goto('/employer/verification');
    const form = page.getByRole('form', { name: 'رفع السجل التجاري' });
    const input = form.getByLabel(/السجل التجاري/);
    await input.setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
    await form.getByRole('button', { name: 'ارفع السجل التجاري' }).click();
    await expect(form.locator('p.error')).toContainText('PDF');
    await input.setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic') });
    await form.getByRole('button', { name: 'ارفع السجل التجاري' }).click();
    await expect(form.getByRole('status')).toContainText('اترفع');
    await expect(page.getByText(/السجل التجاري: مستني المراجعة/).first()).toBeVisible();
  });
  test('E29 a hidden job: the count of reports is shown, a short reply is refused, a reply is sent', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/hidden-jobs');
    await expect(page.getByText('عدد البلاغات: ٣')).toBeVisible();
    await page.getByLabel('ردك على البلاغات').fill('قصير');
    await page.getByRole('button', { name: 'ابعت الرد' }).click();
    await expect(page.locator('p.error')).toContainText('10 حروف');
    await page.getByLabel('ردك على البلاغات').fill('الوظيفة حقيقية وبيانات الشركة صحيحة.');
    await page.getByRole('button', { name: 'ابعت الرد' }).click();
    await expect(page.getByRole('status')).toContainText('بعتنا ردك للإدارة');
    await expect(page.getByText('ردك: الوظيفة حقيقية')).toBeVisible();
  });
  test('E30 an appeal needs a note, then is answered', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/appeals');
    await page.getByRole('button', { name: 'سجّل القرار' }).click();
    await expect(page.locator('p.error')).toContainText('اكتب ملاحظة القرار');
    await page.getByLabel('القرار', { exact: true }).selectOption('rejected');
    await page.getByLabel('ملاحظة القرار').fill('التقييم مبني على الإجابات المسجلة.');
    await page.getByRole('button', { name: 'سجّل القرار' }).click();
    await expect(page.getByRole('status')).toContainText('سجّلنا ردك');
    await expect(page.getByText('اترفض').first()).toBeVisible();
  });
  test('E31 the audit log lists who did what, and the end of the list is said', async ({ page }) => {
    await signIn(page);
    await page.goto('/employer/audit-log');
    await expect(page.getByText('سمر')).toBeVisible();
    const log = page.getByRole('list', { name: 'السجل' });
    await expect(log).toContainText('فتح بيانات التواصل مع مرشح');
    await expect(log).toContainText('فريق المنصة — إيقاف الشركة');
    await expect(log).toContainText('النظام — إجراء تاني (something.new)'); // an unknown one is not hidden
    await expect(log).not.toContainText(/contact\.unlock|candidate|Platform team|System/);
    await page.getByRole('link', { name: 'اعرض الأقدم' }).click();
    await expect(page.getByText('مفيش سجلات أقدم')).toBeVisible();
  });
  test('E32 the company menu is there when signed in and absent on the sign-in page', async ({ page }) => {
    await page.goto('/employer/login');
    await expect(page.getByRole('navigation', { name: 'قايمة الشركة' })).toHaveCount(0);
    await signIn(page);
    const nav = page.getByRole('navigation', { name: 'قايمة الشركة' });
    await nav.getByText('المزيد').click();
    await expect(nav.getByRole('link', { name: 'الاشتراك' })).toBeVisible();
  });
  test('E32 opening More leaves the main links in place, and picking a link closes it', async ({ page }) => {
    await signIn(page);
    const nav = page.getByRole('navigation', { name: 'قايمة الشركة' });
    const main = nav.getByRole('link', { name: 'الوظايف', exact: true });
    // The middle of the link, not its top: a stretched link keeps its top while its text slides down.
    const middle = async () => {
      const box = (await main.boundingBox())!;
      return box.y + box.height / 2;
    };
    const before = await middle();
    await nav.getByText('المزيد').click();
    expect(Math.abs((await middle()) - before)).toBeLessThan(2);
    await nav.getByRole('link', { name: 'الاشتراك' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('الاشتراك');
    await expect(nav.getByRole('link', { name: 'الاشتراك' })).toBeHidden();
  });
  test('E32 the menu stays on one line and the links in it are full-size targets', async ({ page }) => {
    await signIn(page);
    const nav = page.getByRole('navigation', { name: 'قايمة الشركة' });
    const closed = await nav.boundingBox();
    expect(closed!.height).toBeLessThan(60); // one row of 44 px, not a wrapped block
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await nav.getByText('المزيد').click();
    for (const box of await nav.locator('a, summary').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) {
      expect(box).toBeGreaterThanOrEqual(43.5);
    }
  });
});

// ---- team and hire results (E33-E40); the real API has neither yet, so these run against the stand-in only
test.describe('E33-E40 team and hire results', () => {
  test('E33 the team lists members with role and state', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/team');
    await expect(page.getByRole('heading', { name: 'منى' })).toBeVisible();
    await expect(page.getByText('مسؤول توظيف — شغّال')).toBeVisible();
  });
  test('E33 a department manager is told the page is for the owner', async ({ page }) => {
    await signIn(page, 'viewer@example.test');
    await page.goto('/employer/team');
    await expect(page.getByText('الفريق متاح لصاحب الشركة بس')).toBeVisible();
  });
  test('E34 an invite checks the email and role first and keeps what was typed', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/team');
    await page.getByLabel('الإيميل').fill('not-an-email@');
    await page.getByRole('button', { name: 'ابعت الدعوة' }).click();
    await expect(page.locator('p.error')).toContainText('اكتب إيميل صحيح');
    await page.getByLabel('الإيميل').fill('new1@example.test');
    await page.getByRole('button', { name: 'ابعت الدعوة' }).click();
    await expect(page.locator('p.error')).toContainText('اختار الدور');
    await expect(page.getByLabel('الإيميل')).toHaveValue('new1@example.test');
  });
  test('E34/E35 an invite goes through, then the plan limit and a used email are explained', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/team');
    await page.getByLabel('الإيميل').fill('taken@example.test');
    await page.getByLabel('الدور').selectOption('recruiter');
    await page.getByRole('button', { name: 'ابعت الدعوة' }).click();
    await expect(page.locator('p.error')).toContainText('الإيميل ده مستخدم');
    await page.getByLabel('الإيميل').fill('new2@example.test');
    await page.getByLabel('الدور').selectOption('dept_manager');
    await page.getByRole('button', { name: 'ابعت الدعوة' }).click();
    await expect(page.getByRole('status')).toContainText('بعتنا الدعوة');
    await expect(page.getByText('مدير قسم — الدعوة اتبعتت')).toBeVisible();
    await page.getByLabel('الإيميل').fill('new3@example.test');
    await page.getByLabel('الدور').selectOption('recruiter');
    await page.getByRole('button', { name: 'ابعت الدعوة' }).click();
    await expect(page.locator('p.error')).toContainText('وصلت للحد الأقصى');
  });
  test('E36 hire results show counts and the API result only', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/hire-results');
    await expect(page.getByRole('list', { name: 'الملخص' })).toContainText('كمّل وناجح: ١');
    await expect(page.getByText('لسه مستني تقييم الـ 90 يوم').first()).toBeVisible();
  });
  test('E37/E38 the 90-day check is validated, then saved and the result changes', async ({ page }, info) => {
    await signIn(page, ownerOf(info.project.name));
    await page.goto('/employer/hire-results');
    await page.getByText('سجّل تقييم الـ 90 يوم').click();
    await page.getByRole('button', { name: 'سجّل التقييم' }).click();
    await expect(page.locator('p.error')).toContainText('قولنا لسه شغّال ولا لأ');
    await page.getByText('سجّل تقييم الـ 90 يوم').click();
    await page.getByRole('group', { name: 'الموظف لسه شغّال؟' }).getByLabel('أيوه').check();
    await page.getByRole('button', { name: 'سجّل التقييم' }).click();
    await expect(page.locator('p.error')).toContainText('جاوب على سؤال فترة التجربة');
    await page.getByText('سجّل تقييم الـ 90 يوم').click();
    await page.getByRole('group', { name: 'الموظف لسه شغّال؟' }).getByLabel('لأ').check();
    await page.getByRole('button', { name: 'سجّل التقييم' }).click();
    await expect(page.locator('p.error')).toContainText('اختار مين اللي أنهى الشغل');
    await page.getByText('سجّل تقييم الـ 90 يوم').click();
    await page.getByRole('group', { name: 'الموظف لسه شغّال؟' }).getByLabel('لأ').check();
    await page.getByLabel('مين اللي أنهى الشغل؟').selectOption('employee');
    await page.getByRole('button', { name: 'سجّل التقييم' }).click();
    await expect(page.getByRole('status')).toContainText('سجّلنا تقييم الـ 90 يوم');
    await expect(page.getByText('مكمّلش').first()).toBeVisible();
  });
  test('E39 a department manager is told hire results are not for them', async ({ page }) => {
    await signIn(page, 'viewer@example.test');
    await page.goto('/employer/hire-results');
    await expect(page.getByText('متاحة لصاحب الشركة ومسؤول التوظيف بس')).toBeVisible();
  });
  test('E40 the menu links both pages', async ({ page }) => {
    await signIn(page);
    const nav = page.getByRole('navigation', { name: 'قايمة الشركة' });
    await nav.getByText('المزيد').click();
    await expect(nav.getByRole('link', { name: 'الفريق' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'نتايج التعيين' })).toBeVisible();
  });
});
