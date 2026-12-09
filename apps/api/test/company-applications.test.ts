// Phase 3, batch 3: the company's side of applications. Criteria B1-B13 in docs/phase-3/BATCH-3-APPLICANTS.md (B14 is contract.test.ts).
// Database rules (allowed moves, reasons, audit, department-manager scope) are in supabase/tests/company_applicants_test.sql.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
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
} from './helpers.js';
import type { Router } from '../src/types.js';

const MANAGER_A = 'a1000000-0000-0000-0000-000000000003';
const CAND2 = 'c0000000-0000-0000-0000-000000000020';
const JOB = 'a2000000-0000-0000-0000-000000000001';
const JOB2 = 'a2000000-0000-0000-0000-000000000002'; // assigned to the department manager, no applicants
const Q = 'a3000000-0000-0000-0000-000000000001';
const R = 'a5000000-0000-0000-0000-000000000001';

let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};
const apps = { cand: '', cand2: '' };

const call = (method: string, url: string, who: string | null, payload?: unknown) =>
  inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {} , async sendText() {} } });
  await raw.exec(`
    INSERT INTO app.staff_users(id,company_id,full_name,email,role) VALUES ('${MANAGER_A}','${A}','Manager A','ma@a.test','dept_manager');
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${CAND2}','Omar Said','+201100000020',now());
    UPDATE app.candidates SET full_name = 'Mona Ali Hassan' WHERE id = 'c0000000-0000-0000-0000-000000000010';
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
      ('${JOB}','${A}','ca-1','sales','A1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}'),
      ('${JOB2}','${A}','ca-2','sales','A2','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}');
    INSERT INTO app.staff_job_access(staff_id,job_id,company_id) VALUES ('${MANAGER_A}','${JOB2}','${A}');
    INSERT INTO app.screening_questions(id,job_id,company_id,stage,qtype,prompt,required,position) VALUES ('${Q}','${JOB}','${A}','application','yes_no','Start now?',true,0);
    INSERT INTO app.job_requirements(id,job_id,company_id,kind,text,is_uncertain,position) VALUES
      ('${R}','${JOB}','${A}','must','Driving licence',true,0),
      ('a5000000-0000-0000-0000-000000000002','${JOB}','${A}','nice','English',false,1);
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.privacy_policy_versions(version,published_at) VALUES ('p1', now() - interval '1 day');`);
  tokens.cand = await candidateToken();
  tokens.cand2 = await token({ actor_kind: 'candidate', sub: CAND2, candidate_id: CAND2 });
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.managerA = await staffToken(MANAGER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
  tokens.admin = await token({ actor_kind: 'admin', sub: 'ad000000-0000-0000-0000-000000000001' });
  for (const [who, key, yes] of [
    ['cand', 'ca-key-0001', true],
    ['cand2', 'ca-key-0002', false],
  ] as const) {
    await call('POST', '/me/consents', who, { purpose: 'application_processing', text_version: 'v1' });
    const r = await call('POST', '/me/applications', who, {
      job_id: JOB,
      idempotency_key: key,
      consent: { text_version: 'v1', policy_version: 'p1' },
      answers: [{ question_id: Q, answer: yes }],
      requirement_answers: [{ requirement_id: R, answer: yes }],
    });
    assert.equal(r.statusCode, 201, r.body);
    apps[who] = r.json().id;
  }
});

test('B1 only company staff: candidates and admins get 403, no token 401; a department manager does not move or unlock', async () => {
  const routes: Array<[string, string, unknown?]> = [
    ['GET', `/company/jobs/${JOB}/applications`],
    ['GET', `/company/jobs/${JOB}/shortlist`],
    ['GET', `/company/applications/${apps.cand}`],
    ['POST', `/company/applications/${apps.cand}/stage`, { to_status: 'under_review' }],
    ['POST', `/company/applications/${apps.cand}/contact`],
    ['GET', '/company/rejection-reasons'],
  ];
  for (const [m, u, p] of routes) {
    for (const who of ['cand', 'admin']) assert.equal((await call(m, u, who, p)).statusCode, 403, `${who} ${m} ${u}`);
    assert.equal((await call(m, u, null, p)).statusCode, 401, `anonymous ${m} ${u}`);
  }
  assert.equal((await call('POST', `/company/applications/${apps.cand}/stage`, 'managerA', { to_status: 'under_review' })).statusCode, 403);
  assert.equal((await call('POST', `/company/applications/${apps.cand}/contact`, 'managerA')).statusCode, 403);
});

test("B2 isolation: company B gets 404 for A's job and applications; a department manager only sees assigned jobs", async () => {
  for (const u of [`/company/jobs/${JOB}/applications`, `/company/jobs/${JOB}/shortlist`, `/company/applications/${apps.cand}`]) {
    assert.equal((await call('GET', u, 'ownerB')).statusCode, 404, u);
    assert.equal((await call('GET', u, 'managerA')).statusCode, 404, `manager ${u}`);
  }
  assert.equal((await call('POST', `/company/applications/${apps.cand}/stage`, 'ownerB', { to_status: 'under_review' })).statusCode, 404);
  assert.equal((await call('POST', `/company/applications/${apps.cand}/contact`, 'ownerB')).statusCode, 404);
  const own = await call('GET', `/company/jobs/${JOB2}/applications`, 'managerA');
  assert.equal(own.statusCode, 200);
  assert.deepEqual(own.json().items, []);
});

test('B3 the list: newest first, short names before the shortlist, answered count, no score (pending)', async () => {
  const r = await call('GET', `/company/jobs/${JOB}/applications`, 'recruiterA');
  assert.equal(r.statusCode, 200);
  const items = r.json().items;
  assert.deepEqual(
    items.map((x: { application_id: string }) => x.application_id),
    [apps.cand2, apps.cand],
  );
  assert.equal(items[1].candidate_display_name, 'Mona A.');
  assert.equal(items[0].candidate_display_name, 'Omar S.');
  assert.equal(items[0].scores, null);
  assert.equal(items[0].scores_status, 'pending');
  assert.equal(items[0].answered, '1/1');
  assert.doesNotMatch(r.body, /phone|\+2011/);
  assert.equal(r.json().next_cursor, null);
});

test('B4 views and paging: ranked is empty until matching exists; needs_review and all list everyone; the cursor pages', async () => {
  assert.deepEqual((await call('GET', `/company/jobs/${JOB}/applications?view=ranked`, 'ownerA')).json().items, []);
  assert.equal((await call('GET', `/company/jobs/${JOB}/applications?view=needs_review`, 'ownerA')).json().items.length, 2);
  const p1 = (await call('GET', `/company/jobs/${JOB}/applications?limit=1`, 'ownerA')).json();
  assert.equal(p1.items.length, 1);
  assert.ok(p1.next_cursor);
  const p2 = (await call('GET', `/company/jobs/${JOB}/applications?limit=1&cursor=${p1.next_cursor}`, 'ownerA')).json();
  assert.equal(p2.items[0].application_id, apps.cand);
  assert.equal(p2.next_cursor, null);
  assert.equal((await call('GET', `/company/jobs/${JOB}/applications?status=rejected`, 'ownerA')).json().items.length, 0);
  assert.equal((await call('GET', `/company/jobs/${JOB}/applications?limit=0`, 'ownerA')).statusCode, 400);
  assert.equal((await call('GET', `/company/jobs/${JOB}/applications?cursor=bad`, 'ownerA')).statusCode, 400);
});

test('B5 the rejection reasons are the fixed list', async () => {
  const r = (await call('GET', '/company/rejection-reasons', 'managerA')).json();
  assert.equal(r.length, 7);
  assert.equal(r[0].code, 'must_requirement_not_met');
});

test("B6 B7 opening an application: answers, history, checks with the candidate's own confirmation, the view is audited", async () => {
  const r = await call('GET', `/company/applications/${apps.cand2}`, 'recruiterA');
  assert.equal(r.statusCode, 200);
  const d = r.json();
  assert.equal(d.candidate_display_name, 'Omar S.');
  assert.deepEqual(
    d.answers.map((a: { question_id: string; answer: unknown }) => [a.question_id, a.answer]),
    [[Q, false]],
  );
  assert.equal(d.history.length, 1);
  assert.equal(d.history[0].to_status, 'submitted');
  assert.equal(d.contact_unlocked, false);
  assert.ok(d.first_viewed_at);
  const must = d.checks.find((c: { kind: string }) => c.kind === 'must');
  assert.deepEqual([must.result, must.evidence_text, must.evidence_source], ['unverified', 'المرشح قال: لأ', 'manual']);
  assert.equal(d.checks.find((c: { kind: string }) => c.kind === 'nice').evidence_text, null);
  assert.equal((await raw.query(`SELECT 1 FROM app.audit_log WHERE action = 'candidate.view' AND entity_id = '${CAND2}'`)).rows.length, 1);
  assert.doesNotMatch(r.body, /\+2011/);
});

test('B8 B9 B10 moves: reason needed to reject, only listed reasons, disallowed moves 409, the same move twice is fine', async () => {
  const at = (id: string) => `/company/applications/${id}/stage`;
  const noReason = await call('POST', at(apps.cand2), 'recruiterA', { to_status: 'rejected' });
  assert.equal(noReason.statusCode, 400);
  assert.equal(noReason.json().code, 'reason_required');
  assert.equal(
    (await call('POST', at(apps.cand2), 'recruiterA', { to_status: 'rejected', reason_code: 'made_up_reason' })).json().code,
    'invalid_reason',
  );
  assert.equal((await call('POST', at(apps.cand2), 'recruiterA', { to_status: 'hired' })).statusCode, 400); // not a stage move at all
  const rej = await call('POST', at(apps.cand2), 'recruiterA', { to_status: 'rejected', reason_code: 'stronger_candidates', note: 'شكرًا' });
  assert.equal(rej.statusCode, 200);
  assert.deepEqual(rej.json(), { application_id: apps.cand2, status: 'rejected' });
  const back = await call('POST', at(apps.cand2), 'ownerA', { to_status: 'shortlisted' });
  assert.equal(back.statusCode, 409);
  assert.equal(back.json().code, 'stage_change_not_allowed');
  assert.equal((await call('POST', at(apps.cand), 'ownerA', { to_status: 'shortlisted' })).json().status, 'shortlisted');
  assert.equal((await call('POST', at(apps.cand), 'ownerA', { to_status: 'shortlisted' })).statusCode, 200);
  // the candidate sees the outcome, never the reason or the note
  const mine = (await call('GET', '/me/applications', 'cand2')).json()[0];
  assert.equal(mine.status, 'rejected');
  assert.doesNotMatch(JSON.stringify(mine), /stronger_candidates|شكرًا/);
});

test('B11 B12 the shortlist shows full names and checks; contact opens only from the shortlist on, and is audited', async () => {
  const s = await call('GET', `/company/jobs/${JOB}/shortlist`, 'managerA');
  assert.equal(s.statusCode, 404); // not the manager's job
  const list = (await call('GET', `/company/jobs/${JOB}/shortlist`, 'ownerA')).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].candidate_display_name, 'Mona Ali Hassan');
  assert.equal(list[0].checks.length, 2);
  const locked = await call('POST', `/company/applications/${apps.cand2}/contact`, 'recruiterA');
  assert.equal(locked.statusCode, 409);
  assert.equal(locked.json().code, 'contact_locked');
  const open = await call('POST', `/company/applications/${apps.cand}/contact`, 'recruiterA');
  assert.equal(open.statusCode, 200);
  assert.equal(open.json().phone_e164, '+201100000010');
  assert.equal((await raw.query(`SELECT 1 FROM app.audit_log WHERE action = 'contact.unlock'`)).rows.length, 1);
  assert.equal((await call('GET', `/company/applications/${apps.cand}`, 'ownerA')).json().contact_unlocked, true);
});

test('B13 no stage ever changes by itself: only the moves above wrote history by staff', async () => {
  const rows = (
    await raw.query<{ k: string; n: number }>(
      `SELECT changed_by_kind AS k, count(*)::int AS n FROM app.application_status_history GROUP BY 1 ORDER BY 1`,
    )
  ).rows;
  assert.deepEqual(rows, [
    { k: 'candidate', n: 2 },
    { k: 'staff', n: 2 },
  ]);
});
