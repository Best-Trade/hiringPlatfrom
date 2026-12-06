// Smoke test for the web app: Arabic, right-to-left, self-hosted font, fits a 360 px phone, touch targets of 44 px,
// nothing loaded from another origin, and no match percentage shown to a candidate (rules G1-G4).
import { expect, test, type Page } from '@playwright/test';

const PAGES = ['/', '/jobs'] as const;

async function open(page: Page, path: string) {
  const foreign: string[] = [];
  const errors: string[] = [];
  const origin = new URL(test.info().project.use.baseURL ?? 'http://127.0.0.1:3100').origin;
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.origin !== origin && !['data:', 'blob:'].includes(u.protocol)) foreign.push(r.url());
  });
  page.on('response', (r) => r.status() >= 400 && r.request().isNavigationRequest() === false && errors.push(`${r.status()} ${r.url()}`));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const res = await page.goto(path, { waitUntil: 'networkidle' });
  expect(res?.status(), `${path} should load`).toBe(200);
  await page.evaluate(() => document.fonts.ready);
  return { foreign, errors };
}

for (const path of PAGES) {
  test.describe(path, () => {
    test('is Arabic and right-to-left', async ({ page }) => {
      await open(page, path);
      await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      expect(await page.evaluate(() => getComputedStyle(document.body).direction)).toBe('rtl');
      await expect(page.locator('main h1')).toBeVisible();
      // Text starts at the right edge: the heading's box ends near the right side of the viewport.
      const box = await page.locator('main h1').boundingBox();
      const vw = page.viewportSize()!.width;
      expect(box!.x + box!.width).toBeGreaterThan(vw * 0.6);
    });

    test('has no horizontal scroll at this viewport', async ({ page }) => {
      await open(page, path);
      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(scroll).toBeLessThanOrEqual(client);
    });

    test('uses the self-hosted Arabic font and loads nothing from another origin', async ({ page }) => {
      const { foreign, errors } = await open(page, path);
      expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('IBM Plex Sans Arabic');
      expect(await page.evaluate(() => document.fonts.check('16px "IBM Plex Sans Arabic"', 'مرحبا'))).toBe(true);
      const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
      expect(loaded.some((f) => f.includes('IBM Plex Sans Arabic'))).toBe(true);
      expect(foreign, `requests to other origins: ${foreign.join(', ')}`).toEqual([]);
      expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
    });

    test('every touch target is at least 44 x 44 px', async ({ page }) => {
      await open(page, path);
      const targets = page.locator('a[href], button, input, select, textarea, [role="button"]');
      const count = await targets.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        const box = await targets.nth(i).boundingBox();
        expect(box, `target ${i} has no box`).not.toBeNull();
        expect(box!.height, `target ${i} height`).toBeGreaterThanOrEqual(44);
        expect(box!.width, `target ${i} width`).toBeGreaterThanOrEqual(44);
      }
    });

    test('shows no match percentage (rule G4)', async ({ page }) => {
      await open(page, path);
      const text = await page.locator('body').innerText();
      expect(text).not.toMatch(/\d\s*[%٪]|[%٪]\s*\d|[٠-٩]\s*[%٪]/);
    });
  });
}

test('an unknown address is a clear 404 in Arabic, not a blank page', async ({ page }) => {
  const res = await page.goto('/no-such-page');
  expect(res?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});
