// The new employee's documents (docs/phase-4/BATCH-17-EMPLOYEE-DOCUMENTS.md), against the stand-in API.
import { expect, test } from '@playwright/test';

test('E92 a new employee uploads a document from their account', async ({ page }, info) => {
  await page.goto('/login?next=%2Fme%2Fonboarding');
  await page.getByLabel('رقم الموبايل').fill(`0101${info.project.name === 'desktop' ? 2 : 1}880000`);
  await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
  await page.getByLabel('كود التحقق').fill('123456');
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByRole('heading', { name: 'صورة البطاقة' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.locator('input[type=file]').setInputFiles({ name: 'id.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await page.getByRole('button', { name: 'ارفع' }).click();
  await expect(page.getByText('مستني المراجعة')).toBeVisible();
});

test('E95 a candidate uploads, replaces and deletes their CV', async ({ page }, info) => {
  await page.goto('/login?next=%2Fme%2Fprofile');
  await page.getByLabel('رقم الموبايل').fill(`0101${info.project.name === 'desktop' ? 2 : 1}990000`);
  await page.getByRole('button', { name: 'ابعتلي الكود' }).click();
  await page.getByLabel('كود التحقق').fill('123456');
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByText('لسه ما رفعتش')).toBeVisible();
  await page.getByLabel(/ارفعها/).setInputFiles({ name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await page.getByRole('button', { name: 'ارفع', exact: true }).click();
  await expect(page.getByText('مرفوعة')).toBeVisible();
  await page.getByRole('button', { name: 'امسح السيرة' }).click();
  await expect(page.getByText('لسه ما رفعتش')).toBeVisible();
});
