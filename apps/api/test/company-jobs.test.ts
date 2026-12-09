// Phase 3, batch 1: company jobs and the admin review queue. Criteria J1-J11 in docs/phase-3/BATCH-1-JOBS.md (J12 is contract.test.ts).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { buildApp } from '../src/app.js';
import { candidateToken, inject, makeTestDb, staffToken, testClientIp, token, JWT_CFG, PEPPER, A, B, OWNER_A, RECRUITER_A, OWNER_B, CAND } from './helpers.js';
import type { Router } from '../src/types.js';

const MANAGER_A = 'a1000000-0000-0000-0000-000000000003';
const D = 'd0000000-0000-0000-0000-000000000004'; // a company still waiting for verification
const OWNER_D = 'd1000000-0000-0000-0000-000000000001';
const ADMIN = 'ad000000-0000-0000-0000-000000000001';
const ADMIN_OFF = 'ad000000-0000-0000-0000-000000000002';
const B_JOB = 'b2000000-0000-0000-0000-000000000001';

let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};

before(async () => {
  ({ raw } = await (async () => {
    const t = await makeTestDb();
    app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {} , async sendText() {} } });
    return t;
  })());
  await raw.exec(`
    INSERT INTO app.staff_users(id,company_id,full_name,email,role) VALUES ('${MANAGER_A}','${A}','Manager A','ma@a.test','dept_manager');
    INSERT INTO app.companies(id,name,status,verification) VALUES ('${D}','D','pending_verification','not_submitted');
    INSERT INTO app.staff_users(id,company_id,full_name,email,role) VALUES ('${OWNER_D}','${D}','Owner D','od@d.test','company_owner');
    INSERT INTO app.admin_users(id,full_name,email,status) VALUES ('${ADMIN}','Admin','admin@x.test','active'),('${ADMIN_OFF}','Off','off@x.test','disabled');
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by)
      VALUES ('${B_JOB}','${B}','b-live','sales','B job','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_B}');`);
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.managerA = await staffToken(MANAGER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
  tokens.ownerD = await staffToken(OWNER_D, D);
  tokens.cand = await candidateToken();
  tokens.admin = await token({ actor_kind: 'admin', sub: ADMIN });
  tokens.adminOff = await token({ actor_kind: 'admin', sub: ADMIN_OFF });
});

const call = (method: string, url: string, who: string | null, payload?: unknown) =>
  inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });

const input = (over: Record<string, unknown> = {}) => ({
  category: 'sales',
  title: 'مندوب مبيعات',
  description: 'بيع منتجات الشركة للعملاء في القاهرة',
  city: 'القاهرة',
  area: 'مدينة نصر',
  employment_type: 'full_time',
  workplace: 'onsite',
  schedule: { work_days: [0, 1, 2, 3, 4], start_time: '09:00', end_time: '17:00', weekly_hours: 40 },
  salary: { min: 8000, max: 12000, basis: 'net', show_in_ad: true },
  requirements: [
    { kind: 'must', text: 'خبرة مبيعات سنة على الأقل' },
    { kind: 'nice', text: 'رخصة قيادة', weight: 2 },
  ],
  screening_questions: [
    { qtype: 'yes_no', prompt: 'تقدر تبدأ خلال أسبوعين؟', required: true },
    { qtype: 'choice', prompt: 'المنطقة الأقرب ليك', options: ['شرق', 'غرب'] },
  ],
  ...over,
});
const create = async (who = 'ownerA', over: Record<string, unknown> = {}) => {
  const r = await call('POST', '/company/jobs', who, input(over));
  assert.equal(r.statusCode, 201, r.body);
  return r.json();
};
const publicSlugs = async () => ((await call('GET', '/public/jobs', null)).json().items as Array<{ slug: string }>).map((j) => j.slug);
const auditCount = async (action: string, id: string) =>
  ((await raw.query<{ n: number }>('SELECT count(*)::int AS n FROM app.audit_log WHERE action = $1 AND entity_id = $2', [action, id])).rows[0]!.n);
const publishAsAdmin = async (id: string) => {
  assert.equal((await call('POST', `/company/jobs/${id}/submit-for-review`, 'ownerA')).statusCode, 200);
  const r = await call('POST', `/admin/jobs/${id}/review`, 'admin', { decision: 'publish' });
  assert.equal(r.statusCode, 200, r.body);
};

test('J1 only owner and recruiter write company jobs; only an active admin reviews; no token is 401', async () => {
  assert.equal((await call('POST', '/company/jobs', null, input())).statusCode, 401);
  for (const who of ['managerA', 'cand', 'admin']) assert.equal((await call('POST', '/company/jobs', who, input())).statusCode, 403, who);
  assert.equal((await call('POST', '/company/jobs', 'recruiterA', input())).statusCode, 201);
  for (const who of ['ownerA', 'cand']) assert.equal((await call('GET', '/admin/jobs/review-queue', who)).statusCode, 403, who);
  assert.equal((await call('GET', '/admin/jobs/review-queue', 'adminOff')).statusCode, 401);
  assert.equal((await call('GET', '/company/jobs', 'admin')).statusCode, 403);
});

test('J1 the company comes from the token: a company_id in the body is ignored', async () => {
  const job = await create('ownerA', { company_id: B });
  const row = (await raw.query<{ company_id: string }>('SELECT company_id FROM app.jobs WHERE id = $1', [job.id])).rows[0]!;
  assert.equal(row.company_id, A);
});

test('J2 another company job answers 404 everywhere, and never shows in the list', async () => {
  for (const [m, u] of [['GET', ''], ['PATCH', ''], ['POST', '/submit-for-review'], ['POST', '/close']] as const) {
    const r = await call(m, `/company/jobs/${B_JOB}${u}`, 'ownerA', m === 'PATCH' ? input() : undefined);
    assert.equal(r.statusCode, 404, `${m} ${u}: ${r.body}`);
  }
  assert.equal((await call('GET', '/company/jobs/not-a-uuid', 'ownerA')).statusCode, 404);
  const ids = ((await call('GET', '/company/jobs', 'ownerA')).json() as Array<{ id: string }>).map((j) => j.id);
  assert.ok(!ids.includes(B_JOB));
  assert.equal((await raw.query(`SELECT 1 FROM app.jobs WHERE id = $1 AND status = 'published'`, [B_JOB])).rows.length, 1);
});

test('J3 create makes a draft with a generated slug, the caller as author, and children in order', async () => {
  const job = await create();
  assert.equal(job.status, 'draft');
  assert.match(job.slug, /^j-[a-z2-9]{10}$/);
  assert.equal(job.published_at, null);
  assert.deepEqual(job.requirements, [
    { kind: 'must', text: 'خبرة مبيعات سنة على الأقل', weight: 1, is_uncertain: false },
    { kind: 'nice', text: 'رخصة قيادة', weight: 2, is_uncertain: false },
  ]);
  assert.deepEqual(job.screening_questions, [
    { qtype: 'yes_no', prompt: 'تقدر تبدأ خلال أسبوعين؟', required: true },
    { qtype: 'choice', prompt: 'المنطقة الأقرب ليك', required: false, options: ['شرق', 'غرب'] },
  ]);
  assert.deepEqual(job.salary, { min: 8000, max: 12000, basis: 'net', structure: 'fixed', show_in_ad: true });
  assert.deepEqual(job.schedule, { work_days: [0, 1, 2, 3, 4], shift: 'none', is_must: false, start_time: '09:00', end_time: '17:00', weekly_hours: 40 });
  const row = (await raw.query<{ created_by: string }>('SELECT created_by FROM app.jobs WHERE id = $1', [job.id])).rows[0]!;
  assert.equal(row.created_by, OWNER_A);
  assert.ok(!(await publicSlugs()).includes(job.slug), 'a draft is not public');
});

test('J4 bad input is 400 before the database', async () => {
  const bad: Array<[string, Record<string, unknown>]> = [
    ['salary min 0', { salary: { min: 0, max: 100, basis: 'net' } }],
    ['salary max below min', { salary: { min: 9000, max: 8000, basis: 'net' } }],
    ['six must', { requirements: Array.from({ length: 6 }, (_, i) => ({ kind: 'must', text: `شرط ${i}` })) }],
    ['empty title', { title: '   ' }],
    ['unknown category', { category: 'astronaut' }],
    ['eight days', { schedule: { work_days: [0, 1, 2, 3, 4, 5, 6, 0], weekly_hours: 40 } }],
    ['start without end', { schedule: { work_days: [0], start_time: '09:00', weekly_hours: 8 } }],
    ['choice with one option', { screening_questions: [{ qtype: 'choice', prompt: 'اختار', options: ['واحد'] }] }],
  ];
  for (const [label, over] of bad) {
    const r = await call('POST', '/company/jobs', 'ownerA', input(over));
    assert.equal(r.statusCode, 400, label);
    assert.equal(r.json().code, 'invalid_input', label);
  }
});

test('J5 the list is newest first, filters by status, counts applications; a manager sees assigned jobs only', async () => {
  const one = await create('ownerA', { title: 'الأولى' });
  const two = await create('ownerA', { title: 'التانية' });
  const list = (await call('GET', '/company/jobs', 'ownerA')).json() as Array<{ id: string; status: string; counts: object }>;
  assert.equal(list[0]!.id, two.id);
  assert.equal(list[1]!.id, one.id);
  assert.deepEqual(list[0]!.counts, {});
  await call('POST', `/company/jobs/${one.id}/submit-for-review`, 'ownerA');
  const inReview = (await call('GET', '/company/jobs?status=pending_review', 'ownerA')).json() as Array<{ id: string }>;
  assert.ok(inReview.some((j) => j.id === one.id) && !inReview.some((j) => j.id === two.id));
  assert.equal((await call('GET', '/company/jobs?status=nonsense', 'ownerA')).statusCode, 400);

  assert.deepEqual((await call('GET', '/company/jobs', 'managerA')).json(), []);
  assert.equal((await call('GET', `/company/jobs/${two.id}`, 'managerA')).statusCode, 404);
  await raw.query('INSERT INTO app.staff_job_access(staff_id, job_id, company_id) VALUES ($1, $2, $3)', [MANAGER_A, two.id, A]);
  assert.deepEqual(((await call('GET', '/company/jobs', 'managerA')).json() as Array<{ id: string }>).map((j) => j.id), [two.id]);
  assert.equal((await call('GET', `/company/jobs/${two.id}`, 'managerA')).statusCode, 200);
});

test('J6 edit replaces content and children, keeps the slug and a draft status; the same body changes nothing', async () => {
  const job = await create();
  const r = await call('PATCH', `/company/jobs/${job.id}`, 'recruiterA', input({ title: 'مندوب مبيعات أول', requirements: [{ kind: 'must', text: 'خبرة سنتين' }], screening_questions: [] }));
  assert.equal(r.statusCode, 200, r.body);
  const edited = r.json();
  assert.equal(edited.slug, job.slug);
  assert.equal(edited.status, 'draft');
  assert.equal(edited.title, 'مندوب مبيعات أول');
  assert.deepEqual(edited.requirements, [{ kind: 'must', text: 'خبرة سنتين', weight: 1, is_uncertain: false }]);
  assert.deepEqual(edited.screening_questions, []);
  assert.equal(await auditCount('job.update', job.id), 1);
  const again = await call('PATCH', `/company/jobs/${job.id}`, 'recruiterA', input({ title: 'مندوب مبيعات أول', requirements: [{ kind: 'must', text: 'خبرة سنتين' }], screening_questions: [] }));
  assert.equal(again.statusCode, 200);
  assert.equal(await auditCount('job.update', job.id), 1, 'no change, no audit row');
  assert.equal((await call('PATCH', `/company/jobs/${job.id}`, 'managerA', input())).statusCode, 403);
});

test('J6 editing a published job sends it back to review and off the public list; unchanged stays published', async () => {
  const job = await create();
  await publishAsAdmin(job.id);
  assert.ok((await publicSlugs()).includes(job.slug));
  const same = await call('PATCH', `/company/jobs/${job.id}`, 'ownerA', input());
  assert.equal(same.json().status, 'published', 'the same content keeps it published');
  const changed = await call('PATCH', `/company/jobs/${job.id}`, 'ownerA', input({ salary: { min: 6000, max: 7000, basis: 'net' } }));
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal(changed.json().status, 'pending_review');
  assert.ok(!(await publicSlugs()).includes(job.slug), 'out of the public list until an admin publishes it again');
});

test('J6 requirements and questions are locked once candidates applied; closed jobs are not editable', async () => {
  const job = await create();
  await publishAsAdmin(job.id);
  await raw.exec(`
    INSERT INTO app.consent_texts(purpose,version,body_ar) VALUES ('application_processing','v1','نص') ON CONFLICT DO NOTHING;
    INSERT INTO app.consents(candidate_id,purpose,text_version) VALUES ('${CAND}','application_processing','v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.applications(candidate_id,job_id,company_id,method,status,application_source,submitted_at)
      VALUES ('${CAND}','${job.id}','${A}','cv','submitted','search',now());`);
  const r = await call('PATCH', `/company/jobs/${job.id}`, 'ownerA', input({ requirements: [{ kind: 'must', text: 'شرط جديد' }] }));
  assert.equal(r.statusCode, 409);
  assert.equal(r.json().code, 'job_requirements_locked');
  const title = await call('PATCH', `/company/jobs/${job.id}`, 'ownerA', input({ title: 'عنوان أوضح' }));
  assert.equal(title.statusCode, 200, 'other fields still change');
  assert.deepEqual(title.json().counts, { submitted: 1 });

  const closed = await call('POST', `/company/jobs/${job.id}/close`, 'ownerA');
  assert.equal(closed.statusCode, 200, closed.body);
  const edit = await call('PATCH', `/company/jobs/${job.id}`, 'ownerA', input({ title: 'تاني' }));
  assert.equal(edit.statusCode, 409);
  assert.equal(edit.json().code, 'job_not_editable');
});

test('J7 only a draft goes to review; a salary-at-interview job goes through its exception request', async () => {
  const job = await create();
  const r = await call('POST', `/company/jobs/${job.id}/submit-for-review`, 'ownerA');
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().status, 'pending_review');
  assert.equal(await auditCount('job.submit', job.id), 1);
  const again = await call('POST', `/company/jobs/${job.id}/submit-for-review`, 'ownerA');
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().code, 'job_not_draft');

  const other = await create();
  await raw.query('UPDATE app.jobs SET salary_at_interview = true, salary_min = NULL, salary_max = NULL, show_salary = false WHERE id = $1', [other.id]);
  const s = await call('POST', `/company/jobs/${other.id}/submit-for-review`, 'ownerA');
  assert.equal(s.statusCode, 409);
  assert.equal(s.json().code, 'salary_exception_required');
});

test('J8 closing answers the open applications and says how many; closing twice is 409', async () => {
  const job = await create();
  await publishAsAdmin(job.id);
  await raw.exec(`
    INSERT INTO app.consent_texts(purpose,version,body_ar) VALUES ('application_processing','v1','نص') ON CONFLICT DO NOTHING;
    INSERT INTO app.consents(candidate_id,purpose,text_version) VALUES ('${CAND}','application_processing','v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.applications(candidate_id,job_id,company_id,method,status,application_source,submitted_at)
      VALUES ('${CAND}','${job.id}','${A}','cv','under_review','search',now());`);
  assert.equal((await call('POST', `/company/jobs/${job.id}/close`, 'managerA')).statusCode, 403);
  const r = await call('POST', `/company/jobs/${job.id}/close`, 'recruiterA');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().status, 'closed');
  assert.equal(r.json().applications_answered, 1);
  assert.deepEqual(r.json().counts, { job_closed: 1 });
  assert.ok(!(await publicSlugs()).includes(job.slug));
  const twice = await call('POST', `/company/jobs/${job.id}/close`, 'recruiterA');
  assert.equal(twice.statusCode, 409);
  assert.equal(twice.json().code, 'job_not_closable');
});

test('J9 the queue shows every company in review, oldest first, with flags', async () => {
  const first = await create('ownerA', { title: 'قديمة', schedule: { work_days: [0, 1], weekly_hours: 16 }, requirements: [], salary: { min: 5000, max: 6000, basis: 'gross' } });
  await call('POST', `/company/jobs/${first.id}/submit-for-review`, 'ownerA');
  const fromD = await create('ownerD');
  await call('POST', `/company/jobs/${fromD.id}/submit-for-review`, 'ownerD');
  const r = await call('GET', '/admin/jobs/review-queue', 'admin');
  assert.equal(r.statusCode, 200);
  const queue = r.json() as Array<{ id: string; company_name: string; company_verification: string; flags: string[] }>;
  const iFirst = queue.findIndex((j) => j.id === first.id);
  const iD = queue.findIndex((j) => j.id === fromD.id);
  assert.ok(iFirst >= 0 && iD > iFirst, 'oldest first, both companies');
  assert.deepEqual(queue[iFirst]!.flags, ['no_working_hours_times', 'no_must_requirements', 'salary_hidden_from_ad']);
  assert.equal(queue[iD]!.company_name, 'D');
  assert.deepEqual(queue[iD]!.flags, ['company_not_verified']);
  assert.ok(queue.every((j) => j.id !== B_JOB), 'published jobs are not in the queue');
});

test('J10 publish puts a job on the public list; return needs a reason the company reads; rules still hold', async () => {
  const job = await create();
  await call('POST', `/company/jobs/${job.id}/submit-for-review`, 'ownerA');
  const noReason = await call('POST', `/admin/jobs/${job.id}/review`, 'admin', { decision: 'return_to_company' });
  assert.equal(noReason.statusCode, 400);
  const back = await call('POST', `/admin/jobs/${job.id}/review`, 'admin', { decision: 'return_to_company', reason_code: 'missing_hours', note: 'حدد مواعيد العمل' });
  assert.equal(back.statusCode, 200, back.body);
  assert.equal(back.json().status, 'draft');
  const seen = (await call('GET', `/company/jobs/${job.id}`, 'ownerA')).json();
  assert.equal(seen.review.decision, 'return_to_company');
  assert.equal(seen.review.reason_code, 'missing_hours');
  assert.equal(seen.review.note, 'حدد مواعيد العمل');
  const notInReview = await call('POST', `/admin/jobs/${job.id}/review`, 'admin', { decision: 'publish' });
  assert.equal(notInReview.statusCode, 409);
  assert.equal(notInReview.json().code, 'job_not_pending_review');

  await call('POST', `/company/jobs/${job.id}/submit-for-review`, 'ownerA');
  const ok = await call('POST', `/admin/jobs/${job.id}/review`, 'admin', { decision: 'publish' });
  assert.equal(ok.json().status, 'published');
  assert.ok(ok.json().published_at);
  assert.ok((await publicSlugs()).includes(job.slug));
  assert.equal(await auditCount('job.review', job.id), 2);
  assert.equal((await call('POST', `/admin/jobs/${job.id}/review`, 'ownerA', { decision: 'publish' })).statusCode, 403);
  assert.equal((await call('POST', '/admin/jobs/00000000-0000-0000-0000-000000000000/review', 'admin', { decision: 'publish' })).statusCode, 404);

  const fromD = await create('ownerD');
  await call('POST', `/company/jobs/${fromD.id}/submit-for-review`, 'ownerD');
  const unverified = await call('POST', `/admin/jobs/${fromD.id}/review`, 'admin', { decision: 'publish' });
  assert.equal(unverified.statusCode, 403);
  assert.equal(unverified.json().code, 'company_not_verified');
});

test('J10 a full plan cannot get one more published job', async () => {
  await raw.exec(`UPDATE app.company_subscriptions SET plan_code = 'basic' WHERE company_id = '${A}'`); // two open jobs
  const open = (await raw.query<{ n: number }>(`SELECT count(*)::int AS n FROM app.jobs WHERE company_id = '${A}' AND status = 'published'`)).rows[0]!.n;
  for (let i = open; i < 2; i++) await publishAsAdmin((await create()).id);
  const job = await create();
  await call('POST', `/company/jobs/${job.id}/submit-for-review`, 'ownerA');
  const r = await call('POST', `/admin/jobs/${job.id}/review`, 'admin', { decision: 'publish' });
  assert.equal(r.statusCode, 409);
  assert.equal(r.json().code, 'plan_open_jobs_limit');
  assert.equal((await call('GET', `/company/jobs/${job.id}`, 'ownerA')).json().status, 'pending_review', 'nothing changed');
});

test('J11 every write leaves an audit row naming the actor', async () => {
  const job = await create('recruiterA');
  const rows = (await raw.query<{ actor_kind: string; actor_id: string; company_id: string }>(
    `SELECT actor_kind, actor_id, company_id FROM app.audit_log WHERE action = 'job.create' AND entity_id = $1`, [job.id])).rows;
  assert.deepEqual(rows, [{ actor_kind: 'staff', actor_id: RECRUITER_A, company_id: A }]);
});

test('J3 C6 a requirement can be marked uncertain; it is kept and read back, and plain requirements default to false', async () => {
  const body = input({ requirements: [{ kind: 'must', text: 'رخصة قيادة', is_uncertain: true }, { kind: 'nice', text: 'إنجليزي' }] });
  const r = await call('POST', '/company/jobs', 'ownerA', body);
  assert.equal(r.statusCode, 201, r.body);
  assert.deepEqual(r.json().requirements.map((x: { is_uncertain: boolean }) => x.is_uncertain), [true, false]);
  const again = await call('PATCH', `/company/jobs/${r.json().id}`, 'ownerA', body);
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().status, 'draft');
});
