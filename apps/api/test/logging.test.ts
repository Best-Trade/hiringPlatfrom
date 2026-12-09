// Structured logging: every line is one JSON object, nothing sensitive reaches it, and requests are traceable by id.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/session.js';
import { createLogger, redact, scrub, serializeError, type Level } from '../src/logging.js';
import { inject, testClientIp, JWT_CFG, PEPPER, token } from './helpers.js';

type Line = Record<string, unknown>;
function capture(): { lines: Line[]; raw: string[]; log: ReturnType<typeof createLogger> } {
  const lines: Line[] = [];
  const raw: string[] = [];
  const log = createLogger((_l: Level, line: string) => {
    raw.push(line);
    lines.push(JSON.parse(line) as Line);
  });
  return { lines, raw, log };
}
const noSms = { async sendOtp() {} , async sendText() {} };
const brokenDb = (message: string): Db => ({ transaction: async () => Promise.reject(new Error(message)) });
const appWith = (db: Db, log: ReturnType<typeof createLogger>) =>
  buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: noSms, log });

test('L1 sensitive field names are removed at any depth', () => {
  const out = redact({ phone_e164: '+201000000001', nested: { Authorization: 'Bearer abc', list: [{ otp: '123456' }] }, route: '/v1/plans' }) as Line;
  assert.equal(out.phone_e164, '[redacted]');
  assert.equal((out.nested as Line).Authorization, '[redacted]');
  assert.equal((((out.nested as Line).list as Line[])[0] as Line).otp, '[redacted]');
  assert.equal(out.route, '/v1/plans');
});
test('L2 tokens, addresses, numbers and connection strings inside free text are scrubbed', () => {
  // Assembled at run time so the repository's secret scan has no token-shaped literal to find.
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjMifQ', 'c2lnbmF0dXJlMTIzNDU'].join('.');
  const text = `failed for +201000000001 / 01012345678 mail a.b@example.com ${jwt} Bearer abcdefgh12345 postgresql://app_api:hunter2@db.example.com:5432/postgres`;
  const out = scrub(text);
  for (const leak of ['201000000001', '01012345678', 'a.b@example.com', 'eyJhbGci', 'abcdefgh12345', 'hunter2', 'db.example.com']) {
    assert.ok(!out.includes(leak), `${leak} leaked: ${out}`);
  }
  assert.match(out, /failed for/);
});
test('L3 ordinary numbers, ids and short values survive', () => {
  assert.equal(scrub('status 503 after 120 ms'), 'status 503 after 120 ms');
  assert.equal(scrub('company e0000000-0000-0000-0000-00000000000a'), 'company e0000000-0000-0000-0000-00000000000a');
});
test('L4 an error is reduced to name, scrubbed message, SQLSTATE and a short stack, without database detail', () => {
  const e = Object.assign(new Error('connect to postgres://u:pw@h/db failed'), { code: '57P01', detail: 'Key (phone_e164)=(+201000000001) exists', hint: 'x' });
  const s = serializeError(e);
  assert.equal(s.code, '57P01');
  assert.ok(!JSON.stringify(s).includes('pw@h'));
  assert.ok(!JSON.stringify(s).includes('201000000001'));
  assert.ok(!('detail' in s) && !('hint' in s));
});
test('L5 each line is one JSON object with timestamp, level and event, and a field cannot overwrite them', () => {
  const { raw, lines, log } = capture();
  log.warn('thing_happened', { level: 'fake', event: 'fake', ts: 'fake', n: 1 });
  assert.equal(raw.length, 1);
  assert.ok(!raw[0]!.includes('\n'));
  assert.equal(lines[0]!.level, 'warn');
  assert.equal(lines[0]!.event, 'thing_happened');
  assert.match(String(lines[0]!.ts), /^\d{4}-\d\d-\d\dT/);
});
test('L6 circular values, very deep values and very long strings cannot break or flood a line', () => {
  const a: Record<string, unknown> = { name: 'x'.repeat(5000) };
  a.self = a;
  const { raw, log } = capture();
  log.info('big', { a, deep: { l1: { l2: { l3: { l4: { l5: { l6: 1 } } } } } } });
  assert.ok(raw[0]!.length < 2000);
  assert.match(raw[0]!, /circular/);
});
test('L7 a request line has route pattern, status and duration but no query, body, header or token', async () => {
  const { lines, log } = capture();
  const app = appWith(brokenDb('unused'), log);
  const r = await inject(app, { method: 'GET', url: '/v1/plans?phone=%2B201000000001&x=secret' });
  assert.equal(r.statusCode, 500); // /v1/plans hits the broken db
  const req = lines.find((l) => l.event === 'request')!;
  assert.equal(req.method, 'GET');
  assert.equal(req.route, '/v1/plans');
  assert.equal(typeof req.duration_ms, 'number');
  assert.ok(!JSON.stringify(lines).includes('201000000001'));
  assert.ok(!JSON.stringify(lines).includes('secret'));
  assert.equal(r.headers['x-request-id'], req.request_id);
});
test('L8 an unhandled error is logged with the request id and a scrubbed reason, and the caller sees nothing of it', async () => {
  const { lines, log } = capture();
  const app = appWith(brokenDb('connect ECONNREFUSED postgres://app_api:hunter2@10.0.0.5:5432/postgres'), log);
  const r = await inject(app, { method: 'GET', url: '/v1/plans' });
  assert.equal(r.statusCode, 500);
  assert.doesNotMatch(r.body, /hunter2|ECONNREFUSED|10\.0\.0\.5/);
  const err = lines.find((l) => l.event === 'unhandled_error')!;
  assert.equal(err.request_id, r.headers['x-request-id']);
  assert.equal(err.route, '/v1/plans');
  assert.match(JSON.stringify(err.error), /ECONNREFUSED/);
  assert.ok(!JSON.stringify(lines).includes('hunter2'));
  assert.equal(lines.find((l) => l.event === 'request')!.level, 'error');
});
test('L9 a rejected token is logged by reason only', async () => {
  const { lines, log } = capture();
  const app = appWith(brokenDb('unused'), log);
  const bad = await token({ actor_kind: 'admin', sub: 'a0000000-0000-0000-0000-000000000001' }, { secret: 'another-secret-another-secret-123456' });
  const r = await inject(app, { method: 'GET', url: '/v1/me/application-quota', headers: { authorization: `Bearer ${bad}` } });
  assert.equal(r.statusCode, 401);
  const w = lines.find((l) => l.event === 'token_rejected')!;
  assert.equal(w.level, 'warn');
  assert.equal(typeof w.reason, 'string');
  assert.ok(!JSON.stringify(lines).includes(bad));
});
test('L10 readiness failure is logged for the operator and still reveals nothing to the caller', async () => {
  const { lines, log } = capture();
  const r = await inject(appWith(brokenDb('password authentication failed for user app_api'), log), { method: 'GET', url: '/health/ready' });
  assert.equal(r.statusCode, 503);
  assert.deepEqual(r.json(), { status: 'unavailable' });
  assert.match(JSON.stringify(lines.find((l) => l.event === 'readiness_failed')), /password authentication failed/);
});
test('L11 liveness probes are not logged, unknown paths are logged without their raw path', async () => {
  const { lines, log } = capture();
  const app = appWith(brokenDb('unused'), log);
  await inject(app, { method: 'GET', url: '/health/live' });
  assert.equal(lines.length, 0);
  await inject(app, { method: 'GET', url: '/nope/+201000000001/a@b.com' });
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.route, '(unmatched)');
  assert.ok(!JSON.stringify(lines).includes('201000000001'));
});
