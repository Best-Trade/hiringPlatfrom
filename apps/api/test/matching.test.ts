// Phase 3, batch 8: rule-based matching through the API. Criteria MT1-MT10 in docs/phase-3/BATCH-8-MATCHING.md.
// The scoring rules themselves are tested in supabase/tests/matching_test.sql; here we check what companies see.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { buildApp } from '../src/app.js';
import { inject, makeTestDb, staffToken, testClientIp, JWT_CFG, PEPPER, A, B, OWNER_A, OWNER_B, CAND } from './helpers.js';
import type { Router } from '../src/types.js';

const CAND2 = 'c0000000-0000-0000-0000-000000000020';
const JOB = 'a2000000-0000-0000-0000-000000000001';
const MONA = 'a4000000-0000-0000-0000-000000000001';
const OMAR = 'a4000000-0000-0000-0000-000000000002';
const R = (n: number) => `a3000000-0000-0000-0000-00000000000${n}`;

let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};

const call = (url: string, who: string) =>
  inject(app, { method: 'GET', url: `/v1${url}`, headers: { authorization: `Bearer ${tokens[who]}` } });

/** Runs the cron task as the cron role, like the Worker's scheduled handler. */
async function refresh(): Promise<Record<string, unknown>> {
  return raw.transaction(async (x) => {
    await x.query('SET LOCAL ROLE app_jobs');
    const r = await x.query<{ r: Record<string, unknown> }>("SELECT app.run_job('refresh_matches') AS r");
    return r.rows[0]!.r;
  });
}

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } });
  await raw.exec(`
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${CAND2}','Omar Said','+201100000020',now());
    UPDATE app.candidates SET full_name = 'Mona Ali Hassan' WHERE id = '${CAND}';
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
      ('${JOB}','${A}','mt-1','sales','A1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}');
    INSERT INTO app.job_requirements(id,job_id,company_id,kind,text,weight,fact_type,is_uncertain,position) VALUES
      ('${R(1)}','${JOB}','${A}','must','Driving licence',2,NULL,true,0),
      ('${R(2)}','${JOB}','${A}','must','Good English',2,'language',false,1),
      ('${R(3)}','${JOB}','${A}','nice','Sales certificate',1,'certificate',false,2),
      ('${R(4)}','${JOB}','${A}','nice','Knows Excel',1,NULL,false,3);
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id,purpose,text_version) VALUES ('${CAND}','application_processing','v1'), ('${CAND2}','application_processing','v1');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
      ('${MONA}','${CAND}','${JOB}','${A}','cv','submitted','direct',now() - interval '1 hour'),
      ('${OMAR}','${CAND2}','${JOB}','${A}','cv','submitted','direct',now());
    INSERT INTO app.application_requirement_answers(application_id,company_id,requirement_id,answer) VALUES
      ('${MONA}','${A}','${R(1)}',true), ('${OMAR}','${A}','${R(1)}',false);
    INSERT INTO app.profile_facts(id,candidate_id,fact_type,value,source,source_excerpt,status,fact_date) VALUES
      ('f0000000-0000-0000-0000-000000000001','${CAND}','language','{"name":"English","level":"good"}','human_verified','IELTS 7','verified', current_date - 100),
      ('f0000000-0000-0000-0000-000000000002','${CAND}','certificate','{"name":"Sales 101"}','cv',NULL,'candidate_confirmed', current_date - 2000);`);
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
});

test('MT1 before matching runs, scores are pending and the ranked view is empty', async () => {
  const items = (await call(`/company/jobs/${JOB}/applications`, 'ownerA')).json().items;
  assert.equal(items.length, 2);
  for (const x of items) {
    assert.equal(x.scores, null);
    assert.equal(x.scores_status, 'pending');
  }
  assert.deepEqual((await call(`/company/jobs/${JOB}/applications?view=ranked`, 'ownerA')).json().items, []);
  assert.equal((await call(`/company/jobs/${JOB}/applications?view=needs_review`, 'ownerA')).json().items.length, 2);
});

test('MT2 the cron task scores open applications; a second run has nothing to do', async () => {
  const r1 = await refresh();
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.deepEqual(r1.result, { computed: 2 });
  const again = await refresh();
  assert.deepEqual(again.result, { computed: 0 });
  const st = await raw.query<{ status: string }>(`SELECT DISTINCT status::text FROM app.applications WHERE job_id = '${JOB}'`);
  assert.deepEqual(st.rows, [{ status: 'submitted' }]);
});

test('MT3 three separate scores per applicant, never one number; ranked vs insufficient_evidence', async () => {
  const items = (await call(`/company/jobs/${JOB}/applications`, 'ownerA')).json().items;
  const mona = items.find((x: { application_id: string }) => x.application_id === MONA);
  const omar = items.find((x: { application_id: string }) => x.application_id === OMAR);
  assert.equal(mona.scores_status, 'ready');
  assert.deepEqual(
    { ...mona.scores },
    {
      match_score: 90,
      data_coverage: 83.33,
      evidence_confidence: 'medium',
      state: 'ranked',
      must_met: 2,
      must_total: 2,
      model_version: 'rules-v1',
    },
  );
  assert.equal(omar.scores.state, 'insufficient_evidence');
  assert.equal(omar.scores.data_coverage, 33.33);
  assert.equal(omar.scores.must_met, 0);
});

test('MT4 views split by state: ranked, insufficient_evidence, needs_review (no result yet)', async () => {
  const ids = async (q: string) =>
    (await call(`/company/jobs/${JOB}/applications?${q}`, 'ownerA')).json().items.map((x: { application_id: string }) => x.application_id);
  assert.deepEqual(await ids('view=ranked'), [MONA]);
  assert.deepEqual(await ids('view=insufficient_evidence'), [OMAR]);
  assert.deepEqual(await ids('view=needs_review'), []);
});

test('MT5 sorts: newest puts Omar first; match and coverage put Mona first; the cursor pages in match order', async () => {
  const ids = async (q: string) =>
    (await call(`/company/jobs/${JOB}/applications?${q}`, 'ownerA')).json().items.map((x: { application_id: string }) => x.application_id);
  assert.deepEqual(await ids('sort=newest'), [OMAR, MONA]);
  assert.deepEqual(await ids('sort=match'), [MONA, OMAR]);
  assert.deepEqual(await ids('sort=coverage'), [MONA, OMAR]);
  const p1 = (await call(`/company/jobs/${JOB}/applications?sort=match&limit=1`, 'ownerA')).json();
  assert.deepEqual(
    p1.items.map((x: { application_id: string }) => x.application_id),
    [MONA],
  );
  const p2 = (await call(`/company/jobs/${JOB}/applications?sort=match&limit=1&cursor=${p1.next_cursor}`, 'ownerA')).json();
  assert.deepEqual(
    p2.items.map((x: { application_id: string }) => x.application_id),
    [OMAR],
  );
  assert.equal(p2.next_cursor, null);
});

test('MT6 each requirement shows its result, evidence, source and confidence factors', async () => {
  const r = await call(`/company/applications/${MONA}`, 'ownerA');
  assert.equal(r.statusCode, 200, r.body);
  const checks = r.json().checks as Array<Record<string, unknown>>;
  const by = (t: string) => checks.find((c) => c.requirement === t)!;
  assert.equal(by('Driving licence').result, 'met');
  assert.equal(by('Driving licence').confidence, 'low');
  assert.equal(by('Good English').result, 'met');
  assert.equal(by('Good English').evidence_text, 'IELTS 7');
  assert.ok(by('Good English').confidence_factors);
  assert.equal(by('Sales certificate').result, 'partial');
  assert.equal(by('Knows Excel').result, 'unverified');
  assert.equal(by('Knows Excel').confidence_factors, null);
});

test('MT7 the shortlist (people the company shortlisted) puts those who meet every must first, with their checks', async () => {
  for (const id of [OMAR, MONA]) {
    for (const to of ['under_review', 'shortlisted']) {
      const r = await inject(app, {
        method: 'POST',
        url: `/v1/company/applications/${id}/stage`,
        headers: { authorization: `Bearer ${tokens.ownerA}` },
        payload: { to_status: to },
      });
      assert.equal(r.statusCode, 200, r.body);
    }
  }
  const r = await call(`/company/jobs/${JOB}/shortlist`, 'ownerA');
  assert.equal(r.statusCode, 200, r.body);
  const items = r.json();
  assert.deepEqual(
    items.map((x: { application_id: string }) => x.application_id),
    [MONA, OMAR],
  );
  assert.equal(items[0].checks.length, 4);
});

test('MT8 new evidence is picked up on the next run (verified certificate makes Mona 100)', async () => {
  await raw.exec(
    `UPDATE app.profile_facts SET status = 'verified', source = 'human_verified', updated_at = now() + interval '1 second' WHERE id = 'f0000000-0000-0000-0000-000000000002'`,
  );
  await refresh();
  const items = (await call(`/company/jobs/${JOB}/applications?view=ranked`, 'ownerA')).json().items;
  assert.equal(items[0].scores.match_score, 100);
});

test('MT9 matching never changes a stage (both are still where the company put them after another run)', async () => {
  await refresh();
  const s = await raw.query<{ status: string }>(`SELECT status::text FROM app.applications WHERE id IN ('${MONA}','${OMAR}')`);
  assert.deepEqual(
    s.rows.map((x) => x.status),
    ['shortlisted', 'shortlisted'],
  );
});

test('MT10 another company cannot see the scores (404)', async () => {
  assert.equal((await call(`/company/jobs/${JOB}/applications`, 'ownerB')).statusCode, 404);
  assert.equal((await call(`/company/applications/${MONA}`, 'ownerB')).statusCode, 404);
});
