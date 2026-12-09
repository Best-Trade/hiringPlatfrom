import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, PUBLIC_ROUTES } from '../src/app.js';
import { withSession } from '../src/db/session.js';
import { inject, testClientIp, JWT_CFG, PEPPER, makeTestDb, token, candidateToken, staffToken, A, B, OWNER_A, RECRUITER_A, CAND } from './helpers.js';
import type { Db } from '../src/db/session.js';
import type { Router } from '../src/types.js';

let db: Db; let app: Router;
before(async () => {
  ({ db } = await makeTestDb());
  app = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {} , async sendText() {} } });
  app.get('/__boom_limit', () => { throw new Error('weekly_application_limit_reached'); });
  app.get('/__boom_perm', () => { throw Object.assign(new Error('permission denied for table x'), { code: '42501' }); });
  app.get('/__boom_unknown', () => { throw new Error('something secret about the database'); });
});
const get = (url: string, tok?: string) => inject(app, { method: 'GET', url, headers: tok ? { authorization: `Bearer ${tok}` } : {} });

test('A1 بدون توكن = 401', async () => { assert.equal((await get('/v1/me/application-quota')).statusCode, 401); });
test('A2 توكن بسر غلط = 401', async () => {
  assert.equal((await get('/v1/me/application-quota', await token({ actor_kind: 'candidate', sub: CAND, candidate_id: CAND }, { secret: 'x'.repeat(40) }))).statusCode, 401);
});
test('A3 توكن بنوع مجهول أو ناقص = 401', async () => {
  assert.equal((await get('/v1/me/application-quota', await token({ actor_kind: 'root', sub: CAND }))).statusCode, 401);
  assert.equal((await get('/v1/employer/subscription', await token({ actor_kind: 'staff', sub: OWNER_A }))).statusCode, 401);   // من غير company_id
});
test('A4 المسار العام شغال من غير توكن', async () => {
  const r = await get('/v1/plans'); assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().map((p: { code: string }) => p.code), ['basic', 'growth', 'pro']);
});
test('A5 المرشح بيشوف حصته (10 في الأسبوع)', async () => {
  const r = await get('/v1/me/application-quota', await candidateToken());
  assert.equal(r.statusCode, 200); assert.equal(r.json().used, 0); assert.equal(r.json().weekly_limit, 5);
});
test('A6 توكن مرشح على مسار الشركة = 403، وتوكن شركة على مسار المرشح = 403', async () => {
  assert.equal((await get('/v1/employer/subscription', await candidateToken())).statusCode, 403);
  assert.equal((await get('/v1/me/application-quota', await staffToken(OWNER_A, A))).statusCode, 403);
});
test('A7 عزل الشركات: company_id في الـ query أو الـ body أو الهيدر بيتجاهل', async () => {
  const t = await staffToken(OWNER_A, A);
  const r = await inject(app, { method: 'GET', url: `/v1/employer/subscription?company_id=${B}`, headers: { authorization: `Bearer ${t}`, 'x-company-id': B } });
  assert.equal(r.statusCode, 200); assert.equal(r.json().plan.code, 'growth');          // شركة A مش B (B على pro)
  const rb = await get('/v1/employer/subscription', await staffToken(OWNER_B_ID, B));
  assert.equal(rb.json().plan.code, 'pro');
});
const OWNER_B_ID = 'b1000000-0000-0000-0000-000000000001';
test('A8 الدور من الداتابيز: موظف مش مالك = 403 حتى لو التوكن بيقول غير كده', async () => {
  const t = await token({ actor_kind: 'staff', sub: RECRUITER_A, company_id: A, role: 'company_owner' });
  assert.equal((await get('/v1/employer/subscription', t)).statusCode, 403);
});
test('A9 توكن بـ company_id لشركة مش بتاعة المستخدم = مفيش بيانات (401 session_revoked: مش عضو في الشركة دي)', async () => {
  const r = await get('/v1/employer/subscription', await staffToken(OWNER_A, B));
  assert.equal(r.statusCode, 401); assert.equal(r.json().code, 'session_revoked');
});
test('A10 السياق مابيتسربش بعد الطلب (S2) ومن غير سياق مفيش بيانات (S1)', async () => {
  await get('/v1/employer/subscription', await staffToken(OWNER_A, A));
  const n = await withSession(db, null, async (tx) => (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM app.company_subscriptions')).rows[0]!.n);
  assert.equal(n, 0);
  const ctx = await withSession(db, null, async (tx) => (await tx.query<{ c: string | null }>("SELECT app.ctx('company_id') AS c")).rows[0]!.c);
  assert.equal(ctx, null);
});
test('A11 أخطاء الداتابيز بتتحوّل لكود ثابت ورسالة عربي من غير ما تكشف تفاصيل', async () => {
  const l = await get('/__boom_limit'); assert.equal(l.statusCode, 429); assert.equal(l.json().code, 'weekly_application_limit_reached');
  assert.match(l.json().message_ar, /حصة/);
  assert.equal((await get('/__boom_perm')).statusCode, 403);
  const u = await get('/__boom_unknown'); assert.equal(u.statusCode, 500);
  assert.doesNotMatch(JSON.stringify(u.json()), /secret|database/);
  assert.match(u.headers['content-type'] as string, /problem\+json/);
});
test('A12 توكن من غير iss أو aud أو kid أو exp = 401 على المسار المحمي (S11, S17)', async () => {
  const c = { actor_kind: 'candidate', sub: CAND, candidate_id: CAND };
  for (const o of [{ iss: null }, { aud: null }, { kid: null }, { exp: null }, { iss: 'https://evil.test' }, { aud: 'x' }, { kid: 'nope' }]) {
    assert.equal((await get('/v1/me/application-quota', await token(c, o))).statusCode, 401, JSON.stringify(o));
  }
  assert.equal((await get('/v1/me/application-quota', await token(c))).statusCode, 200);
});
test('A13 default deny: every /v1 route in the real route table refuses a request with no token, except the listed public ones', async () => {
  const routes = app.routes.filter((r) => r.method !== 'ALL' && r.path.startsWith('/v1/'));
  assert.ok(routes.length > PUBLIC_ROUTES.size, `route table looks wrong: ${routes.length} routes`);
  const seen = new Set<string>();
  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    if (seen.has(key)) continue; seen.add(key);
    const res = await inject(app, { method: r.method, url: r.path });
    if (PUBLIC_ROUTES.has(key)) assert.notEqual(res.statusCode, 401, `${key} is public but answered 401`);
    else assert.equal(res.statusCode, 401, `${key} must require a token`);
  }
  for (const p of PUBLIC_ROUTES) assert.ok(seen.has(p), `${p} is listed as public but is not a route`);
  assert.equal((await get('/v1/does-not-exist')).statusCode, 401);   // unknown /v1 paths do not reveal what exists
});
test('A14 an unreadable JSON body is a 400 bad_request, not a 500', async () => {
  const r = await inject(app, { method: 'POST', url: '/v1/auth/otp/request', rawBody: '{not json' });
  assert.equal(r.statusCode, 400); assert.equal(r.json().code, 'bad_request');
});
test('A15 a body over 1 MiB is refused with 413', async () => {
  const r = await inject(app, { method: 'POST', url: '/v1/auth/otp/request', rawBody: JSON.stringify({ pad: 'x'.repeat(1024 * 1024 + 10) }), headers: { 'content-length': String(1024 * 1024 + 30) } });
  assert.equal(r.statusCode, 413); assert.equal(r.json().code, 'payload_too_large');
});
test('A16 unknown paths outside /v1 are 404 problem+json', async () => {
  const r = await get('/nope'); assert.equal(r.statusCode, 404);
  assert.match(r.headers['content-type'] as string, /problem\+json/);
});
