import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import type { Router } from '../src/types.js';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/session.js';
import { inject, testClientIp, JWT_CFG, PEPPER, makeTestDb } from './helpers.js';

const noSms = { async sendOtp() {} , async sendText() {} };
let app: Router;
before(async () => {
  const { db } = await makeTestDb();
  app = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: noSms });
});

test('H1 /health/live answers without a token and does not touch the database', async () => {
  const broken: Db = { transaction: async () => Promise.reject(new Error('db down: password=secret')) };
  const a = buildApp({ db: broken, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: noSms });
  const r = await inject(a, { method: 'GET', url: '/health/live' });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json(), { status: 'ok' });
});
test('H2 /health/ready answers 200 when a query through the app role succeeds', async () => {
  const r = await inject(app, { method: 'GET', url: '/health/ready' });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json(), { status: 'ready' });
});
test('H3 /health/ready answers 503 when the database fails, and leaks no detail', async () => {
  const broken: Db = { transaction: async () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5 password=secret')) };
  const a = buildApp({ db: broken, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: noSms });
  const r = await inject(a, { method: 'GET', url: '/health/ready' });
  assert.equal(r.statusCode, 503);
  assert.deepEqual(r.json(), { status: 'unavailable' });
  assert.doesNotMatch(r.body, /ECONNREFUSED|secret|10\.0/);
});
test('H4 health endpoints are public: a bad token is ignored, as on /plans', async () => {
  const r = await inject(app, { method: 'GET', url: '/health/ready', headers: { authorization: 'Bearer not-a-token' } });
  assert.equal(r.statusCode, 200); // public: a bad token on a public route is ignored, as for /plans
});

test('H5 with an expected environment, /health/ready needs the database marker to match it', async () => {
  const { db } = await makeTestDb(); // its marker says local
  const ok = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: noSms, expectedEnv: 'local' });
  assert.equal((await inject(ok, { method: 'GET', url: '/health/ready' })).statusCode, 200);
  const wrong = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: noSms, expectedEnv: 'production' });
  const r = await inject(wrong, { method: 'GET', url: '/health/ready' });
  assert.equal(r.statusCode, 503);
  assert.deepEqual(r.json(), { status: 'unavailable' });
  assert.doesNotMatch(r.body, /local|production|mismatch/); // the caller learns nothing about either environment
});
test('H6 a database with no marker is not ready for an API that knows its environment', async () => {
  const { db, raw } = await makeTestDb();
  await raw.exec('DELETE FROM app.environment_marker');
  const a = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: noSms, expectedEnv: 'local' });
  assert.equal((await inject(a, { method: 'GET', url: '/health/ready' })).statusCode, 503);
});
