import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { withSession } from '../src/db/session.js';
import { JWT_CFG, PEPPER, makeTestDb, token, candidateToken, staffToken, A, B, OWNER_A, RECRUITER_A, CAND } from './helpers.js';
import type { Db } from '../src/db/session.js';
import type { FastifyInstance } from 'fastify';

let db: Db; let app: FastifyInstance;
before(async () => {
  ({ db } = await makeTestDb());
  app = buildApp({ db, jwt: JWT_CFG, otpPepper: PEPPER, sms: { async sendOtp() {} } });
  app.get('/__boom_limit', { config: { public: true } }, async () => { throw new Error('weekly_application_limit_reached'); });
  app.get('/__boom_perm', { config: { public: true } }, async () => { throw Object.assign(new Error('permission denied for table x'), { code: '42501' }); });
  app.get('/__boom_unknown', { config: { public: true } }, async () => { throw new Error('something secret about the database'); });
  await app.ready();
});
const get = (url: string, tok?: string) => app.inject({ method: 'GET', url, headers: tok ? { authorization: `Bearer ${tok}` } : {} });

test('A1 بدون توكن = 401', async () => { assert.equal((await get('/me/application-quota')).statusCode, 401); });
test('A2 توكن بسر غلط = 401', async () => {
  assert.equal((await get('/me/application-quota', await token({ actor_kind: 'candidate', sub: CAND, candidate_id: CAND }, { secret: 'x'.repeat(40) }))).statusCode, 401);
});
test('A3 توكن بنوع مجهول أو ناقص = 401', async () => {
  assert.equal((await get('/me/application-quota', await token({ actor_kind: 'root', sub: CAND }))).statusCode, 401);
  assert.equal((await get('/employer/subscription', await token({ actor_kind: 'staff', sub: OWNER_A }))).statusCode, 401);   // من غير company_id
});
test('A4 المسار العام شغال من غير توكن', async () => {
  const r = await get('/plans'); assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().map((p: { code: string }) => p.code), ['basic', 'growth', 'pro']);
});
test('A5 المرشح بيشوف حصته (10 في الأسبوع)', async () => {
  const r = await get('/me/application-quota', await candidateToken());
  assert.equal(r.statusCode, 200); assert.equal(r.json().used, 0); assert.equal(r.json().weekly_limit, 10);
});
test('A6 توكن مرشح على مسار الشركة = 403، وتوكن شركة على مسار المرشح = 403', async () => {
  assert.equal((await get('/employer/subscription', await candidateToken())).statusCode, 403);
  assert.equal((await get('/me/application-quota', await staffToken(OWNER_A, A))).statusCode, 403);
});
test('A7 عزل الشركات: company_id في الـ query أو الـ body أو الهيدر بيتجاهل', async () => {
  const t = await staffToken(OWNER_A, A);
  const r = await app.inject({ method: 'GET', url: `/employer/subscription?company_id=${B}`, headers: { authorization: `Bearer ${t}`, 'x-company-id': B } });
  assert.equal(r.statusCode, 200); assert.equal(r.json().plan_code, 'growth');          // شركة A مش B (B على pro)
  const rb = await get('/employer/subscription', await staffToken(OWNER_B_ID, B));
  assert.equal(rb.json().plan_code, 'pro');
});
const OWNER_B_ID = 'b1000000-0000-0000-0000-000000000001';
test('A8 الدور من الداتابيز: موظف مش مالك = 403 حتى لو التوكن بيقول غير كده', async () => {
  const t = await token({ actor_kind: 'staff', sub: RECRUITER_A, company_id: A, role: 'company_owner' });
  assert.equal((await get('/employer/subscription', t)).statusCode, 403);
});
test('A9 توكن بـ company_id لشركة مش بتاعة المستخدم = مفيش بيانات (403)', async () => {
  assert.equal((await get('/employer/subscription', await staffToken(OWNER_A, B))).statusCode, 403);
});
test('A10 السياق مابيتسربش بعد الطلب (S2) ومن غير سياق مفيش بيانات (S1)', async () => {
  await get('/employer/subscription', await staffToken(OWNER_A, A));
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
    assert.equal((await get('/me/application-quota', await token(c, o))).statusCode, 401, JSON.stringify(o));
  }
  assert.equal((await get('/me/application-quota', await token(c))).statusCode, 200);
});
