// Phase 3, batch 9: pilot operations, part 1. Criteria PO1-PO12 in docs/phase-3/BATCH-9-PILOT-OPERATIONS.md.
// The database rules are in supabase/tests/pilot_operations_test.sql (P1-P21). Every response here is also checked against the spec.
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

const ADMIN = 'ad000000-0000-0000-0000-0000000000d1';
const MANAGER_A = 'a1000000-0000-0000-0000-000000000003';
const CAND2 = 'c0000000-0000-0000-0000-000000000020';
const JOB = 'a2000000-0000-0000-0000-000000000001';
const APP_SHORT = 'a4000000-0000-0000-0000-000000000001';
const APP_NEW = 'a4000000-0000-0000-0000-000000000002';
const FACT = 'f0000000-0000-0000-0000-000000000001';
const FACT_VERIFIED = 'f0000000-0000-0000-0000-000000000002';
const FACT_OTHER = 'f0000000-0000-0000-0000-000000000003';

const spec = loadSpec();
let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};

async function call(method: string, url: string, who: string | null, payload?: unknown, operationId?: string) {
  const r = await inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });
  if (operationId && r.statusCode < 300) {
    const op = spec.operations.find((o) => o.operationId === operationId);
    assert.ok(op, operationId);
    const body = r.body === '' ? undefined : r.json();
    const v = checkResponse(op, r.statusCode, r.headers['content-type'] ?? '', body);
    assert.ok(v.ok, `${operationId}: ${v.errors.join('; ')}\n${r.body}`);
  }
  return r;
}

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({
    db: t.db,
    jwt: JWT_CFG,
    clientIp: testClientIp,
    otpPepper: PEPPER,
    webBaseUrl: 'https://jobs.test',
    sms: { async sendOtp() {}, async sendText() {} },
  });
  await raw.exec(`
    INSERT INTO app.admin_users(id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'admin@po.test');
    INSERT INTO app.staff_users(id,company_id,full_name,email,role) VALUES ('${MANAGER_A}','${A}','Manager A','ma@a.test','dept_manager');
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${CAND2}','Omar','+201100000020',now());
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,area,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,show_salary,confidential,status,published_at,created_by) VALUES
      ('${JOB}','${A}','po-open','sales','Sales rep','Sell things','Cairo','Nasr City','full_time','onsite','{0,1,2}',40,8000,9000,'net',true,false,'published',now(),'${OWNER_A}'),
      ('a2000000-0000-0000-0000-000000000002','${A}','po-secret','sales','Secret','...','Cairo',NULL,'part_time','remote','{0,1,2}',20,6000,7000,'net',false,true,'published',now(),'${OWNER_A}'),
      ('a2000000-0000-0000-0000-000000000003','${A}','po-closed','sales','Closed','...','Cairo',NULL,'full_time','onsite','{0,1,2}',40,8000,9000,'net',true,false,'closed',now() - interval '9 days','${OWNER_A}'),
      ('a2000000-0000-0000-0000-000000000004','${A}','po-draft','sales','Draft','...','Cairo',NULL,'full_time','onsite','{0,1,2}',40,8000,9000,'net',true,false,'draft',NULL,'${OWNER_A}');
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id,purpose,text_version) VALUES ('${CAND}','application_processing','v1'), ('${CAND2}','application_processing','v1');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
      ('${APP_SHORT}','${CAND}','${JOB}','${A}','cv','shortlisted','direct',now() - interval '2 days'),
      ('${APP_NEW}','${CAND2}','${JOB}','${A}','cv','submitted','direct',now());
    INSERT INTO app.application_status_history(application_id,company_id,from_status,to_status,changed_by_kind,changed_by,changed_at)
      VALUES ('${APP_SHORT}','${A}','submitted','shortlisted','staff','${OWNER_A}', now() - interval '1 day');
    INSERT INTO app.profile_facts(id,candidate_id,fact_type,value,source,status) VALUES
      ('${FACT}','${CAND}','skill','{"name":"Excel"}','cv','extracted'),
      ('${FACT_VERIFIED}','${CAND}','language','{"name":"English"}','human_verified','verified'),
      ('${FACT_OTHER}','${CAND2}','skill','{"name":"Word"}','cv','extracted');`);
  tokens.cand = await candidateToken();
  tokens.cand2 = await token({ actor_kind: 'candidate', sub: CAND2, candidate_id: CAND2 });
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.managerA = await staffToken(MANAGER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
  tokens.admin = await token({ actor_kind: 'admin', sub: ADMIN });
});

test('PO1 anyone reads the 12 sectors, focus first', async () => {
  const r = await call('GET', '/public/categories', null, undefined, 'listCategories');
  assert.equal(r.statusCode, 200);
  const items = r.json();
  assert.equal(items.length, 12);
  assert.equal(items[0].category, 'social_media');
  assert.equal(items[0].track, 'focus');
  assert.equal(items[11].track, 'office');
});

test('PO2 the public job page: details and a JobPosting; a confidential job has none; closed is 410, unknown or draft is 404', async () => {
  const r = await call('GET', '/public/jobs/po-open', null, undefined, 'getPublicJob');
  assert.equal(r.statusCode, 200, r.body);
  const j = r.json();
  assert.equal(j.title, 'Sales rep');
  assert.equal(j.fit_hint, null);
  assert.equal(j.job_posting_jsonld['@type'], 'JobPosting');
  assert.equal(j.job_posting_jsonld.hiringOrganization.name, 'A');
  assert.equal(j.job_posting_jsonld.employmentType, 'FULL_TIME');
  assert.equal(j.job_posting_jsonld.baseSalary.currency, 'EGP');
  assert.equal(j.job_posting_jsonld.url, 'https://jobs.test/jobs/po-open');
  const secret = (await call('GET', '/public/jobs/po-secret', null, undefined, 'getPublicJob')).json();
  assert.equal(secret.company_name, null);
  assert.equal(secret.job_posting_jsonld, null);
  assert.equal((await call('GET', '/public/jobs/po-closed', null)).statusCode, 410);
  assert.equal((await call('GET', '/public/jobs/po-draft', null)).statusCode, 404);
  assert.equal((await call('GET', '/public/jobs/nope', null)).statusCode, 404);
  assert.equal((await call('GET', '/public/jobs/BAD%20SLUG', null)).statusCode, 404);
});

test('PO3 a company leaves a lead with no login; a bad phone is 400; only admins list leads', async () => {
  const body = { company_name: 'Lead Co', contact_name: 'Ali', phone: '+201000000099', need: 'Two sales reps' };
  assert.equal((await call('POST', '/public/company-leads', null, body, 'createCompanyLead')).statusCode, 202);
  assert.equal((await call('POST', '/public/company-leads', null, body)).statusCode, 202); // a retry: still one lead
  assert.equal((await call('POST', '/public/company-leads', null, { ...body, phone: '0100' })).statusCode, 400);
  assert.equal((await call('GET', '/admin/company-leads', 'ownerA')).statusCode, 403);
  const r = await call('GET', '/admin/company-leads', 'admin', undefined, 'listCompanyLeads');
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().length, 1);
  assert.equal(r.json()[0].status, 'new');
});

test('PO4 an admin creates a company and its owner; the owner sets a password once and can log in', async () => {
  const leadId = (await call('GET', '/admin/company-leads', 'admin')).json()[0].id;
  assert.equal((await call('POST', '/admin/companies', 'ownerA', { name: 'X', owner_email: 'x@x.test', owner_name: 'X' })).statusCode, 403);
  const r = await call(
    'POST',
    '/admin/companies',
    'admin',
    { name: 'New Co', owner_email: 'Owner@New.test', owner_name: 'New Owner', lead_id: leadId },
    'createCompany',
  );
  assert.equal(r.statusCode, 201, r.body);
  const created = r.json();
  assert.match(created.setup_link, /^https:\/\/jobs\.test\/staff\/setup\/[A-Za-z0-9_-]{43}$/);
  assert.equal((await call('GET', '/admin/company-leads?status=converted', 'admin')).json().length, 1);
  assert.equal(
    (await call('POST', '/admin/companies', 'admin', { name: 'Dup', owner_email: 'oa@a.test', owner_name: 'Y' })).statusCode,
    409,
  );

  const tok = created.setup_link.split('/').pop();
  assert.equal((await call('POST', '/auth/staff/password-setup', null, { token: tok, password: 'short' })).statusCode, 400);
  assert.equal(
    (await call('POST', '/auth/staff/password-setup', null, { token: tok, password: 'a long enough secret' }, 'setStaffPassword'))
      .statusCode,
    204,
  );
  assert.equal((await call('POST', '/auth/staff/password-setup', null, { token: tok, password: 'another long secret' })).statusCode, 410);
  const login = await call('POST', '/auth/staff/login', null, { email: 'owner@new.test', password: 'a long enough secret' });
  assert.equal(login.statusCode, 200, login.body);
  assert.ok(login.json().access_token);
});

test('PO5 a new setup link replaces the old one', async () => {
  const r = await call('POST', '/admin/companies', 'admin', { name: 'Two Co', owner_email: 'two@two.test', owner_name: 'Two' });
  const first = r.json().setup_link.split('/').pop();
  const again = await call('POST', `/admin/staff/${r.json().owner_staff_id}/setup-link`, 'admin', undefined, 'issueStaffSetupLink');
  assert.equal(again.statusCode, 201);
  assert.equal(
    (await call('POST', '/auth/staff/password-setup', null, { token: first, password: 'a long enough secret' })).statusCode,
    410,
  );
  const second = again.json().setup_link.split('/').pop();
  assert.equal(
    (await call('POST', '/auth/staff/password-setup', null, { token: second, password: 'a long enough secret' })).statusCode,
    204,
  );
  assert.equal((await call('POST', `/admin/staff/${CAND}/setup-link`, 'admin')).statusCode, 404);
});

test('PO6 share links: a published job gets one tagged link per channel; owner or recruiter only; not for a draft', async () => {
  const r = await call('GET', `/company/jobs/${JOB}/share-links`, 'recruiterA', undefined, 'getJobShareLinks');
  assert.equal(r.statusCode, 200);
  const links = r.json();
  assert.deepEqual(Object.keys(links).sort(), ['facebook', 'instagram', 'linkedin', 'other', 'sms', 'telegram', 'whatsapp']);
  assert.equal(links.whatsapp, 'https://jobs.test/jobs/po-open?utm_source=whatsapp&utm_medium=messaging&utm_campaign=job_po-open');
  assert.equal((await call('GET', '/company/jobs/a2000000-0000-0000-0000-000000000004/share-links', 'ownerA')).statusCode, 410);
  assert.equal((await call('GET', `/company/jobs/${JOB}/share-links`, 'managerA')).statusCode, 403);
  assert.equal((await call('GET', `/company/jobs/${JOB}/share-links`, 'ownerB')).statusCode, 404);
});

test('PO7 the final decision: owner or recruiter, from the shortlist on, once; hiring returns the 90-day check date', async () => {
  const hire = { decision: 'hired', start_date: '2027-01-10', targets_agreed: 'Two campaigns a month' };
  assert.equal((await call('POST', `/company/applications/${APP_SHORT}/decision`, 'managerA', hire)).statusCode, 403);
  assert.equal((await call('POST', `/company/applications/${APP_SHORT}/decision`, 'ownerB', hire)).statusCode, 404);
  assert.equal((await call('POST', `/company/applications/${APP_NEW}/decision`, 'ownerA', hire)).statusCode, 422);
  assert.equal((await call('POST', `/company/applications/${APP_SHORT}/decision`, 'ownerA', { decision: 'hired' })).statusCode, 422);
  const r = await call('POST', `/company/applications/${APP_SHORT}/decision`, 'recruiterA', hire, 'recordDecision');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().status, 'hired');
  assert.equal(r.json().outcome_check_due, '2027-04-10');
  assert.equal(
    (await call('POST', `/company/applications/${APP_SHORT}/decision`, 'ownerA', { decision: 'rejected', reason_code: 'other' }))
      .statusCode,
    409,
  );
  const due = await raw.query<{ due_at: string }>(`SELECT due_at::text FROM app.hire_outcomes`);
  assert.deepEqual(due.rows, [{ due_at: '2027-04-10' }]);
});

test('PO8 the candidate reads and edits their profile; the phone never changes here', async () => {
  const r = await call('GET', '/me/profile', 'cand', undefined, 'getMyProfile');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().facts.length, 2);
  assert.equal(r.json().completeness_pct, 33); // name and a verified fact of 6
  const u = await call(
    'PATCH',
    '/me/profile',
    'cand',
    { city: 'Giza', area: 'Dokki', job_search_status: 'immediate', email: 'C@Mail.test' },
    'updateMyProfile',
  );
  assert.equal(u.statusCode, 200, u.body);
  assert.equal(u.json().city, 'Giza');
  assert.equal(u.json().email, 'c@mail.test');
  assert.equal(u.json().completeness_pct, 100);
  assert.equal(u.json().needs_refresh, false);
  assert.equal((await call('PATCH', '/me/profile', 'cand', { phone_e164: '+201100000099' })).statusCode, 400);
  assert.equal((await call('PATCH', '/me/profile', 'cand', {})).statusCode, 400);
  assert.equal((await call('GET', '/me/profile', 'ownerA')).statusCode, 403);
});

test("PO9 facts: confirm and correct their own; a verified fact cannot be corrected; another candidate's fact is 404", async () => {
  const c1 = await call('PATCH', `/me/facts/${FACT}`, 'cand', { action: 'confirm' }, 'confirmOrCorrectFact');
  assert.equal(c1.json().status, 'candidate_confirmed');
  const c2 = await call(
    'PATCH',
    `/me/facts/${FACT}`,
    'cand',
    { action: 'correct', value: { name: 'Excel (advanced)' } },
    'confirmOrCorrectFact',
  );
  assert.equal(c2.json().status, 'candidate_corrected');
  assert.deepEqual(c2.json().value, { name: 'Excel (advanced)' });
  assert.equal((await call('PATCH', `/me/facts/${FACT}`, 'cand', { action: 'correct' })).statusCode, 400);
  assert.equal(
    (await call('PATCH', `/me/facts/${FACT_VERIFIED}`, 'cand', { action: 'correct', value: { name: 'French' } })).statusCode,
    403,
  );
  assert.equal((await call('PATCH', `/me/facts/${FACT_VERIFIED}`, 'cand', { action: 'confirm' })).json().status, 'verified');
  assert.equal((await call('PATCH', `/me/facts/${FACT_OTHER}`, 'cand', { action: 'delete' })).statusCode, 404);
  assert.equal((await call('PATCH', `/me/facts/${FACT}`, 'cand', { action: 'delete' })).statusCode, 200);
  assert.equal((await call('GET', '/me/profile', 'cand')).json().facts.length, 1);
});

test('PO10 the dashboard counts what happened: time to shortlist, new applications, retention only when measured', async () => {
  assert.equal((await call('GET', '/company/dashboard', 'managerA')).statusCode, 403);
  const r = await call('GET', '/company/dashboard', 'ownerA', undefined, 'getCompanyDashboard');
  assert.equal(r.statusCode, 200, r.body);
  const d = r.json();
  assert.equal(d.time_to_qualified_shortlist_days, 1);
  assert.equal(d.baseline_time_to_shortlist_days, null);
  assert.equal(d.hr_hours_saved, null);
  assert.equal(d.interview_attendance_pct, null);
  assert.equal(d.retention_90d, null);
  assert.deepEqual(d.action_items, [{ kind: 'new_applications', count: 1, link: '/company/applications?status=submitted' }]);
  assert.equal(d.jobs.length, 2); // the two published jobs
  const open = d.jobs.find((j: { id: string }) => j.id === JOB);
  assert.deepEqual({ a: open.applications, n: open.new_applications, s: open.shortlisted }, { a: 2, n: 1, s: 1 }); // the hire counts as shortlisted on
  const b = (await call('GET', '/company/dashboard', 'ownerB')).json();
  assert.deepEqual(b.jobs, []);
  assert.deepEqual(b.action_items, []);
});

test('PO-H hire results: pending until the 90-day check is filled; the result comes from the database definition', async () => {
  const list = await call('GET', '/company/hire-results', 'ownerA', undefined, 'listHireResults');
  assert.equal(list.statusCode, 200, list.body);
  assert.deepEqual(list.json().counts, { pending: 1 });
  const id = list.json().items[0].decision_id;
  assert.equal((await call('GET', '/company/hire-results', 'managerA')).statusCode, 403);
  assert.deepEqual((await call('GET', '/company/hire-results', 'ownerB')).json().items, []);

  const good = { still_employed: true, passed_probation: 'yes', met_targets: 'partially' };
  assert.equal((await call('PUT', `/company/hire-outcomes/${id}`, 'ownerB', good)).statusCode, 404);
  assert.equal((await call('PUT', `/company/hire-outcomes/${id}`, 'ownerA', { still_employed: false })).statusCode, 400);
  assert.equal((await call('PUT', `/company/hire-outcomes/${id}`, 'recruiterA', good, 'submitHireOutcome')).statusCode, 200);
  assert.deepEqual((await call('GET', '/company/hire-results', 'ownerA')).json().counts, { retained_successful: 1 });

  const gone = { still_employed: false, left_by: 'employee', leave_reason: 'better_offer', met_targets: 'yes' };
  assert.equal((await call('PUT', `/company/hire-outcomes/${id}`, 'ownerA', gone)).statusCode, 200);
  assert.deepEqual((await call('GET', '/company/hire-results?result=not_retained', 'ownerA')).json().items.length, 1);
});

