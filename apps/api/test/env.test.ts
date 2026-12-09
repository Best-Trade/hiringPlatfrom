// Environment validation: the process refuses to start on a missing or malformed variable, and never prints a secret.
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadEnv } from '../src/config/env.js';

const SECRET = 's'.repeat(40);
const PEPPER = 'p'.repeat(40);
const valid = {
  APP_ENV: 'local',
  DATABASE_URL: 'postgresql://app_api:local-only@127.0.0.1:5432/hiring',
  JWT_SECRET: SECRET,
  JWT_ISSUER: 'https://api.hiring.test',
  JWT_AUDIENCE: 'hiring-api',
  OTP_PEPPER: PEPPER,
  SMS_PROVIDER: 'console',
};
const without = (k: string) => Object.fromEntries(Object.entries(valid).filter(([n]) => n !== k));
const message = (src: Record<string, string | undefined>) => {
  try {
    loadEnv(src);
  } catch (e) {
    return (e as Error).message;
  }
  return null;
};

test('E1 a complete local environment loads with typed values and defaults', () => {
  const env = loadEnv(valid);
  assert.equal(env.APP_ENV, 'local');
  assert.equal(env.PORT, 3000);
  assert.equal(env.TRUST_PROXY, false);
  assert.equal(env.JWT_KID, 'k1');
});
test('E2 each required variable missing = refused, and the message names it', () => {
  for (const k of ['APP_ENV', 'DATABASE_URL', 'JWT_SECRET', 'JWT_ISSUER', 'JWT_AUDIENCE', 'OTP_PEPPER']) {
    const m = message(without(k));
    assert.ok(m?.includes(k), `${k}: ${m}`);
  }
});
test('E3 malformed values are refused', () => {
  assert.ok(message({ ...valid, APP_ENV: 'staging' })?.includes('APP_ENV'));
  assert.ok(message({ ...valid, DATABASE_URL: 'not a url' })?.includes('DATABASE_URL'));
  assert.ok(message({ ...valid, DATABASE_URL: 'mysql://x@h/db' })?.includes('DATABASE_URL'));
  assert.ok(message({ ...valid, PORT: '70000' })?.includes('PORT'));
  assert.ok(message({ ...valid, PORT: 'abc' })?.includes('PORT'));
  assert.ok(message({ ...valid, TRUST_PROXY: 'yes' })?.includes('TRUST_PROXY'));
});
test('E4 a short secret or pepper is refused', () => {
  assert.ok(message({ ...valid, JWT_SECRET: 'short' })?.includes('JWT_SECRET'));
  assert.ok(message({ ...valid, OTP_PEPPER: 'short' })?.includes('OTP_PEPPER'));
});
test('E5 the token secret and the OTP pepper must differ', () => {
  assert.ok(message({ ...valid, OTP_PEPPER: SECRET })?.includes('OTP_PEPPER'));
});
test('E6 the console SMS sender is refused outside local (acceptance 12)', () => {
  for (const APP_ENV of ['preview', 'production']) assert.ok(message({ ...valid, APP_ENV })?.includes('SMS_PROVIDER'), APP_ENV);
});
test('E7 error messages never contain a secret value', () => {
  const m = message({ ...valid, JWT_SECRET: 'abc', OTP_PEPPER: 'abc', DATABASE_URL: 'postgresql://user:hunter2@' });
  assert.ok(m);
  assert.doesNotMatch(m, /hunter2|abc/);
});
test('E8 the disabled SMS sender is allowed in local and preview, never in production', () => {
  for (const APP_ENV of ['local', 'preview']) assert.equal(message({ ...valid, APP_ENV, SMS_PROVIDER: 'disabled' }), null, APP_ENV);
  assert.ok(message({ ...valid, APP_ENV: 'production', SMS_PROVIDER: 'disabled' })?.includes('SMS_PROVIDER'));
});

const TW = { SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`, TWILIO_AUTH_TOKEN: 't'.repeat(32), TWILIO_FROM: '+15005550006' };
const KEY = 'A'.repeat(43);
test('E9 twilio needs its account, token and a sender; the token never reaches the message', () => {
  assert.equal(loadEnv({ ...valid, ...TW }).SMS_PROVIDER, 'twilio');
  assert.ok(loadEnv({ ...valid, ...TW, TWILIO_FROM: undefined, TWILIO_MESSAGING_SERVICE_SID: `MG${'b'.repeat(32)}` }));
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'] as const) {
    const m = message({ ...valid, ...TW, [k]: undefined });
    assert.ok(m?.includes(k), `${k} missing should be named`);
  }
  const bad = message({ ...valid, ...TW, TWILIO_ACCOUNT_SID: 'nope' });
  assert.ok(bad?.includes('TWILIO_ACCOUNT_SID')); assert.ok(!bad?.includes('t'.repeat(32)));
});
test('E10 production needs a real SMS provider and TOTP_ENC_KEY', () => {
  const prod = { ...valid, ...TW, APP_ENV: 'production' };
  assert.ok(message(prod)?.includes('TOTP_ENC_KEY'));
  assert.ok(message({ ...prod, TOTP_ENC_KEY: KEY })?.includes('WEB_BASE_URL'));
  assert.equal(loadEnv({ ...prod, TOTP_ENC_KEY: KEY, WEB_BASE_URL: 'https://jobs.example.com' }).TOTP_ENC_KEY, KEY);
  assert.ok(message({ ...valid, TOTP_ENC_KEY: 'short' })?.includes('TOTP_ENC_KEY'));
});
test('E11 WEB_BASE_URL (SMS links) is https outside local, with no trailing slash', () => {
  assert.equal(loadEnv({ ...valid, WEB_BASE_URL: 'http://localhost:3001' }).WEB_BASE_URL, 'http://localhost:3001');
  assert.ok(message({ ...valid, APP_ENV: 'preview', SMS_PROVIDER: 'disabled', WEB_BASE_URL: 'http://x.test' })?.includes('WEB_BASE_URL'));
  assert.ok(message({ ...valid, WEB_BASE_URL: 'https://x.test/' })?.includes('WEB_BASE_URL'));
  assert.equal(message({ ...valid, APP_ENV: 'preview', SMS_PROVIDER: 'disabled' }), null);
});
