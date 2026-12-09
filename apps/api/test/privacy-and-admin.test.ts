// Phase 3, batch 10: privacy requests, appeals, admin actions and settings. Criteria PA1-PA10 in
// docs/phase-3/BATCH-10-PRIVACY-AND-ADMIN.md. Database rules: supabase/tests/privacy_and_admin_test.sql (R1-R29).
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

const ADMIN = 'ad000000-0000-0000-0000-0000000000e1';
const SENIOR = 'ad000000-0000-0000-0000-0000000000e2';
const SENIOR2 = 'ad000000-0000-0000-0000-0000000000e3';
const JOB_A = 'a2000000-0000-0000-0000-000000000001';
const JOB_B = 'b2000000-0000-0000-0000-000000000001';
const APP_A = 'a4000000-0000-0000-0000-000000000001';
const APP_B = 'b4000000-0000-0000-0000-000000000001';
const FACT = 'f0000000-0000-0000-0000-000000000001';

const spec = loadSpec();
let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

async function call(method: string, url: string, who: string | null, payload?: unknown, operationId?: string) {
  const r = await inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });
  if (operationId && r.statusCode < 300) {
    const op = spec.operations.find((o) => o.operationId === operationId);
    assert.ok(op, operationId);
    const v = checkResponse(op, r.statusCode, r.headers['content-type'] ?? '', r.body === '' ? undefined : r.json());
    assert.ok(v.ok, `${operationId}: ${v.errors.join('; ')}\n${r.body}`);
  }
  return r;
}

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } });
  await raw.exec(`
    INSERT INTO app.admin_users(id, full_name, email, role) VALUES
      ('${ADMIN}', 'Admin', 'admin@pa.test', 'admin'), ('${SENIOR}', 'Senior', 'senior@pa.test', 'senior_admin'),
      ('${SENIOR2}', 'Senior Two', 'senior2@pa.test', 'senior_admin');
    UPDATE app.candidates SET full_name = 'Mona Ali', email = 'mona@x.test', city = 'Cairo' WHERE id = '${CAND}';
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
      ('${JOB_A}','${A}','pa-a','sales','A1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}'),
      ('${JOB_B}','${B}','pa-b','sales','B1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_B}');
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id,purpose,text_version) VALUES ('${CAND}','application_processing','v1');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
      ('${APP_A}','${CAND}','${JOB_A}','${A}','cv','under_review','direct',now()),
      ('${APP_B}','${CAND}','${JOB_B}','${B}','cv','submitted','direct',now());
    INSERT INTO app.profile_facts(id,candidate_id,fact_type,value,source,status) VALUES ('${FACT}','${CAND}','skill','{"name":"Excel"}','cv','extracted');
    INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id) VALUES
      ('staff', '${OWNER_A}', '${A}', 'candidate.view', 'candidate', '${CAND}');`);
  tokens.cand = await candidateToken();
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
  tokens.admin = await token({ actor_kind: 'admin', sub: ADMIN });
  tokens.senior = await token({ actor_kind: 'admin', sub: SENIOR });
  tokens.senior2 = await token({ actor_kind: 'admin', sub: SENIOR2 });
});

test('PA1 the candidate sees who viewed their data', async () => {
  const r = await call('GET', '/me/data-access', 'cand', undefined, 'listWhoViewedMyData');
  assert.deepEqual(
    r.json().map((x: { company_name: string; action: string }) => [x.company_name, x.action]),
    [['A', 'candidate.view']],
  );
});

test('PA2 appeals: a candidate opens them on their own application and fact; one open at a time', async () => {
  const r1 = await call(
    'POST',
    '/me/appeals',
    'cand',
    { kind: 'result_dispute', application_id: APP_A, body: 'Please look at my experience again' },
    'createAppeal',
  );
  assert.equal(r1.statusCode, 201, r1.body);
  ids.dispute = r1.json().id;
  const r2 = await call('POST', '/me/appeals', 'cand', {
    kind: 'data_correction',
    target_fact_id: FACT,
    body: 'It is advanced Excel, see my CV',
    proposed_value: { name: 'Excel (advanced)' },
  });
  assert.equal(r2.statusCode, 201, r2.body);
  ids.correction = r2.json().id;
  assert.equal(
    (await call('POST', '/me/appeals', 'cand', { kind: 'result_dispute', application_id: APP_A, body: 'Again the same thing' })).statusCode,
    409,
  );
  assert.equal(
    (await call('POST', '/me/appeals', 'cand', { kind: 'transcription_error', body: 'The transcript is wrong' })).statusCode,
    422,
  );
  assert.equal(
    (await call('POST', '/me/appeals', 'cand', { kind: 'result_dispute', application_id: APP_A, body: 'short' })).statusCode,
    400,
  );
  const mine = await call('GET', '/me/appeals', 'cand', undefined, 'listMyAppeals');
  assert.equal(mine.json().length, 2);
});

test('PA3 the company sees and answers only disputes about its own applications', async () => {
  const a = await call('GET', '/company/appeals', 'recruiterA', undefined, 'listCompanyAppeals');
  assert.deepEqual(
    a.json().map((x: { id: string }) => x.id),
    [ids.dispute],
  );
  assert.deepEqual((await call('GET', '/company/appeals', 'ownerB')).json(), []);
  const body = { decision: 'accepted', resolution_note: 'We moved you back to review' };
  assert.equal((await call('POST', `/company/appeals/${ids.dispute}/resolve`, 'ownerB', body)).statusCode, 404);
  assert.equal((await call('POST', `/company/appeals/${ids.correction}/resolve`, 'ownerA', body)).statusCode, 404);
  const r = await call('POST', `/company/appeals/${ids.dispute}/resolve`, 'recruiterA', body, 'resolveAppealAsCompany');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().status, 'accepted');
  assert.equal(
    (await call('POST', `/company/appeals/${ids.dispute}/resolve`, 'ownerA', { ...body, decision: 'rejected' })).statusCode,
    409,
  );
});

test('PA4 the platform answers a data correction; the fact takes the corrected value', async () => {
  const list = await call('GET', '/admin/appeals', 'admin', undefined, 'listAppealsAdmin');
  assert.equal(list.json().length, 2);
  assert.equal((await call('GET', '/admin/appeals?overdue=true', 'admin')).json().length, 0);
  const r = await call(
    'POST',
    `/admin/appeals/${ids.correction}/resolve`,
    'admin',
    { decision: 'accepted', resolution_note: 'Checked against the CV' },
    'resolveAppealAsAdmin',
  );
  assert.equal(r.statusCode, 200, r.body);
  const f = await raw.query<{ name: string }>(`SELECT value->>'name' AS name FROM app.profile_facts WHERE id = '${FACT}'`);
  assert.equal(f.rows[0]!.name, 'Excel (advanced)');
});

test('PA5 the candidate downloads all their data as one JSON file', async () => {
  const r = await call('POST', '/me/data-export', 'cand', undefined, 'requestDataExport');
  assert.equal(r.statusCode, 200);
  assert.match(r.headers['content-disposition'] ?? '', /attachment/);
  const x = r.json();
  assert.equal(x.profile.phone_e164, '+201100000010');
  assert.equal(x.applications.length, 2);
  assert.equal(x.appeals.length, 2);
  assert.equal((await call('POST', '/me/data-export', 'ownerA')).statusCode, 403);
});

test('PA6 deletion: one request; only a senior admin carries it out; the record is anonymised and companies told', async () => {
  const r1 = await call('POST', '/me/deletion-request', 'cand', undefined, 'requestDeletion');
  assert.equal(r1.statusCode, 202);
  const r2 = await call('POST', '/me/deletion-request', 'cand');
  assert.equal(r2.json().id, r1.json().id);
  const list = await call('GET', '/admin/deletion-requests', 'admin', undefined, 'listDeletionRequests');
  assert.equal(list.json().length, 1);
  assert.equal((await call('POST', `/admin/deletion-requests/${r1.json().id}/execute`, 'admin')).statusCode, 403);
  const x = await call('POST', `/admin/deletion-requests/${r1.json().id}/execute`, 'senior', undefined, 'executeDeletion');
  assert.equal(x.statusCode, 200, x.body);
  assert.deepEqual(x.json(), { storage_keys: [], companies_notified: 2, applications_withdrawn: 2 });
  assert.equal((await call('POST', `/admin/deletion-requests/${r1.json().id}/execute`, 'senior')).statusCode, 409);
  const c = await raw.query<{ full_name: string; email: string | null; anonymized: boolean }>(
    `SELECT full_name, email::text AS email, anonymized_at IS NOT NULL AS anonymized FROM app.candidates WHERE id = '${CAND}'`,
  );
  assert.deepEqual(c.rows[0], { full_name: 'Deleted', email: null, anonymized: true });
  // the company now sees the applications as withdrawn and cannot open the contact details
  assert.equal((await call('POST', `/company/applications/${APP_A}/contact`, 'ownerA')).statusCode, 404);
});

test('PA7 admin actions: a reason, the right target, and a second admin to suspend a company', async () => {
  const hide = { action: 'hide_job', target_type: 'job', target_id: JOB_A, reason_code: 'fake_job' };
  assert.equal((await call('POST', '/admin/actions', 'ownerA', hide)).statusCode, 403);
  assert.equal((await call('POST', '/admin/actions', 'admin', { ...hide, target_type: 'company' })).statusCode, 400);
  const r = await call('POST', '/admin/actions', 'admin', hide, 'performAdminAction');
  assert.equal(r.statusCode, 201, r.body);
  ids.hide = r.json().id;
  assert.equal((await call('POST', '/admin/actions', 'admin', hide)).statusCode, 409);
  assert.equal((await call('GET', '/public/jobs/pa-a', null)).statusCode, 410);

  const suspend = { action: 'suspend_company', target_type: 'company', target_id: B, reason_code: 'fraud' };
  assert.equal((await call('POST', '/admin/actions', 'admin', suspend)).statusCode, 403);
  assert.equal(
    (await call('POST', '/admin/action-approvals', 'admin', { action: 'suspend_company', target_type: 'company', target_id: B }))
      .statusCode,
    403,
  );
  const ap = await call(
    'POST',
    '/admin/action-approvals',
    'senior',
    { action: 'suspend_company', target_type: 'company', target_id: B },
    'approveAdminAction',
  );
  assert.equal(ap.statusCode, 201);
  assert.equal((await call('POST', '/admin/actions', 'senior', { ...suspend, approval_token: ap.json().approval_token })).statusCode, 403);
  assert.equal((await call('POST', '/admin/actions', 'admin', { ...suspend, approval_token: ap.json().approval_token })).statusCode, 201);
  const st = await raw.query<{ status: string }>(`SELECT status::text FROM app.companies WHERE id = '${B}'`);
  assert.equal(st.rows[0]!.status, 'suspended');
});

test('PA8 a senior admin undoes an action once', async () => {
  assert.equal((await call('POST', `/admin/actions/${ids.hide}/revert`, 'admin')).statusCode, 403);
  assert.equal((await call('POST', `/admin/actions/${ids.hide}/revert`, 'senior2', undefined, 'revertAdminAction')).statusCode, 204);
  assert.equal((await call('POST', `/admin/actions/${ids.hide}/revert`, 'senior2')).statusCode, 409);
  assert.equal((await call('GET', '/public/jobs/pa-a', null)).statusCode, 200);
});

test('PA9 settings: admins read; only a senior admin changes known keys within limits', async () => {
  const g = await call('GET', '/admin/settings', 'admin', undefined, 'getPlatformSettings');
  assert.equal(g.json().coverage_threshold_pct, 60);
  assert.equal((await call('PATCH', '/admin/settings', 'admin', { coverage_threshold_pct: 50 })).statusCode, 403);
  assert.equal((await call('PATCH', '/admin/settings', 'senior', { nope: 1 })).statusCode, 400);
  assert.equal((await call('PATCH', '/admin/settings', 'senior', { coverage_threshold_pct: 150 })).statusCode, 400);
  const u = await call('PATCH', '/admin/settings', 'senior', { coverage_threshold_pct: 55 }, 'updatePlatformSettings');
  assert.equal(u.json().coverage_threshold_pct, 55);
  assert.equal((await call('GET', '/admin/settings', 'ownerA')).statusCode, 403);
});

test("PA10 audit logs: a company owner sees the company's own, with the platform unnamed; admins see all; pages by cursor", async () => {
  assert.equal((await call('GET', '/company/audit-log', 'recruiterA')).statusCode, 403);
  const a = await call('GET', '/company/audit-log', 'ownerA', undefined, 'getCompanyAuditLog');
  const rows = a.json() as Array<{ action: string; actor_name: string; id: string }>;
  assert.ok(rows.some((x) => x.action === 'admin.hide_job' && x.actor_name === 'Platform team'));
  assert.ok(rows.some((x) => x.action === 'candidate.view' && x.actor_name === 'Owner A'));
  assert.ok(!rows.some((x) => x.action === 'admin.suspend_company'), 'company B rows never show for A');
  const all = await call('GET', '/admin/audit-log?limit=2', 'admin', undefined, 'getAuditLogAdmin');
  assert.equal(all.json().length, 2);
  const next = await call('GET', `/admin/audit-log?limit=2&cursor=${all.json()[1].id}`, 'admin');
  assert.ok(Number(next.json()[0].id) < Number(all.json()[1].id));
  assert.ok(
    (await call('GET', '/admin/audit-log?limit=200', 'admin')).json().some((x: { actor_name: string }) => x.actor_name === 'Senior'),
  );
});
