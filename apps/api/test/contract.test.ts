// Contract test: the API is checked against the OpenAPI documents in specs/openapi (package @hiring/contracts).
// The spec is the source of truth. A route the spec does not describe, a public/protected mismatch, or a response whose
// shape differs from the spec fails here.
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { checkRequestBody, checkResponse, loadSpec, normalizePath, type Operation } from '@hiring/contracts';
import { buildApp, PUBLIC_ROUTES } from '../src/app.js';
import type { Router } from '../src/types.js';
import { candidateToken, inject, makeTestDb, staffToken, testClientIp, token, JWT_CFG, PEPPER, A, OWNER_A, RECRUITER_A } from './helpers.js';

const spec = loadSpec();
const byKey = new Map(spec.operations.map((o) => [`${o.method} ${o.servedPath}`, o]));
const op = (id: string): Operation => {
  const o = spec.operations.find((x) => x.operationId === id);
  assert.ok(o, `operation ${id} is not in the spec`);
  return o;
};

const sent: Record<string, string> = {};
const ADMIN = 'ad000000-0000-0000-0000-0000000000c1';
let app: Router;
let rawDb: Awaited<ReturnType<typeof makeTestDb>>['raw'];
before(async () => {
  const { db, raw } = await makeTestDb();
  rawDb = raw;
  // One shown-salary job and one confidential job, so the public list is checked with real content, not only empty.
  for (const [slug, show, conf, at] of [['c-open', true, false, '2026-12-01T10:00:00Z'], ['c-conf', false, true, '2026-12-02T10:00:00Z']] as const) {
    await raw.exec(`INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,show_salary,confidential,status,published_at,created_by)
      VALUES ('${A}','${slug}','sales','وظيفة','وصف','القاهرة','full_time','onsite','{0,1,2}','09:00','17:00',40,8000,10000,'net',${show},${conf},'published','${at}','${OWNER_A}')`);
  }
  await raw.exec(`INSERT INTO app.admin_users(id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'admin@contract.test')`);
  app = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp(p, c) { sent[p] = c; } , async sendText() {} } });
});

// Only /v1 routes are the product contract; /health/* are operational endpoints outside it.
const implemented = () => {
  const seen = new Map<string, { method: string; path: string }>();
  for (const r of app.routes) {
    if (r.method === 'ALL' || !r.path.startsWith('/v1/')) continue;
    seen.set(`${r.method} ${normalizePath(r.path)}`, { method: r.method, path: normalizePath(r.path) });
  }
  return [...seen.entries()];
};

let ip = 0;
const freshIp = () => `10.30.${Math.floor(++ip / 250)}.${ip % 250}`;
async function call(operation: Operation, o: { url?: string; headers?: Record<string, string>; payload?: unknown }) {
  const res = await inject(app, { method: operation.method, url: o.url ?? operation.servedPath, headers: o.headers, payload: o.payload as object, remoteAddress: freshIp() });
  const contentType = res.headers['content-type'] ?? '';
  const body = res.body === '' ? undefined : contentType.includes('json') ? res.json() : res.body;
  return { status: res.statusCode, contentType, body };
}
const conforms = (operation: Operation, r: { status: number; contentType: string; body: unknown }) => {
  const v = checkResponse(operation, r.status, r.contentType, r.body);
  assert.ok(v.ok, `${operation.operationId} ${r.status}: ${v.errors.join('; ')}\nbody: ${JSON.stringify(r.body)}`);
};
/** Errors follow RFC 9457 everywhere (the spec says so once, globally), whether or not an operation lists each status. */
const isProblem = (r: { status: number; contentType: string; body: unknown }) => {
  const v = checkResponse(op('verifyOtp'), 401, r.contentType, r.body);
  assert.match(r.contentType, /application\/problem\+json/);
  assert.ok(v.ok, `${r.status} is not a valid problem document: ${v.errors.join('; ')}`);
};

test('C1 every /v1 route the API serves is described in the spec', () => {
  const missing = implemented().filter(([key]) => !byKey.has(key)).map(([key]) => key);
  assert.deepEqual(missing, [], `routes with no entry in specs/openapi: ${missing.join(', ')}`);
  assert.ok(implemented().length >= 7);
});
test('C2 a route is public in the API exactly when the spec says security: []', () => {
  for (const [key] of implemented()) {
    const o = byKey.get(key);
    if (!o) continue; // C1 reports it
    const apiKey = [...PUBLIC_ROUTES].find((r) => normalizePath(r) === key);
    assert.equal(Boolean(apiKey), o.public, `${key}: API public=${Boolean(apiKey)}, spec public=${o.public}`);
  }
});
test('C3 GET /plans matches the spec', async () => conforms(op('listPlans'), await call(op('listPlans'), {})));
test('C4 GET /me/application-quota matches the spec', async () => {
  const o = op('getMyApplicationQuota');
  conforms(o, await call(o, { headers: { authorization: `Bearer ${await candidateToken()}` } }));
});
test('C5 GET /employer/subscription matches the spec for the owner, and a non-owner gets a problem document', async () => {
  const o = op('getMySubscription');
  conforms(o, await call(o, { headers: { authorization: `Bearer ${await staffToken(OWNER_A, A)}` } }));
  const denied = await call(o, { headers: { authorization: `Bearer ${await staffToken(RECRUITER_A, A)}` } });
  assert.equal(denied.status, 403);
  conforms(o, denied);
});
test('C6 the sign-in flow matches the spec: request code, verify, refresh, logout', async () => {
  const phone = '+201100099001';
  const reqOp = op('requestOtp');
  const body = { phone_e164: phone };
  assert.ok(checkRequestBody(reqOp, 'application/json', body).ok);
  const r1 = await call(reqOp, { payload: body });
  assert.equal(r1.status, 202);
  conforms(reqOp, r1);

  const verifyOp = op('verifyOtp');
  const ok = await call(verifyOp, { payload: { phone_e164: phone, code: sent[phone] } });
  assert.equal(ok.status, 200);
  conforms(verifyOp, ok);
  const tokens = ok.body as { access_token: string; refresh_token: string; expires_in: number };
  assert.ok(tokens.access_token && tokens.refresh_token && Number.isInteger(tokens.expires_in));

  const bad = await call(verifyOp, { payload: { phone_e164: phone, code: '000000' } });
  assert.equal(bad.status, 401);
  conforms(verifyOp, bad);

  const refreshOp = op('refreshSession');
  const rf = await call(refreshOp, { payload: { refresh_token: tokens.refresh_token } });
  assert.equal(rf.status, 200);
  conforms(refreshOp, rf);

  const logoutOp = op('logout');
  const lo = await call(logoutOp, { payload: { refresh_token: (rf.body as { refresh_token: string }).refresh_token } });
  assert.equal(lo.status, 204);
  conforms(logoutOp, lo);
});
test('C7 request validation follows the spec: phone numbers the spec forbids are refused with 400', async () => {
  const o = op('requestOtp');
  for (const phone of ['12345', '+0123456789', '+201', 'not a phone', '+2011000990011234567']) {
    assert.ok(!checkRequestBody(o, 'application/json', { phone_e164: phone }).ok, `${phone} should be invalid in the spec`);
    const r = await call(o, { payload: { phone_e164: phone } });
    assert.equal(r.status, 400, `${phone} must be refused`);
    isProblem(r);
  }
});
test('C8 every error the API produces is a problem document the spec accepts', async () => {
  isProblem(await call(op('getMyApplicationQuota'), {})); // 401, no token
  const wrongKind = await call(op('getMyApplicationQuota'), { headers: { authorization: `Bearer ${await staffToken(OWNER_A, A)}` } });
  assert.equal(wrongKind.status, 403);
  isProblem(wrongKind);
  const nope = await call(op('listPlans'), { url: '/v1/does-not-exist', headers: { authorization: `Bearer ${await candidateToken()}` } });
  assert.equal(nope.status, 404);
  isProblem(nope);
});
test('C9 how much of the spec is built (informational): the rest is the plan', () => {
  const done = implemented().filter(([key]) => byKey.has(key)).length;
  console.log(`contract coverage: ${done} of ${spec.operations.length} operations in the spec are implemented`);
  assert.ok(done <= spec.operations.length);
});
test('C10 GET /public/jobs matches the spec, with jobs in it and for a filter that matches none, and a bad request', async () => {
  const full = await call(op('listPublicJobs'), {});
  assert.equal(full.status, 200);
  assert.equal((full.body as { items: unknown[] }).items.length, 2);
  conforms(op('listPublicJobs'), full);
  const empty = await call(op('listPublicJobs'), { url: '/v1/public/jobs?category=design' });
  assert.equal((empty.body as { items: unknown[] }).items.length, 0);
  conforms(op('listPublicJobs'), empty);
  const bad = await call(op('listPublicJobs'), { url: '/v1/public/jobs?limit=0' });
  assert.equal(bad.status, 400);
  isProblem(bad);
});
test('C11 company jobs and the admin review match the spec, through a whole life: create, edit, submit, review, close', async () => {
  const owner = { authorization: `Bearer ${await staffToken(OWNER_A, A)}` };
  const admin = { authorization: `Bearer ${await token({ actor_kind: 'admin', sub: ADMIN })}` };
  const body = {
    category: 'sales', title: 'مندوب', description: 'وصف', city: 'القاهرة', employment_type: 'full_time', workplace: 'onsite',
    schedule: { work_days: [0, 1, 2], start_time: '09:00', end_time: '17:00', weekly_hours: 24 },
    salary: { min: 7000, max: 9000, basis: 'net' },
    requirements: [{ kind: 'must', text: 'خبرة' }],
    screening_questions: [{ qtype: 'choice', prompt: 'المنطقة', options: ['شرق', 'غرب'], required: true }],
  };
  assert.ok(checkRequestBody(op('createJob'), 'application/json', body).ok);
  const created = await call(op('createJob'), { headers: owner, payload: body });
  assert.equal(created.status, 201);
  conforms(op('createJob'), created);
  const id = (created.body as { id: string }).id;
  const at = (o: Operation) => o.servedPath.replace('{id}', id);

  const list = await call(op('listCompanyJobs'), { headers: owner });
  assert.equal(list.status, 200);
  conforms(op('listCompanyJobs'), list);
  conforms(op('getCompanyJob'), await call(op('getCompanyJob'), { url: at(op('getCompanyJob')), headers: owner }));
  const edited = await call(op('updateJob'), { url: at(op('updateJob')), headers: owner, payload: { ...body, title: 'مندوب مبيعات' } });
  assert.equal(edited.status, 200);
  conforms(op('updateJob'), edited);
  const sub = await call(op('submitJobForReview'), { url: at(op('submitJobForReview')), headers: owner });
  assert.equal(sub.status, 200);
  conforms(op('submitJobForReview'), sub);

  const queue = await call(op('getJobReviewQueue'), { headers: admin });
  assert.equal(queue.status, 200);
  conforms(op('getJobReviewQueue'), queue);
  const back = await call(op('reviewJob'), { url: at(op('reviewJob')), headers: admin, payload: { decision: 'return_to_company', reason_code: 'unclear' } });
  assert.equal(back.status, 200);
  conforms(op('reviewJob'), back);
  const read = await call(op('getCompanyJob'), { url: at(op('getCompanyJob')), headers: owner });
  conforms(op('getCompanyJob'), read);
  assert.equal((read.body as { review: { decision: string } }).review.decision, 'return_to_company');

  const closed = await call(op('closeJob'), { url: at(op('closeJob')), headers: owner });
  assert.equal(closed.status, 200);
  conforms(op('closeJob'), closed);
  const denied = await call(op('reviewJob'), { url: at(op('reviewJob')), headers: owner, payload: { decision: 'publish' } });
  assert.equal(denied.status, 403);
  isProblem(denied);
  const invalid = await call(op('createJob'), { headers: owner, payload: { ...body, salary: { min: 0, max: 1, basis: 'net' } } });
  assert.equal(invalid.status, 400);
  isProblem(invalid);
});
test('C12 applying matches the spec: apply form, consent, one job, a batch, my applications, withdraw, consent withdrawal', async () => {
  const cand = { authorization: `Bearer ${await candidateToken()}` };
  const job = 'a2000000-0000-0000-0000-0000000000c1';
  const q = 'a3000000-0000-0000-0000-0000000000c1';
  const req = 'a5000000-0000-0000-0000-0000000000c1';
  const raw = rawDb;
  await raw.exec(`
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by)
      VALUES ('${job}','${A}','c-apply','sales','تقديم','وصف','القاهرة','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}');
    INSERT INTO app.screening_questions(id,job_id,company_id,stage,qtype,prompt,options,required,position)
      VALUES ('${q}','${job}','${A}','application','choice','الوردية','["صباحي","مسائي"]',true,0);
    INSERT INTO app.job_requirements(id,job_id,company_id,kind,text,is_uncertain) VALUES ('${req}','${job}','${A}','must','رخصة',true);
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.privacy_policy_versions(version,published_at) VALUES ('p1', now() - interval '1 day');`);
  const at = (o: Operation, id: string) => o.servedPath.replace('{id}', id);

  const form = await call(op('getApplyForm'), { url: at(op('getApplyForm'), job), headers: cand });
  assert.equal(form.status, 200);
  conforms(op('getApplyForm'), form);
  const consentBody = { purpose: 'application_processing', text_version: 'v1' };
  assert.ok(checkRequestBody(op('grantConsent'), 'application/json', consentBody).ok);
  const granted = await call(op('grantConsent'), { headers: cand, payload: consentBody });
  assert.equal(granted.status, 201);
  conforms(op('grantConsent'), granted);
  conforms(op('listMyConsents'), await call(op('listMyConsents'), { headers: cand }));

  const one = { job_id: job, idempotency_key: 'contract-0001', consent: { text_version: 'v1', policy_version: 'p1' },
    answers: [{ question_id: q, answer: 'صباحي' }], requirement_answers: [{ requirement_id: req, answer: true }], tracking: { application_source: 'search' } };
  assert.ok(checkRequestBody(op('createApplication'), 'application/json', one).ok);
  const created = await call(op('createApplication'), { headers: cand, payload: one });
  assert.equal(created.status, 201);
  conforms(op('createApplication'), created);
  const missing = await call(op('createApplication'), { headers: cand, payload: { ...one, job_id: 'a2000000-0000-0000-0000-0000000000c2', idempotency_key: 'contract-0002' } });
  isProblem(missing);
  const dup = await call(op('createApplication'), { headers: cand, payload: { ...one, idempotency_key: 'contract-0003' } });
  assert.equal(dup.status, 409);
  conforms(op('createApplication'), dup);
  const other = 'c0000000-0000-0000-0000-0000000000c2'; // no processing consent
  await raw.exec(`INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${other}','C2','+201100000099',now())`);
  const rejected = await call(op('createApplication'), {
    headers: { authorization: `Bearer ${await token({ actor_kind: 'candidate', sub: other, candidate_id: other })}` }, payload: one });
  assert.equal(rejected.status, 422);
  conforms(op('createApplication'), rejected);
  assert.equal((rejected.body as { code: string }).code, 'consent_required');

  const batch = { items: [{ ...one, idempotency_key: 'contract-0005' }, { job_id: 'a2000000-0000-0000-0000-0000000000c2', idempotency_key: 'contract-0006', consent: one.consent }] };
  assert.ok(checkRequestBody(op('createApplicationsBatch'), 'application/json', batch).ok);
  const b = await call(op('createApplicationsBatch'), { headers: cand, payload: batch });
  assert.equal(b.status, 200);
  conforms(op('createApplicationsBatch'), b);
  const tooMany = await call(op('createApplicationsBatch'), { headers: cand, payload: { items: [] } });
  assert.equal(tooMany.status, 400);
  isProblem(tooMany);

  const mine = await call(op('listMyApplications'), { headers: cand });
  conforms(op('listMyApplications'), mine);
  const appId = (created.body as { id: string }).id;
  const w = await call(op('withdrawApplication'), { url: at(op('withdrawApplication'), appId), headers: cand });
  assert.equal(w.status, 200);
  conforms(op('withdrawApplication'), w);
  const w2 = await call(op('withdrawApplication'), { url: at(op('withdrawApplication'), appId), headers: cand });
  assert.equal(w2.status, 409);
  conforms(op('withdrawApplication'), w2);
  const cw = await call(op('withdrawConsent'), { url: at(op('withdrawConsent'), (granted.body as { id: string }).id), headers: cand });
  assert.equal(cw.status, 200);
  conforms(op('withdrawConsent'), cw);
});
test('C13 the company side of applications matches the spec: list, shortlist, detail, stage, contact, reasons', async () => {
  const raw = rawDb;
  const owner = { authorization: `Bearer ${await staffToken(OWNER_A, A)}` };
  const job = 'a2000000-0000-0000-0000-0000000000d1';
  const appId = 'a4000000-0000-0000-0000-0000000000d1';
  const cand = 'c0000000-0000-0000-0000-0000000000d1';
  await raw.exec(`
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by)
      VALUES ('${job}','${A}','c-applicants','sales','متقدمين','وصف','القاهرة','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}');
    INSERT INTO app.job_requirements(job_id,company_id,kind,text) VALUES ('${job}','${A}','must','خبرة');
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${cand}','منى علي','+201100000077',now());
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','c13','نص', now() - interval '2 days') ON CONFLICT DO NOTHING;
    INSERT INTO app.consents(candidate_id,purpose,text_version) VALUES ('${cand}','application_processing','c13');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at)
      VALUES ('${appId}','${cand}','${job}','${A}','cv','submitted','direct',now());`);
  const at = (o: Operation, id: string) => o.servedPath.replace('{id}', id);

  const list = await call(op('listJobApplications'), { url: at(op('listJobApplications'), job), headers: owner });
  assert.equal(list.status, 200);
  conforms(op('listJobApplications'), list);
  conforms(op('listRejectionReasons'), await call(op('listRejectionReasons'), { headers: owner }));
  const detail = await call(op('getApplicationForCompany'), { url: at(op('getApplicationForCompany'), appId), headers: owner });
  assert.equal(detail.status, 200);
  conforms(op('getApplicationForCompany'), detail);
  const locked = await call(op('unlockContact'), { url: at(op('unlockContact'), appId), headers: owner });
  assert.equal(locked.status, 409);
  conforms(op('unlockContact'), locked);
  const body = { to_status: 'shortlisted' };
  assert.ok(checkRequestBody(op('changeApplicationStage'), 'application/json', body).ok);
  const moved = await call(op('changeApplicationStage'), { url: at(op('changeApplicationStage'), appId), headers: owner, payload: body });
  assert.equal(moved.status, 200);
  conforms(op('changeApplicationStage'), moved);
  const refused = await call(op('changeApplicationStage'), { url: at(op('changeApplicationStage'), appId), headers: owner, payload: { to_status: 'rejected' } });
  assert.equal(refused.status, 400);
  conforms(op('changeApplicationStage'), refused);
  const shortlist = await call(op('getShortlist'), { url: at(op('getShortlist'), job), headers: owner });
  assert.equal((shortlist.body as unknown[]).length, 1);
  conforms(op('getShortlist'), shortlist);
  const contact = await call(op('unlockContact'), { url: at(op('unlockContact'), appId), headers: owner });
  assert.equal(contact.status, 200);
  conforms(op('unlockContact'), contact);
  const missing = await call(op('getApplicationForCompany'), { url: at(op('getApplicationForCompany'), 'a4000000-0000-0000-0000-0000000000ff'), headers: owner });
  assert.equal(missing.status, 404);
  conforms(op('getApplicationForCompany'), missing);
});

test('C9 the admin company list matches the spec and is for admins only', async () => {
  const ok = await call(op('listCompanies'), { headers: { authorization: `Bearer ${await token({ actor_kind: 'admin', sub: ADMIN })}` } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  conforms(op('listCompanies'), ok);
  assert.ok((ok.body as { id: string; owner_email: string | null }[]).some((r) => r.id === A && r.owner_email));
  const staff = await call(op('listCompanies'), { headers: { authorization: `Bearer ${await staffToken(OWNER_A, A)}` } });
  assert.equal(staff.status, 403);
});
