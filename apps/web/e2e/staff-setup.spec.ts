// A company employee sets a password from the one-time link, then signs in. Against the stand-in API (e2e/fake-api.mjs).
import { expect, test, type Page } from '@playwright/test';

const GOOD = 'a'.repeat(43);
const USED = 'u'.repeat(43);

async function fill(page: Page, password: string, again = password) {
  await page.getByLabel('الباسورد الجديد').fill(password);
  await page.getByLabel('اكتبه تاني').fill(again);
  await page.getByRole('button', { name: 'احفظ الباسورد' }).click();
}

test.describe('E41-E43 password setup link', () => {
  test('E41 the link sets the password and leads to sign-in', async ({ page }) => {
    await page.goto(`/staff/setup/${GOOD}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
    await fill(page, 'long-enough-1');
    await expect(page).toHaveURL(/\/employer\/login\?setup=1$/);
    await expect(page.getByRole('status')).toContainText('الباسورد اتعمل');
  });
  test('E42 a short or mistyped password is refused and nothing typed is lost', async ({ page }) => {
    await page.goto(`/staff/setup/${GOOD}`);
    await fill(page, 'short');
    await expect(page.locator('#setup-error')).toContainText('10 حروف');
    await expect(page.getByLabel('الباسورد الجديد')).toHaveValue('short');
    await fill(page, 'long-enough-1', 'long-enough-2');
    await expect(page.locator('#setup-error')).toContainText('مش زي بعض');
    await expect(page.getByLabel('اكتبه تاني')).toHaveValue('long-enough-2');
  });
  test('E43 a used or malformed link is explained', async ({ page }) => {
    await page.goto(`/staff/setup/${USED}`);
    await fill(page, 'long-enough-1');
    await expect(page.locator('#setup-error')).toContainText('مش شغال أو انتهى');
    await page.goto('/staff/setup/not-a-token');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('اللينك ده مش صحيح');
  });
});
