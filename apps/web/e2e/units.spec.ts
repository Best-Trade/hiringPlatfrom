// Pure logic with no browser: phone numbers, the "after sign-in" path, the label helpers.
import { expect, test } from '@playwright/test';
import { dateLabel, dateTimeLabel, slotLabel, workDaysLabel } from '../lib/labels';
import { isLinkToken } from '../lib/link-token';
import { maskPhone, toE164, toOtpCode } from '../lib/phone';
import { safeNext } from '../lib/safe-path';

test.describe('phone numbers', () => {
  test('Egyptian mobile numbers in the ways people type them', () => {
    for (const v of [
      '01012345678',
      '+201012345678',
      '00201012345678',
      '201012345678',
      '1012345678',
      '010 1234 5678',
      '010-1234-5678',
      '٠١٠١٢٣٤٥٦٧٨',
      '۰۱۰۱۲۳۴۵۶۷۸',
    ]) {
      expect(toE164(v), v).toBe('+201012345678');
    }
    for (const p of ['010', '011', '012', '015']) expect(toE164(`${p}12345678`)).toBe(`+20${p.slice(1)}12345678`);
  });
  test('anything else is refused', () => {
    for (const v of [
      '',
      '0101234567',
      '010123456789',
      '01312345678',
      '+966501234567',
      '0212345678',
      'abcdefghijk',
      '+20 1012345678 ; drop',
      '01012345678x',
    ])
      expect(toE164(v), v).toBeNull();
  });
  test('the SMS code is six digits in any digit script', () => {
    expect(toOtpCode('123456')).toBe('123456');
    expect(toOtpCode('١٢٣ ٤٥٦')).toBe('123456');
    for (const v of ['', '12345', '1234567', '12345a']) expect(toOtpCode(v), v).toBeNull();
  });
  test('the masked number hides the middle digits', () => {
    expect(maskPhone('+201012345678')).toBe('+20101••••678');
  });
});

test.describe('where to go after sign-in', () => {
  test('a path on this site is kept', () => {
    expect(safeNext('/jobs/abc/apply')).toBe('/jobs/abc/apply');
    expect(safeNext('/me/applications?applied=1')).toBe('/me/applications?applied=1');
  });
  test('another site, protocol tricks and control characters fall back', () => {
    for (const v of [
      '//evil.test',
      'https://evil.test',
      'javascript:alert(1)',
      '/\\evil.test',
      'jobs',
      '',
      undefined,
      null,
      '/a\nb',
      `/${'a'.repeat(400)}`,
    ]) {
      expect(safeNext(v as string | null | undefined), String(v)).toBe('/me/applications');
    }
    expect(safeNext(['/jobs', '//x'])).toBe('/jobs');
  });
});

test.describe('labels', () => {
  test('work days read in Arabic, Sunday first', () => {
    expect(workDaysLabel([4, 0, 1])).toBe('الأحد، الإثنين، الخميس');
  });
  test('dates use the Cairo calendar day', () => {
    expect(dateLabel('2026-12-05T22:30:00.000Z')).toContain('٦'); // already 6 December in Cairo (UTC+2)
    expect(dateLabel(null)).toBeNull();
  });
});

test.describe('SMS-link helpers', () => {
  test('a proposed time is shown in Cairo time with Arabic digits, winter and summer', () => {
    // 15:00 UTC is 17:00 in Cairo in December (UTC+2) and 18:00 in July (UTC+3); 2026-12-13 is a Sunday.
    const winter = slotLabel({ start: '2026-12-13T15:00:00Z', end: '2026-12-13T16:00:00Z' });
    expect(winter).toContain('الأحد');
    expect(winter).toMatch(/من\s*٥:٠٠\s*م\s*إلى\s*٦:٠٠\s*م/);
    expect(slotLabel({ start: '2026-07-13T15:00:00Z', end: '2026-07-13T16:00:00Z' })).toMatch(/من\s*٦:٠٠\s*م\s*إلى\s*٧:٠٠\s*م/);
    expect(winter).not.toMatch(/[0-9]/);
  });
  test('a date and time label, and nothing for a missing one', () => {
    expect(dateTimeLabel('2026-12-13T07:30:00Z')).toMatch(/٩:٣٠\s*ص/);
    expect(dateTimeLabel(null)).toBeNull();
  });
  test('only 43 characters of base64url can be a link token', () => {
    expect(isLinkToken('A'.repeat(43))).toBe(true);
    expect(isLinkToken('a-b_'.repeat(10) + 'abc')).toBe(true);
    for (const v of ['', 'A'.repeat(42), 'A'.repeat(44), 'A'.repeat(42) + '/', 'A'.repeat(42) + '.', '../'.padEnd(43, 'A'), ' '.repeat(43)])
      expect(isLinkToken(v), JSON.stringify(v)).toBe(false);
  });
});
