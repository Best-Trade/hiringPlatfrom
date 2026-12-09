// Phase 3, batch 6: reports and auto-hide, company verification, manual subscriptions.
// Criteria TS1-TS14 in docs/phase-3/BATCH-6-TRUST-AND-SUBSCRIPTIONS.md. The database rules are in migration 004 and
// supabase/tests/growth_trust_test.sql; this file checks the API around them, with contract checks.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import {
  candidateToken,
  inject,
  makeTestDb,
  staffToken,
  token,
  testClientIp,
  JWT_CFG,
  PEPPER,
  A,
  B,
  OWNER_A,
  RECRUITER_A,
  OWNER_B,
  CAND,
} from './helpers.js';
import type { Router } from '../src/types.js';

const MANAGER_A = 'a1000000-0000-0000-0000-000000000003';
const ADMIN = 'ad000000-0000-0000-0000-0000000000a1';
const JOB = 'a2000000-0000-0000-0000-000000000001';
const C2 = 'c0000000-0000-0000-0000-000000000052';
const C3 = 'c0000000-0000-0000-0000-000000000053';
const C4 = 'c0000000-0000-0000-0000-000000000054';
const APP = 'a4000000-0000-0000-0000-000000000001';

let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};
const spec = loadSpec();

const call = (method: string, url: string, who: string | null, payload?: unknown) =>
  inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });
const conforms = (operationId: string, r: { statusCode: number; headers: Record<string, string>; body: string; json(): unknown }) => {
  const o = spec.operations.find((x) => x.operationId === operationId);
  assert.ok(o, operationId);
  const v = checkResponse(o, r.statusCode, r.headers['content-type'] ?? '', r.body === '' ? undefined : r.json());
  assert.ok(v.ok, `${operationId} ${r.statusCode}: ${v.errors.join('; ')}`);
};
const one = async <T = Record<string, unknown>>(sql: string) => (await raw.query<T>(sql)).rows[0]!;

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } });
  await raw.exec(`
    UPDATE app.companies SET verification = 'not_submitted' WHERE id = '${A}';
    INSERT INTO app.staff_users(id,company_id,full_name,email,role) VALUES ('${MANAGER_A}','${A}','Manager A','ma@a.test','dept_manager');
    INSERT INTO app.admin_users(id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'admin@trust.test');
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES
      ('${C2}','C2','+201100000052',now()), ('${C3}','C3','+201100000053',now()), ('${C4}','C4','+201100000054',now());
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id,purpose,text_version) VALUES ('${CAND}','application_processing','v1');
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
      ('${JOB}','${A}','ts-1','sales','A1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
      ('${APP}','${CAND}','${JOB}','${A}','cv','submitted','direct',now());`);
  tokens.cand = await candidateToken();
  for (const [k, id] of [
    ['c2', C2],
    ['c3', C3],
    ['c4', C4],
  ] as const)
    tokens[k] = await token({ actor_kind: 'candidate', sub: id, candidate_id: id });
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.managerA = await staffToken(MANAGER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
  tokens.admin = await token({ actor_kind: 'admin', sub: ADMIN });
});

// ---------------------------------------------------------------- reports and auto-hide

test('TS1 only a candidate reports a job or a company; a wrong reason or unknown field is 400; an unknown job is 404', async () => {
  const body = { reason_code: 'fake_job' };
  assert.equal((await call('POST', `/public/jobs/${JOB}/reports`, null, body)).statusCode, 401);
  assert.equal((await call('POST', `/public/jobs/${JOB}/reports`, 'ownerA', body)).statusCode, 403);
  assert.equal((await call('POST', `/public/jobs/${JOB}/reports`, 'cand', { reason_code: 'boring' })).statusCode, 400);
  assert.equal((await call('POST', `/public/jobs/${JOB}/reports`, 'cand', { ...body, company_id: B })).statusCode, 400);
  assert.equal((await call('POST', `/public/jobs/${crypto.randomUUID()}/reports`, 'cand', body)).statusCode, 404);
  assert.equal((await call('POST', `/public/companies/${crypto.randomUUID()}/reports`, 'cand', body)).statusCode, 404);
});

test('TS2 a report is recorded once per candidate and reason; the second is 409 duplicate_report', async () => {
  const r = await call('POST', `/public/jobs/${JOB}/reports`, 'cand', { reason_code: 'fake_job', body: 'Asked for money' });
  assert.equal(r.statusCode, 201, r.body);
  conforms('reportJob', r);
  const again = await call('POST', `/public/jobs/${JOB}/reports`, 'cand', { reason_code: 'fake_job' });
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().code, 'duplicate_report');
});

test('TS3 three different candidates with a serious reason hide the job for review; open applications stay', async () => {
  for (const who of ['c2', 'c3'])
    assert.equal((await call('POST', `/public/jobs/${JOB}/reports`, who, { reason_code: 'money_request' })).statusCode, 201);
  assert.equal((await one<{ s: string }>(`SELECT status::text AS s FROM app.jobs WHERE id = '${JOB}'`)).s, 'hidden');
  assert.equal((await one<{ s: string }>(`SELECT status::text AS s FROM app.applications WHERE id = '${APP}'`)).s, 'submitted');
});

test('TS4 a candidate lists only their own reports, without company details', async () => {
  const r = await call('GET', '/me/reports', 'cand');
  assert.equal(r.statusCode, 200, r.body);
  conforms('listMyReports', r);
  assert.equal(r.json().length, 1);
  assert.equal(r.json()[0].status, 'open');
  assert.doesNotMatch(r.body, new RegExp(`${A}|${JOB}|Asked for money`));
});

test('TS5 the company sees the hide event with a count, never who reported; another company sees nothing; a manager is refused', async () => {
  const r = await call('GET', '/employer/job-hide-events', 'recruiterA');
  assert.equal(r.statusCode, 200, r.body);
  conforms('listMyJobHideEvents', r);
  assert.equal(r.json().length, 1);
  assert.equal(r.json()[0].report_count, 3);
  assert.doesNotMatch(r.body, new RegExp(`${CAND}|${C2}|${C3}|Asked for money`));
  assert.deepEqual((await call('GET', '/employer/job-hide-events', 'ownerB')).json(), []);
  assert.equal((await call('GET', '/employer/job-hide-events', 'managerA')).statusCode, 403);
});

test('TS6 the company answers once in its window, with at least 10 characters; another company gets 404', async () => {
  const id = (await call('GET', '/employer/job-hide-events', 'ownerA')).json()[0].id;
  assert.equal(
    (await call('POST', `/employer/job-hide-events/${id}/response`, 'ownerA', { response: 'short' })).json().code,
    'response_too_short',
  );
  assert.equal(
    (await call('POST', `/employer/job-hide-events/${id}/response`, 'ownerB', { response: 'This job is real, see our page.' })).statusCode,
    404,
  );
  const r = await call('POST', `/employer/job-hide-events/${id}/response`, 'ownerA', { response: 'This job is real, see our page.' });
  assert.equal(r.statusCode, 204, r.body);
  assert.equal((await call('GET', '/employer/job-hide-events', 'ownerA')).json()[0].company_response, 'This job is real, see our page.');
});

test('TS7 the admin queue puts priority 1 first and marks overdue reports; only admins read it', async () => {
  assert.equal((await call('GET', '/admin/reports', 'ownerA')).statusCode, 403);
  await raw.exec(`UPDATE app.complaints SET created_at = now() - interval '30 hours' WHERE reason_code = 'fake_job'`);
  const r = await call('GET', '/admin/reports', 'admin');
  assert.equal(r.statusCode, 200, r.body);
  conforms('listReports', r);
  const rows = r.json();
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((x: { priority: number }) => x.priority),
    [1, 1, 2],
  );
  assert.equal(rows[2].overdue, true);
  assert.equal((await call('GET', '/admin/reports?priority=2', 'admin')).json().length, 1);
  assert.equal((await call('GET', '/admin/reports?status=decided', 'admin')).json().length, 0);
  assert.equal((await call('GET', '/admin/reports?status=weird', 'admin')).statusCode, 400);
});

test('TS8 the admin decides a report with a written reason, once; the reporter sees the result', async () => {
  const id = (await call('GET', '/admin/reports?priority=2', 'admin')).json()[0].id;
  assert.equal(
    (await call('POST', `/admin/reports/${id}/decision`, 'admin', { decision: 'upheld', resolution: 'short' })).json().code,
    'resolution_too_short',
  );
  assert.equal(
    (
      await call('POST', `/admin/reports/${id}/decision`, 'admin', {
        decision: 'upheld',
        resolution: 'Confirmed by phone with the company.',
      })
    ).statusCode,
    204,
  );
  const again = await call('POST', `/admin/reports/${id}/decision`, 'admin', {
    decision: 'dismissed',
    resolution: 'Changed my mind about it.',
  });
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().code, 'already_decided');
  assert.equal(
    (
      await call('POST', `/admin/reports/${crypto.randomUUID()}/decision`, 'admin', {
        decision: 'upheld',
        resolution: 'Nothing to see here.',
      })
    ).statusCode,
    404,
  );
  const mine = (await call('GET', '/me/reports', 'cand')).json()[0];
  assert.equal(mine.decision, 'upheld');
});

test('TS9 the admin restores a hidden job with a reason; deciding twice is 409', async () => {
  const id = (await call('GET', '/employer/job-hide-events', 'ownerA')).json()[0].id;
  assert.equal(
    (await call('POST', `/admin/job-hide-events/${id}/decision`, 'ownerA', { decision: 'restored', reason: 'Checked and fine.' }))
      .statusCode,
    403,
  );
  assert.equal(
    (
      await call('POST', `/admin/job-hide-events/${id}/decision`, 'admin', {
        decision: 'restored',
        reason: 'Checked with the company, the job is real.',
      })
    ).statusCode,
    204,
  );
  assert.equal((await one<{ s: string }>(`SELECT status::text AS s FROM app.jobs WHERE id = '${JOB}'`)).s, 'published');
  assert.equal(
    (await call('POST', `/admin/job-hide-events/${id}/decision`, 'admin', { decision: 'kept_hidden', reason: 'Second thoughts here.' }))
      .statusCode,
    409,
  );
});

test('TS10 a company reports a candidate it dealt with; no relationship is 404; a manager is refused', async () => {
  const r = await call('POST', `/employer/candidates/${CAND}/reports`, 'recruiterA', {
    reason_code: 'fake_data',
    body: 'CV does not match',
  });
  assert.equal(r.statusCode, 201, r.body);
  conforms('reportCandidate', r);
  assert.equal((await call('POST', `/employer/candidates/${CAND}/reports`, 'ownerB', { reason_code: 'fake_data' })).statusCode, 404);
  assert.equal((await call('POST', `/employer/candidates/${CAND}/reports`, 'managerA', { reason_code: 'fake_data' })).statusCode, 403);
  const company = await call('POST', `/public/companies/${A}/reports`, 'c4', { reason_code: 'misleading' });
  assert.equal(company.statusCode, 201, company.body);
  conforms('reportCompany', company);
});

// ---------------------------------------------------------------- verification

test('TS11 the owner reads the verification state and requests it only with both documents', async () => {
  assert.equal((await call('GET', '/employer/verification', 'recruiterA')).statusCode, 403);
  const s = await call('GET', '/employer/verification', 'ownerA');
  assert.equal(s.statusCode, 200, s.body);
  conforms('getMyVerification', s);
  assert.equal(s.json().verification, 'not_submitted');
  const r = await call('POST', '/employer/verification', 'ownerA');
  assert.equal(r.statusCode, 409);
  assert.equal(r.json().code, 'documents_incomplete');
  await raw.exec(
    `INSERT INTO app.company_documents(company_id, doc_type, storage_key) VALUES ('${A}','commercial_register','k/cr'), ('${A}','tax_card','k/tc')`,
  );
  assert.equal((await call('POST', '/employer/verification', 'ownerA')).statusCode, 204);
  const after = (await call('GET', '/employer/verification', 'ownerA')).json();
  assert.equal(after.verification, 'pending');
  assert.equal(after.documents.length, 2);
  assert.doesNotMatch(JSON.stringify(after), /k\/cr|storage_key/);
  assert.equal((await call('POST', '/employer/verification', 'ownerA')).json().code, 'verification_not_requestable');
});

test('TS12 "verified" needs a passed call after the last upload; a rejection needs a reason; only admins decide', async () => {
  const decide = (who: string, body: unknown) => call('POST', `/admin/companies/${A}/verification-decision`, who, body);
  assert.equal((await decide('ownerA', { decision: 'verified' })).statusCode, 403);
  assert.equal((await decide('admin', { decision: 'verified' })).json().code, 'phone_call_required');
  assert.equal((await decide('admin', { decision: 'rejected' })).json().code, 'reason_required');
  const c = await call('POST', `/admin/companies/${A}/verification-calls`, 'admin', { result: 'passed', phone_called: '+20225550000' });
  assert.equal(c.statusCode, 201, c.body);
  conforms('recordVerificationCall', c);
  assert.equal(
    (
      await call('POST', `/admin/companies/${crypto.randomUUID()}/verification-calls`, 'admin', {
        result: 'passed',
        phone_called: '+20225550000',
      })
    ).statusCode,
    404,
  );
  assert.equal((await decide('admin', { decision: 'verified', note: 'All good' })).statusCode, 204);
  const s = (await call('GET', '/employer/verification', 'ownerA')).json();
  assert.equal(s.verification, 'verified');
  assert.ok(Date.parse(s.expires_at) > Date.now() + 300 * 86_400_000);
  assert.equal((await decide('admin', { decision: 'verified' })).json().code, 'verification_not_pending');
});

// ---------------------------------------------------------------- manual subscriptions

test('TS13 the owner cancels renewal (it keeps working until the period ends); others cannot', async () => {
  assert.equal((await call('POST', '/employer/subscription/cancel', 'recruiterA')).statusCode, 403);
  const r = await call('POST', '/employer/subscription/cancel', 'ownerA');
  assert.equal(r.statusCode, 204, r.body);
  const s = (await call('GET', '/employer/subscription', 'ownerA')).json();
  assert.ok(s.cancelled_at);
  assert.ok(['trial', 'active'].includes(s.status));
});

test('TS14 admins start trials and record manual payments; the same payment reference never extends twice', async () => {
  assert.equal((await call('POST', `/admin/companies/${B}/subscription/trial`, 'ownerB', {})).statusCode, 403);
  assert.equal((await call('POST', `/admin/companies/${crypto.randomUUID()}/subscription/trial`, 'admin', {})).statusCode, 404);
  assert.equal((await call('POST', `/admin/companies/${B}/subscription/trial`, 'admin', { founding_partner: true })).statusCode, 204);
  let s = (await call('GET', '/employer/subscription', 'ownerB')).json();
  assert.equal(s.founding_partner, true);
  assert.equal(s.status, 'trial');
  assert.ok(Date.parse(s.current_period_end) > Date.now() + 59 * 86_400_000);

  const pay = { plan: 'growth', amount_egp: 1500, provider_ref: 'FAWRY-0001' };
  const r = await call('POST', `/admin/companies/${B}/subscription/payments`, 'admin', pay);
  assert.equal(r.statusCode, 200, r.body);
  conforms('recordManualPayment', r);
  const again = await call('POST', `/admin/companies/${B}/subscription/payments`, 'admin', pay);
  assert.equal(again.json().payment_id, r.json().payment_id);
  assert.equal(again.json().current_period_end, r.json().current_period_end);
  s = (await call('GET', '/employer/subscription', 'ownerB')).json();
  assert.equal(s.status, 'active');
  assert.equal(s.payment_method, 'manual');
  assert.equal(
    (await call('POST', `/admin/companies/${B}/subscription/payments`, 'admin', { ...pay, provider_ref: 'X-2', plan: 'nope' })).json().code,
    'plan_not_found',
  );
  assert.equal((await call('POST', `/admin/companies/${B}/subscription/payments`, 'admin', { ...pay, amount_egp: -1 })).statusCode, 400);
});
