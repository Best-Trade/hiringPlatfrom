// Phase 3, batch 2: applying to jobs and multi-apply. Criteria A1-A16 in docs/phase-3/BATCH-2-APPLY.md (A17 is contract.test.ts).
// Database-only rules (parallel quota lock, consent withdrawal cascade details) are in supabase/tests/apply_flow_test.sql.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { buildApp } from '../src/app.js';
import { itemHash } from '../src/modules/applications/index.js';
import { candidateToken, inject, makeTestDb, staffToken, token, testClientIp, JWT_CFG, PEPPER, A, B, OWNER_A, OWNER_B, CAND } from './helpers.js';
import type { Router } from '../src/types.js';

const CAND2 = 'c0000000-0000-0000-0000-000000000020';
const ADMIN = 'ad000000-0000-0000-0000-000000000001';
const A1 = 'a2000000-0000-0000-0000-000000000001'; // questions + an uncertain requirement
const A9 = 'a2000000-0000-0000-0000-000000000009'; // closed
const Q_YES = 'a3000000-0000-0000-0000-000000000001';
const Q_CHOICE = 'a3000000-0000-0000-0000-000000000002';
const Q_TEXT = 'a3000000-0000-0000-0000-000000000003';
const R_UNSURE = 'a5000000-0000-0000-0000-000000000001';
const b = (n: number) => `b2000000-0000-0000-0000-00000000000${n}`;

let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {} , async sendText() {} } });
  await raw.exec(`
    INSERT INTO app.admin_users(id,full_name,email,status) VALUES ('${ADMIN}','Admin','admin@x.test','active');
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${CAND2}','C2','+201100000020',now());
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,show_salary,status,published_at,created_by) VALUES
      ('${A1}','${A}','a-1','sales','A1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net',true,'published',now() - interval '1 hour','${OWNER_A}'),
      ('${A9}','${A}','a-9','sales','A9','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net',false,'closed',now() - interval '1 hour','${OWNER_A}');
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by)
      SELECT ('b2000000-0000-0000-0000-00000000000' || n)::uuid, '${B}', 'b-' || n, 'sales', 'B' || n, '...', 'Cairo', 'full_time', 'onsite', '{0,1,2}', 40,
             8000, 9000, 'net', 'published', now() - interval '1 hour', '${OWNER_B}' FROM generate_series(1, 7) n;
    INSERT INTO app.screening_questions(id,job_id,company_id,stage,qtype,prompt,options,required,position) VALUES
      ('${Q_YES}','${A1}','${A}','application','yes_no','Start now?',NULL,true,0),
      ('${Q_CHOICE}','${A1}','${A}','application','choice','Shift?','["morning","evening"]',true,1),
      ('${Q_TEXT}','${A1}','${A}','application','text','Notes',NULL,false,2);
    INSERT INTO app.job_requirements(id,job_id,company_id,kind,text,is_uncertain,position) VALUES
      ('${R_UNSURE}','${A1}','${A}','must','Driving licence',true,0);
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES
      ('application_processing','v1','قديم', now() - interval '10 days'), ('application_processing','v2','نص الموافقة', now() - interval '1 day');
    INSERT INTO app.privacy_policy_versions(version,url,published_at) VALUES ('p1','https://example.test/privacy', now() - interval '1 day');`);
  tokens.cand = await candidateToken();
  tokens.cand2 = await token({ actor_kind: 'candidate', sub: CAND2, candidate_id: CAND2 });
  tokens.expired = await token({ actor_kind: 'candidate', sub: CAND, candidate_id: CAND }, { exp: '-1m' });
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
  tokens.admin = await token({ actor_kind: 'admin', sub: ADMIN });
});

const call = (method: string, url: string, who: string | null, payload?: unknown) =>
  inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });

let keyN = 0;
const item = (job_id: string, over: Record<string, unknown> = {}) => ({
  job_id, idempotency_key: `test-key-${String(++keyN).padStart(4, '0')}`, consent: { text_version: 'v2', policy_version: 'p1' }, ...over,
});
const a1Answers = {
  answers: [{ question_id: Q_YES, answer: true }, { question_id: Q_CHOICE, answer: 'evening' }, { question_id: Q_TEXT, answer: 'شكرًا' }],
  requirement_answers: [{ requirement_id: R_UNSURE, answer: false }],
};

test('A1 staff and admins get 403, no token or an expired token gets 401, on every candidate route', async () => {
  const routes: Array<[string, string, unknown?]> = [
    ['GET', `/me/jobs/${A1}/apply-form`], ['GET', '/me/applications'], ['POST', '/me/applications', item(b(1))],
    ['POST', '/me/applications/batch', { items: [item(b(1))] }], ['POST', `/me/applications/${A1}/withdraw`],
    ['GET', '/me/consents'], ['POST', '/me/consents', { purpose: 'application_processing', text_version: 'v2' }],
    ['POST', `/me/consents/${A1}/withdraw`],
  ];
  for (const [m, u, p] of routes) {
    for (const who of ['ownerA', 'admin']) assert.equal((await call(m, u, who, p)).statusCode, 403, `${who} ${m} ${u}`);
    assert.equal((await call(m, u, null, p)).statusCode, 401, `anonymous ${m} ${u}`);
    assert.equal((await call(m, u, 'expired', p)).statusCode, 401, `expired ${m} ${u}`);
  }
  assert.equal(Number((await raw.query<{ n: number }>('SELECT count(*)::int AS n FROM app.applications')).rows[0]!.n), 0, 'nothing partial');
});

test('A2 the apply form shows questions, uncertain requirements, versions and quota, and never a score; closed 410, unknown 404', async () => {
  const r = await call('GET', `/me/jobs/${A1}/apply-form`, 'cand');
  assert.equal(r.statusCode, 200);
  const f = r.json();
  assert.deepEqual(f.questions.map((q: { id: string }) => q.id), [Q_YES, Q_CHOICE, Q_TEXT]);
  assert.deepEqual(f.questions[1].options, ['morning', 'evening']);
  assert.deepEqual(f.confirm_requirements.map((q: { id: string }) => q.id), [R_UNSURE]);
  assert.equal(f.consent.text_version, 'v2');
  assert.equal(f.consent.policy_version, 'p1');
  assert.equal(f.consent.has_active_consent, false);
  assert.equal(f.already_applied, false);
  assert.equal(f.quota.weekly_limit, 5);
  assert.doesNotMatch(r.body, /score|percent|match/i);
  assert.equal((await call('GET', `/me/jobs/${A9}/apply-form`, 'cand')).statusCode, 410);
  assert.equal((await call('GET', '/me/jobs/a2000000-0000-0000-0000-0000000000ff/apply-form', 'cand')).statusCode, 404);
  assert.equal((await call('GET', '/me/jobs/not-a-uuid/apply-form', 'cand')).statusCode, 404);
});

test('A7 without the processing consent an item is rejected with consent_required', async () => {
  const r = await call('POST', '/me/applications', 'cand', item(b(1)));
  assert.equal(r.statusCode, 422);
  assert.equal(r.json().code, 'consent_required');
});

let consentId = '';
test('A3 the processing consent is granted with the version in force; again returns the same; old version and other purposes 422', async () => {
  assert.equal((await call('POST', '/me/consents', 'cand', { purpose: 'application_processing', text_version: 'v1' })).json().code, 'consent_text_not_current');
  const r = await call('POST', '/me/consents', 'cand', { purpose: 'application_processing', text_version: 'v2' });
  assert.equal(r.statusCode, 201);
  consentId = r.json().id;
  assert.equal(r.json().text_version, 'v2');
  assert.equal(r.json().withdrawn_at, null);
  const again = await call('POST', '/me/consents', 'cand', { purpose: 'application_processing', text_version: 'v2' });
  assert.equal(again.json().id, consentId);
  const other = await call('POST', '/me/consents', 'cand', { purpose: 'job_alerts', text_version: 'v2' });
  assert.equal(other.statusCode, 422);
  assert.equal(other.json().code, 'consent_purpose_not_available');
  const list = (await call('GET', '/me/consents', 'cand')).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].purpose_label_ar, 'معالجة طلبات التقديم');
  assert.equal((await call('GET', '/me/consents', 'cand2')).json().length, 0);
});

test('A5 answers are checked per job: missing gives the missing ids, wrong ones give answers_invalid; nothing is created', async () => {
  const missing = await call('POST', '/me/applications', 'cand', item(A1, { answers: [{ question_id: Q_YES, answer: true }] }));
  assert.equal(missing.statusCode, 422);
  assert.equal(missing.json().code, 'answers_missing');
  assert.deepEqual(missing.json().problem_ids, [Q_CHOICE, R_UNSURE]);
  const wrong = await call('POST', '/me/applications', 'cand', item(A1, { ...a1Answers, answers: [{ question_id: Q_YES, answer: 'yes' }, { question_id: Q_CHOICE, answer: 'night' }] }));
  assert.equal(wrong.json().code, 'answers_invalid');
  assert.deepEqual([...wrong.json().problem_ids].sort(), [Q_YES, Q_CHOICE].sort());
  const used = (await call('GET', '/me/application-quota', 'cand')).json().used;
  assert.equal(used, 0);
});

let a1App = '';
test('A6 A8 A13 a sent item creates one application with its answers; "no" to an uncertain requirement never blocks', async () => {
  const body = item(A1, { ...a1Answers, tracking: { application_source: 'facebook_ad' } });
  const r = await call('POST', '/me/applications', 'cand', body);
  assert.equal(r.statusCode, 201, r.body);
  const a = r.json();
  a1App = a.id;
  assert.equal(a.status, 'submitted');
  assert.equal(a.status_label_ar, 'اتبعت');
  assert.equal(a.can_withdraw, true);
  assert.equal(a.job.id, A1);
  assert.equal(a.job.salary.min, 8000);
  const row = (await raw.query<Record<string, unknown>>(`SELECT application_source, consent_text_version, privacy_policy_version FROM app.applications WHERE id = '${a1App}'`)).rows[0]!;
  assert.deepEqual(row, { application_source: 'facebook_ad', consent_text_version: 'v2', privacy_policy_version: 'p1' });
  assert.equal((await raw.query(`SELECT 1 FROM app.application_answers WHERE application_id = '${a1App}'`)).rows.length, 3);
  assert.equal((await raw.query<{ answer: boolean }>(`SELECT answer FROM app.application_requirement_answers WHERE application_id = '${a1App}'`)).rows[0]!.answer, false);
  assert.equal((await raw.query(`SELECT 1 FROM app.application_status_history WHERE application_id = '${a1App}'`)).rows.length, 1);
  assert.equal((await raw.query(`SELECT 1 FROM app.audit_log WHERE entity_id = '${a1App}' AND action = 'application.submit'`)).rows.length, 1);

  // A10: the same key and item again is the original result (200, replayed), nothing new
  const replay = await call('POST', '/me/applications', 'cand', body);
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.json().id, a1App);
  const reused = await call('POST', '/me/applications', 'cand', { ...body, answers: [...a1Answers.answers.slice(0, 2)] });
  assert.equal(reused.statusCode, 409);
  assert.equal(reused.json().code, 'idempotency_key_reused');
  // A12: another key for the same job is a duplicate
  const dup = await call('POST', '/me/applications', 'cand', item(A1, a1Answers));
  assert.equal(dup.statusCode, 409);
  assert.equal(dup.json().code, 'already_applied');
  assert.equal((await call('GET', '/me/application-quota', 'cand')).json().used, 1);
  assert.equal((await call('POST', '/me/applications', 'cand', item(A9))).statusCode, 410);
});

test('A9 A11 a batch of 5 with 3 left: first 3 created in order, then quota_exceeded; one result per item, HTTP 200', async () => {
  // 1 used; one more single application leaves 3
  assert.equal((await call('POST', '/me/applications', 'cand', item(b(1)))).statusCode, 201);
  const items = [item(b(2)), item(A1, a1Answers), item(b(3)), item(b(4)), item(b(5))];
  const r = await call('POST', '/me/applications/batch', 'cand', { items });
  assert.equal(r.statusCode, 200);
  const res = r.json().results;
  assert.deepEqual(res.map((x: { outcome: string }) => x.outcome), ['created', 'duplicate', 'created', 'created', 'quota_exceeded']);
  assert.deepEqual(res.map((x: { job_id: string }) => x.job_id), items.map((i) => i.job_id));
  assert.equal(res[1].application_id, a1App);
  assert.deepEqual(r.json().quota.used, 5);
  // replaying the whole batch charges nothing and returns the same results
  const again = (await call('POST', '/me/applications/batch', 'cand', { items })).json().results;
  assert.deepEqual(again.map((x: { outcome: string }) => x.outcome), ['created', 'duplicate', 'created', 'created', 'quota_exceeded']);
  assert.ok(again[0].replayed && !again[4].replayed);
  assert.equal((await call('GET', '/me/application-quota', 'cand')).json().used, 5);
});

test('A9 0 or 6 items answer 400 before anything runs; a bad item fails alone', async () => {
  assert.equal((await call('POST', '/me/applications/batch', 'cand2', { items: [] })).statusCode, 400);
  const six = [1, 2, 3, 4, 5, 6].map((n) => item(b(n)));
  assert.equal((await call('POST', '/me/applications/batch', 'cand2', { items: six })).statusCode, 400);
  await call('POST', '/me/consents', 'cand2', { purpose: 'application_processing', text_version: 'v2' });
  const r = await call('POST', '/me/applications/batch', 'cand2', {
    items: [item(A1, { answers: [] }), item(b(6), { consent: { text_version: 'v1', policy_version: 'p1' } }), item(A9), item(b(7))],
  });
  assert.equal(r.statusCode, 200);
  const res = r.json().results;
  assert.deepEqual(res.map((x: { outcome: string; reason: string | null }) => [x.outcome, x.reason]),
    [['rejected', 'answers_missing'], ['rejected', 'consent_text_not_current'], ['job_closed', null], ['created', null]]);
  assert.equal(r.json().quota.used, 1);
});

test('A10 in a batch, a reused key with another item is rejected alone with idempotency_key_reused', async () => {
  const first = item(b(6));
  await call('POST', '/me/applications/batch', 'cand2', { items: [first] });
  const r = (await call('POST', '/me/applications/batch', 'cand2', { items: [{ ...first, job_id: b(5) }, item(b(4))] })).json().results;
  assert.deepEqual(r.map((x: { outcome: string; reason: string | null }) => [x.outcome, x.reason]), [['rejected', 'idempotency_key_reused'], ['created', null]]);
});

test('A10 the item hash ignores answer order and tracking, and changes with the answers', () => {
  const base = { job_id: A1, idempotency_key: 'k-12345678', consent: { text_version: 'v2', policy_version: 'p1' }, method: 'cv' as const,
    answers: [{ question_id: Q_YES, answer: true }, { question_id: Q_CHOICE, answer: 'morning' }], requirement_answers: [] };
  assert.equal(itemHash(base), itemHash({ ...base, answers: [...base.answers].reverse(), tracking: { application_source: 'x' } }));
  assert.notEqual(itemHash(base), itemHash({ ...base, answers: [{ question_id: Q_YES, answer: false }] }));
  assert.match(itemHash(base), /^[0-9a-f]{64}$/);
});

test('A14 my applications: own only, newest first, with label and can_withdraw, and no score', async () => {
  const r = await call('GET', '/me/applications', 'cand');
  assert.equal(r.statusCode, 200);
  const list = r.json();
  assert.equal(list.length, 5);
  assert.doesNotMatch(r.body, /score|percent|match/i);
  const times = list.map((x: { submitted_at: string }) => Date.parse(x.submitted_at));
  assert.deepEqual(times, [...times].sort((x: number, y: number) => y - x));
  const mine2 = (await call('GET', '/me/applications', 'cand2')).json();
  assert.ok(mine2.every((x: { id: string }) => !list.some((y: { id: string }) => y.id === x.id)));
});

test('A15 withdraw own open application; again 409; another candidate\'s 404; no slot back', async () => {
  const r = await call('POST', `/me/applications/${a1App}/withdraw`, 'cand');
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().status, 'withdrawn');
  assert.equal(r.json().can_withdraw, false);
  const again = await call('POST', `/me/applications/${a1App}/withdraw`, 'cand');
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().code, 'application_not_withdrawable');
  const own2 = (await call('GET', '/me/applications', 'cand2')).json()[0].id;
  assert.equal((await call('POST', `/me/applications/${own2}/withdraw`, 'cand')).statusCode, 404);
  assert.equal((await call('GET', '/me/application-quota', 'cand')).json().used, 5);
});

test('A16 each company sees only its own applications and answers', async () => {
  const a = (await raw.query<{ n: number }>(`SELECT count(*)::int AS n FROM app.applications WHERE company_id = '${A}'`)).rows[0]!.n;
  const r = await call('GET', '/company/jobs', 'ownerA');
  const counts = r.json().reduce((n: number, j: { counts: Record<string, number> }) => n + Object.values(j.counts).reduce((x, y) => x + y, 0), 0);
  assert.equal(counts, a);
  const bJobs = (await call('GET', '/company/jobs', 'ownerB')).json();
  assert.ok(bJobs.every((j: { id: string }) => j.id !== A1));
});

test('A4 withdrawing the processing consent withdraws every open application; a second withdrawal is 409', async () => {
  const r = await call('POST', `/me/consents/${consentId}/withdraw`, 'cand');
  assert.equal(r.statusCode, 200);
  assert.ok(r.json().withdrawn_at);
  const open = (await call('GET', '/me/applications', 'cand')).json().filter((x: { status: string }) => x.status !== 'withdrawn');
  assert.equal(open.length, 0);
  const again = await call('POST', `/me/consents/${consentId}/withdraw`, 'cand');
  assert.equal(again.statusCode, 409);
  assert.equal((await call('POST', `/me/consents/${consentId}/withdraw`, 'cand2')).statusCode, 404);
  assert.equal((await call('GET', `/me/jobs/${b(7)}/apply-form`, 'cand')).json().consent.has_active_consent, false);
});
