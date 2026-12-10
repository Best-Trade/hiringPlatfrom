// The candidate's path, against the stand-in API (e2e/fake-api.mjs): sign in, read a job, apply, follow the application, withdraw.
// Each test uses its own phone number, so tests run in parallel without sharing state.
import { expect, test, type Page } from '@playwright/test';

const digits = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0');
// 11 digits starting 010. A suffix pins the last digits (8888 = already applied, 9999 = quota used up, 7777 = too many code requests).
function phone(suffix = ''): string {
  for (;;) {
    const n = `010${digits(8 - suffix.length)}${suffix}`;
    if (suffix || !/(9999|8888|7777)$/.test(n)) return n;
  }
}

async function signIn(page: Page, number: string, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByLabel('رقم الموبايل').fill(number);
  await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
  await page.getByLabel('كود التحقق').fill('123456');
  await page.getByRole('button', { name: 'دخول' }).click();
  // The session is set when the server answers: wait for it before a test reads or changes cookies.
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.describe('sign-in', () => {
  test('phone, code, then the page the visitor came for', async ({ page }) => {
    await signIn(page, phone(), '/jobs/synthetic-1/apply');
    await expect(page).toHaveURL(/\/jobs\/synthetic-1\/apply$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('مندوب مبيعات تجريبي');
  });

  test('the session is in httpOnly cookies that page scripts cannot read', async ({ page, context }) => {
    await signIn(page, phone());
    await expect(page).toHaveURL(/\/me\/applications$/);
    const cookies = await context.cookies();
    for (const name of ['hp_at', 'hp_rt'])
      expect(
        cookies.find((c) => c.name === name),
        name,
      ).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    expect(await page.evaluate(() => document.cookie)).not.toMatch(/hp_(at|rt)/);
    const html = await page.content();
    expect(html).not.toContain('at-+20');
  });

  test('a wrong code is explained and the number is kept for another try', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('رقم الموبايل').fill(phone());
    await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
    await page.getByLabel('كود التحقق').fill('000000');
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page.locator('p.error')).toContainText('الكود مش صح');
    await expect(page.getByLabel('كود التحقق')).toBeVisible();
  });

  test('a bad number is refused before anything is sent; too many requests shows the API message', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('رقم الموبايل').fill('12345');
    await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
    await expect(page.locator('p.error')).toContainText('رقم موبايل مصري');
    await expect(page.getByLabel('رقم الموبايل')).toHaveValue('12345'); // kept, to be corrected
    await page.getByLabel('رقم الموبايل').fill(phone('7777'));
    await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
    await expect(page.locator('p.error')).toContainText('طلبات كتير');
    await expect(page.getByLabel('رقم الموبايل')).toHaveValue(/7777$/);
  });

  test('"after sign-in" never leaves the site', async ({ page }) => {
    await signIn(page, phone(), '//evil.test/x');
    await expect(page).toHaveURL(/\/me\/applications$/);
    expect(new URL(page.url()).hostname).not.toContain('evil');
  });

  test('a page that needs sign-in sends a visitor to the login and back', async ({ page }) => {
    await page.goto('/me/applications');
    await expect(page).toHaveURL(/\/login\?next=%2Fme%2Fapplications$/);
  });

  test('an expired access token is renewed with the refresh token without asking again', async ({ page, context }) => {
    await signIn(page, phone());
    await context.clearCookies({ name: 'hp_at' });
    await page.goto('/me/applications');
    await expect(page).toHaveURL(/\/me\/applications$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('طلباتي');
    expect((await context.cookies()).some((c) => c.name === 'hp_at')).toBe(true);
  });

  test('a refresh token the API refuses ends the session', async ({ page, context }) => {
    await signIn(page, phone());
    await context.clearCookies({ name: 'hp_at' });
    await context.addCookies([{ name: 'hp_rt', value: 'garbage', url: new URL(page.url()).origin, httpOnly: true }]);
    await page.goto('/me/applications');
    await expect(page).toHaveURL(/\/login\?next=/);
    expect((await context.cookies()).some((c) => c.name === 'hp_rt')).toBe(false);
  });

  test('logout clears the session', async ({ page, context }) => {
    await signIn(page, phone());
    await page.getByRole('button', { name: 'خروج' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect((await context.cookies()).filter((c) => c.name.startsWith('hp_'))).toEqual([]);
  });
});

test.describe('job page', () => {
  test('shows the facts and never a match percentage (rule C1)', async ({ page }) => {
    await page.goto('/jobs/synthetic-1');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('مندوب مبيعات تجريبي');
    await expect(page.getByText('شركة تجريبية')).toBeVisible();
    await expect(page.getByText(/من .*٨٬?٠٠٠.* إلى .*١٠٬?٠٠٠/)).toBeVisible();
    await expect(page.getByText('الأحد، الإثنين، التلات، الأربع، الخميس')).toBeVisible();
    await expect(page.getByText('خلال ٣ يوم')).toBeVisible();
    // The API sent fit_hint {match_score: 87} on purpose. Nothing of it may reach the page.
    const body = await page.locator('body').innerText();
    expect(body).not.toMatch(/87|٨٧|%|٪|مناسبة ليك|خبرة مناسبة/);
    expect(await page.content()).not.toContain('match_score');
  });
  test('a closed job and an unknown job say so', async ({ page }) => {
    await page.goto('/jobs/closed-job');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('الوظيفة دي خلصت');
    const res = await page.goto('/jobs/does-not-exist');
    expect(res?.status()).toBe(404);
  });
  test('the list links to the job and the job to the apply form', async ({ page }) => {
    await page.goto('/jobs');
    await page.getByRole('link', { name: 'مندوب مبيعات تجريبي' }).click();
    await expect(page).toHaveURL(/\/jobs\/synthetic-1$/);
    await page.getByRole('link', { name: 'قدّم على الوظيفة' }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fjobs%2Fsynthetic-1%2Fapply$/);
  });
});

test.describe('apply', () => {
  test('consent is never pre-ticked and the application is not sent without it', async ({ page }) => {
    await signIn(page, phone(), '/jobs/synthetic-1/apply');
    await expect(page.getByLabel('أنا موافق على معالجة بياناتي لتقديم الطلب ده')).not.toBeChecked();
    await page.getByRole('button', { name: 'ابعت الطلب' }).click();
    await expect(page.locator('p.error')).toContainText('لازم توافق');
    await expect(page).toHaveURL(/\/apply$/);
  });

  test('a refused application keeps everything that was answered', async ({ page }) => {
    await signIn(page, phone(), '/jobs/synthetic-1/apply');
    const requirement = page.getByRole('group', { name: 'خبرة سنتين في المبيعات' }).getByLabel('لأ');
    const question = page.getByRole('group', { name: 'عندك رخصة قيادة؟' }).getByLabel('أيوه');
    const text = page.getByLabel('ليه عايز الوظيفة دي؟');
    await requirement.check();
    await question.check();
    await text.fill('عشان قريبة من البيت');
    await page.getByRole('button', { name: 'ابعت الطلب' }).click(); // consent forgotten
    await expect(page.locator('p.error')).toContainText('لازم توافق');
    await expect(requirement).toBeChecked();
    await expect(question).toBeChecked();
    await expect(text).toHaveValue('عشان قريبة من البيت');
  });

  test('missing answers are named and the questions are marked', async ({ page }) => {
    await signIn(page, phone(), '/jobs/synthetic-1/apply');
    await page.getByLabel('أنا موافق على معالجة بياناتي لتقديم الطلب ده').check();
    await page.getByRole('button', { name: 'ابعت الطلب' }).click();
    await expect(page.locator('p.error')).toContainText('لسه ما جاوبتش');
    await expect(page.locator('[aria-invalid="true"]')).toHaveCount(2); // the yes/no question and the requirement
  });

  test('answering "no" to a requirement does not block applying (C6); the application then shows in the list', async ({ page }) => {
    await signIn(page, phone(), '/jobs/synthetic-1/apply');
    await page.getByRole('group', { name: 'خبرة سنتين في المبيعات' }).getByLabel('لأ').check();
    await page.getByRole('group', { name: 'عندك رخصة قيادة؟' }).getByLabel('أيوه').check();
    await page.getByLabel('أنا موافق على معالجة بياناتي لتقديم الطلب ده').check();
    await page.getByRole('button', { name: 'ابعت الطلب' }).click();
    await expect(page).toHaveURL(/\/me\/applications\?applied=1$/);
    await expect(page.getByRole('status')).toContainText('الطلب اتبعت');
    await expect(page.getByRole('list', { name: 'طلباتك' }).getByText('مندوب مبيعات تجريبي')).toBeVisible();
    await expect(page.getByText('حصتك الأسبوعية: ١ من ٥')).toBeVisible();
  });

  test('already applied and quota used up are explained, with no form', async ({ page }) => {
    await signIn(page, phone('8888'), '/jobs/synthetic-1/apply');
    await expect(page.getByText('إنت قدّمت على الوظيفة دي قبل كده')).toBeVisible();
    await expect(page.getByRole('button', { name: 'ابعت الطلب' })).toHaveCount(0);
    await page.context().clearCookies();
    await signIn(page, phone('9999'), '/jobs/synthetic-2/apply');
    await expect(page.getByText(/خلّصت حصتك الأسبوعية/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'ابعت الطلب' })).toHaveCount(0);
  });
});

test.describe('my applications', () => {
  test('an empty list says what to do next', async ({ page }) => {
    await signIn(page, phone());
    await expect(page.getByText('لسه ما قدّمتش على أي وظيفة')).toBeVisible();
    await expect(page.getByRole('link', { name: 'شوف الوظايف' })).toBeVisible();
  });

  test('withdrawing asks first, warns that the quota does not come back, then updates the status', async ({ page }) => {
    await signIn(page, phone('8888'));
    await expect(page.getByText('اتبعت', { exact: true })).toBeVisible();
    await page.getByText('سحب الطلب', { exact: true }).click();
    await expect(page.getByText('الحصة مش هترجع')).toBeVisible();
    await page.getByRole('button', { name: 'أيوه، اسحب الطلب' }).click();
    await expect(page).toHaveURL(/withdrawn=1$/);
    await expect(page.getByText('سحبت الطلب', { exact: true })).toBeVisible();
    await expect(page.getByText('سحب الطلب', { exact: true })).toHaveCount(0);
  });
});
