// The Workers entry: environment comes from bindings (Hyperdrive supplies the database address), the client IP from CF-Connecting-IP.
import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { buildWorkerApp } from '../src/worker.js';

const bindings = {
  APP_ENV: 'preview',
  JWT_SECRET: 's'.repeat(40),
  JWT_ISSUER: 'https://api.hiring.test',
  JWT_AUDIENCE: 'hiring-api',
  OTP_PEPPER: 'p'.repeat(40),
  SMS_PROVIDER: 'disabled',
  HYPERDRIVE: { connectionString: 'postgresql://app_api:x@127.0.0.1:1/none' },
};

test('W1 the worker builds the app from bindings and serves liveness without touching the database', async () => {
  const res = await buildWorkerApp(bindings).request('/health/live');
  assert.equal(res.status, 200);
});
test('W2 the Hyperdrive binding supplies the database address', () => {
  const rest: Record<string, unknown> = { ...bindings };
  delete rest.HYPERDRIVE;
  assert.throws(() => buildWorkerApp(rest), /DATABASE_URL: is required/);
});
test('W3 a bad environment answers 503 problem+json and never echoes a value', async () => {
  const res = await worker.fetch(new Request('https://x.test/health/live'), { ...bindings, JWT_SECRET: 'short-secret-value' });
  assert.equal(res.status, 503);
  assert.match(res.headers.get('content-type') ?? '', /problem\+json/);
  assert.doesNotMatch(await res.text(), /short-secret-value/);
});
test('W4 readiness reports 503 without detail when the database is unreachable', async () => {
  const res = await buildWorkerApp(bindings).request('/health/ready');
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { status: 'unavailable' });
});
test('W5 unauthenticated /v1 calls are refused (default-deny holds on the worker build too)', async () => {
  const res = await buildWorkerApp(bindings).request('/v1/me/application-quota');
  assert.equal(res.status, 401);
});
