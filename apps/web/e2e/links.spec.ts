// The candidate's SMS pages (docs/phase-4/BATCH-4-CANDIDATE-LINKS.md), against the stand-in API (e2e/fake-api.mjs).
// The scenario of a link is the start of its token, so each test makes its own token and tests never share state.
import { expect, test, type Page } from '@playwright/test';

test.skip(Boolean(process.env.E2E_BASE_URL), 'uses the stand-in API');

const FAKE = `http://127.0.0.1:${process.env.E2E_FAKE_API_PORT ?? 3101}`;
const tok = (scn: string) => `${scn}_${Math.random().toString(36).slice(2, 12)}`.padEnd(43, 'A');
const received = async (page: Page, token: string) =>
  (await (await page.request.get(`${FAKE}/__test/links/${token}`)).json()) as {
    interview: Record<string, unknown>[];
    absence: Record<string, unknown>[];
  };

const DEAD_TITLE = 'اللينك ده انتهى أو مش صحيح';

test.describe('K: both link pages', () => {
  test('K1 a wrong, unknown or expired link is the same real 404 page, so tokens cannot be probed', async ({ page }) => {
    const bodies: string[] = [];
    for (const path of ['/i/short', `/i/${tok('dead')}`, '/i/' + 'x'.repeat(60)]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(DEAD_TITLE);
      bodies.push(await page.locator('main').innerText());
    }
    expect(new Set(bodies).size).toBe(1);
    for (const path of ['/a/short', `/a/${tok('absdead')}`]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(DEAD_TITLE);
    }
  });

  test('K2 no cookie, noindex, no referrer, not cacheable', async ({ page, context }) => {
    for (const path of [`/i/${tok('prop')}`, `/a/${tok('abs')}`]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      expect(res?.headers()['set-cookie'], 'no cookie is set').toBeUndefined();
      expect(res?.headers()['cache-control'] ?? '').toContain('no-store');
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
    }
    expect(await context.cookies()).toEqual([]);
  });

  test('K4 an API that cannot answer gives a message and a retry link, never a blank page', async ({ page }) => {
    for (const [path, name] of [
      [`/i/${tok('boom')}`, 'حاول تاني'],
      [`/a/${tok('boom')}`, 'حاول تاني'],
    ] as const) {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.locator('p', { hasText: 'مقدرناش' })).toBeVisible();
      await expect(page.getByRole('link', { name })).toHaveAttribute('href', path);
    }
  });
});

test.describe('interview page /i/{token}', () => {
  test('I1 shows the job, the company, the place and the status in Arabic', async ({ page }) => {
    await page.goto(`/i/${tok('prop')}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('مندوب مبيعات تجريبي');
    const main = page.locator('main');
    await expect(main).toContainText('شركة تجريبية');
    await expect(main).toContainText('شارع التحرير ١٢، الدقي، الجيزة');
    await expect(main).toContainText('مستني تأكيدك');
    await expect(main).toContainText('آخر ميعاد للتأكيد');
    // Cairo time and Arabic digits: the proposed times carry an Arabic-Indic hour
    await expect(page.locator('label.choice').first()).toContainText(/[٠-٩]:[٠-٩]{2}/);
  });

  test('I2 choosing nothing is refused on the page and sends nothing; a chosen time is confirmed', async ({ page }) => {
    const token = tok('prop');
    await page.goto(`/i/${token}`);
    await expect(page.locator('input[name="slot"]')).toHaveCount(3);
    await page.getByRole('button', { name: 'أكّد الميعاد' }).click();
    await expect(page.locator('p.error')).toHaveText('اختار ميعاد الأول.');
    expect((await received(page, token)).interview).toEqual([]);

    const label = (await page.locator('label.choice').nth(1).innerText()).trim();
    await page.locator('input[name="slot"]').nth(1).check();
    await page.getByRole('button', { name: 'أكّد الميعاد' }).click();
    await expect(page.locator('p.notice')).toContainText('الميعاد اتأكد');
    await expect(page.locator('p.status')).toHaveText('اتأكدت');
    await expect(page.locator('dl')).toContainText(label); // I3: the chosen time and the place
    await expect(page.locator('dl')).toContainText('شارع التحرير');
    await expect(page.locator('input[name="slot"]')).toHaveCount(0);
    expect((await received(page, token)).interview).toEqual([{ action: 'choose_slot', slot_index: 1 }]);
  });

  test('I2 a single proposed time is already selected', async ({ page }) => {
    await page.goto(`/i/${tok('one')}`);
    await expect(page.locator('input[name="slot"]')).toBeChecked();
    await page.getByRole('button', { name: 'أكّد الميعاد' }).click();
    await expect(page.locator('p.status')).toHaveText('اتأكدت');
  });

  test('I4 "the time does not suit me" tells the company, keeps the times, and offers it only once', async ({ page }) => {
    const token = tok('prop');
    await page.goto(`/i/${token}`);
    await page.getByText('الميعاد مش مناسب').click();
    await page.getByLabel('ميعاد يناسبك').fill('الخميس بعد الضهر');
    await page.getByRole('button', { name: 'ابعت للشركة' }).click();
    await expect(page.locator('p.notice')).toContainText('بلّغنا الشركة');
    await expect(page.locator('p.status')).toHaveText('طلبت ميعاد تاني');
    await expect(page.locator('input[name="slot"]')).toHaveCount(3);
    await expect(page.getByText('الميعاد مش مناسب', { exact: true })).toHaveCount(0); // the notice above contains the phrase, the button does not
    expect((await received(page, token)).interview).toEqual([{ action: 'request_reschedule', suggested_time: 'الخميس بعد الضهر' }]);
  });

  test('I4 a link already in "reschedule requested" still lets the candidate choose', async ({ page }) => {
    await page.goto(`/i/${tok('resc')}`);
    await expect(page.locator('p.status')).toHaveText('طلبت ميعاد تاني');
    await page.locator('input[name="slot"]').first().check();
    await page.getByRole('button', { name: 'أكّد الميعاد' }).click();
    await expect(page.locator('p.status')).toHaveText('اتأكدت');
  });

  test('I5 declining asks first, says so afterwards and leaves no buttons', async ({ page }) => {
    const token = tok('prop');
    await page.goto(`/i/${token}`);
    await page.getByText('مش هقدر أحضر').click();
    await expect(page.getByText('لو اعتذرت، الشركة هتتبلّغ')).toBeVisible();
    await page.getByLabel('السبب').fill('سفر');
    await page.getByRole('button', { name: 'أيوه، هعتذر' }).click();
    await expect(page.locator('p.notice')).toContainText('سجّلنا اعتذارك');
    await expect(page.locator('p.status')).toHaveText('إنت اعتذرت عن المقابلة');
    await expect(page.locator('main button')).toHaveCount(0);
    expect((await received(page, token)).interview).toEqual([{ action: 'cancel', reason: 'سفر' }]);
  });

  test('I6 a confirmed interview can be apologised for while the API says so', async ({ page }) => {
    const token = tok('conf');
    await page.goto(`/i/${token}`);
    await expect(page.locator('p.status')).toHaveText('اتأكدت');
    await expect(page.locator('dl')).toContainText('الميعاد المتأكد');
    await page.getByText('أعتذر عن المقابلة').click();
    await expect(page.getByText('مش بيأثر على حصة التقديم')).toBeVisible();
    await page.getByRole('button', { name: 'أيوه، أعتذر' }).click();
    await expect(page.locator('p.notice')).toContainText('سجّلنا اعتذارك');
    await expect(page.locator('p.status')).toHaveText('إنت اعتذرت عن المقابلة');
    expect((await received(page, token)).interview).toEqual([{ action: 'cancel', reason: null }]);
  });

  test('I6 close to the interview the apology window is closed: the page says to call the company', async ({ page }) => {
    await page.goto(`/i/${tok('late')}`);
    await expect(page.locator('p.status')).toHaveText('اتأكدت');
    await expect(page.getByText('الاعتذار من اللينك اتقفل')).toBeVisible();
    await expect(page.locator('main button')).toHaveCount(0);
  });

  test('I7 cancelled and attended interviews show the status and no buttons', async ({ page }) => {
    for (const [scn, status] of [
      ['cbc', 'الشركة لغت المقابلة'],
      ['att', 'المقابلة اتعملت'],
    ] as const) {
      await page.goto(`/i/${tok(scn)}`);
      await expect(page.locator('p.status')).toHaveText(status);
      await expect(page.locator('main button')).toHaveCount(0);
      await expect(page.locator('input[name="slot"]')).toHaveCount(0);
    }
  });

  test('I8 a deadline or time that has passed is explained, and the page stays usable', async ({ page }) => {
    for (const [scn, message] of [
      ['dlpass', 'آخر ميعاد للتأكيد عدّى.'],
      ['spass', 'الميعاد ده عدّى. اختار ميعاد تاني.'],
    ] as const) {
      await page.goto(`/i/${tok(scn)}`);
      await page.locator('input[name="slot"]').first().check();
      await page.getByRole('button', { name: 'أكّد الميعاد' }).click();
      await expect(page.locator('p.error')).toHaveText(message);
      await expect(page.locator('input[name="slot"]')).toHaveCount(3);
    }
  });

  test('I8 a page left open after the interview changed says it is not open any more', async ({ browser }) => {
    const token = tok('prop');
    const ctx = await browser.newContext();
    const first = await ctx.newPage();
    const second = await ctx.newPage();
    await first.goto(`/i/${token}`);
    await second.goto(`/i/${token}`);
    await first.locator('input[name="slot"]').first().check();
    await first.getByRole('button', { name: 'أكّد الميعاد' }).click();
    await expect(first.locator('p.status')).toHaveText('اتأكدت');
    await second.locator('input[name="slot"]').first().check();
    await second.getByRole('button', { name: 'أكّد الميعاد' }).click();
    await expect(second.locator('p.error')).toHaveText('المقابلة دي مابقتش مفتوحة للتعديل.');
    await expect(second.locator('p.status')).toHaveText('اتأكدت'); // and it shows the state as it is now
    await ctx.close();
  });
});

test.describe('absence page /a/{token}', () => {
  test('B1 shows the job, the interview date, the last day to answer and the quota reassurance', async ({ page }) => {
    await page.goto(`/a/${tok('abs')}`);
    const main = page.locator('main');
    await expect(main).toContainText('مندوب مبيعات تجريبي');
    await expect(main).toContainText('شركة تجريبية');
    await expect(main).toContainText('ميعاد المقابلة');
    await expect(main).toContainText('آخر ميعاد للرد');
    await expect(main).toContainText('مش هيأثر على حصة التقديم');
    await expect(page.locator('input[name="response"]')).toHaveCount(4);
  });

  test('B2 an answer is needed; a sent answer is saved once and the form goes', async ({ page }) => {
    const token = tok('abs');
    await page.goto(`/a/${token}`);
    await page.getByRole('button', { name: 'ابعت ردّي' }).click();
    await expect(page.locator('p.error')).toHaveText('اختار رد من القايمة.');
    expect((await received(page, token)).absence).toEqual([]);

    await page.getByLabel('حصلت لي ظرف طارئ').check();
    await page.getByLabel('ملاحظة').fill('حادثة في الطريق');
    await page.getByRole('button', { name: 'ابعت ردّي' }).click();
    await expect(page.locator('p.notice')).toContainText('ردّك اتسجّل');
    await expect(page.locator('input[name="response"]')).toHaveCount(0);
    await expect(page.locator('main button')).toHaveCount(0);
    expect((await received(page, token)).absence).toEqual([{ response: 'emergency', note: 'حادثة في الطريق' }]);
  });

  test('B3 opening the link after answering shows the saved state and no form', async ({ page }) => {
    await page.goto(`/a/${tok('absd')}`);
    await expect(page.locator('p.notice')).toContainText('ردّك اتسجّل');
    await expect(page.locator('input[name="response"]')).toHaveCount(0);
  });

  test('B4 after the window the page says the time to answer ended, with no form', async ({ page }) => {
    await page.goto(`/a/${tok('absc')}`);
    await expect(page.getByText('الوقت المتاح للرد خلص.')).toBeVisible();
    await expect(page.locator('input[name="response"]')).toHaveCount(0);
  });

  test('B5 an answer sent after the window closed, or after one already sent, is explained', async ({ page, browser }) => {
    await page.goto(`/a/${tok('absrace')}`);
    await page.getByLabel('سبب تاني').check();
    await page.getByRole('button', { name: 'ابعت ردّي' }).click();
    await expect(page.locator('p.error')).toHaveText('مهلة الرد خلصت.');

    const token = tok('abs');
    const ctx = await browser.newContext();
    const first = await ctx.newPage();
    const second = await ctx.newPage();
    await first.goto(`/a/${token}`);
    await second.goto(`/a/${token}`);
    await first.getByLabel('أنا حضرت المقابلة').check();
    await first.getByRole('button', { name: 'ابعت ردّي' }).click();
    await expect(first.locator('p.notice')).toContainText('ردّك اتسجّل');
    await second.getByLabel('سبب تاني').check();
    await second.getByRole('button', { name: 'ابعت ردّي' }).click();
    await expect(second.locator('p.error')).toHaveText('إنت رديت قبل كده.');
    await ctx.close();
  });
});
