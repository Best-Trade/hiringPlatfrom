import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import type { Router } from '../src/types.js';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/session.js';
import { inject, testClientIp, JWT_CFG, PEPPER, makeTestDb } from './helpers.js';

const noSms = { async sendOtp() {} };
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
