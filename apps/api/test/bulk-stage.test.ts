// Phase 3, batch 5: bulk stage moves with undo. Criteria BM1-BM12 in docs/phase-3/BATCH-5-BULK-MOVES.md.
// Database rules (each row alone, reasons, undo once within 30 seconds, isolation, audit) are in supabase/tests/bulk_stage_test.sql.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import { candidateToken, inject, makeTestDb, staffToken, testClientIp, JWT_CFG, PEPPER, A, B, OWNER_A, RECRUITER_A, OWNER_B } from './helpers.js';
import type { Router } from '../src/types.js';

const MANAGER_A = 'a1000000-0000-0000-0000-000000000003';
const JOB = 'a2000000-0000-0000-0000-000000000001';
const JOB_B = 'b2000000-0000-0000-0000-000000000001';
const ids = [1, 2, 3, 4].map((n) => `a4000000-0000-0000-0000-00000000000${n}`);
const APP_B = 'b4000000-0000-0000-0000-000000000001';

let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};
const spec = loadSpec();

const call = (method: string, url: string, who: string | null, payload?: unknown) =>
  inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });
const conforms = (operationId: string, r: { statusCode: number; headers: Record<string, string>; json(): unknown }) => {
  const o = spec.operations.find((x) => x.operationId === operationId);
  assert.ok(o, operationId);
  const v = checkResponse(o, r.statusCode, r.headers['content-type'] ?? '', r.json());
  assert.ok(v.ok, `${operationId} ${r.statusCode}: ${v.errors.join('; ')}`);
};
const status = async (id: string) => (await raw.query<{ s: string }>(`SELECT status::text AS s FROM app.applications WHERE id = '${id}'`)).rows[0]!.s;
const bulk = (who: string, body: unknown) => call('POST', '/company/applications/bulk-stage', who, body);

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } });
  const cands = [1, 2, 3, 4, 5].map((n) => `c0000000-0000-0000-0000-00000000003${n}`);
  await raw.exec(`
    INSERT INTO app.staff_users(id,company_id,full_name,email,role) VALUES ('${MANAGER_A}','${A}','Manager A','ma@a.test','dept_manager');
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES
      ${cands.map((c, i) => `('${c}','Cand ${i}','+20110000003${i}',now())`).join(',')};
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id,purpose,text_version) SELECT id,'application_processing','v1' FROM app.candidates;
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
      ('${JOB}','${A}','bm-1','sales','A1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}'),
      ('${JOB_B}','${B}','bm-b','sales','B1','...','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_B}');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
      ('${ids[0]}','${cands[0]}','${JOB}','${A}','cv','submitted','direct',now()),
      ('${ids[1]}','${cands[1]}','${JOB}','${A}','cv','under_review','direct',now()),
      ('${ids[2]}','${cands[2]}','${JOB}','${A}','cv','withdrawn','direct',now()),
      ('${ids[3]}','${cands[3]}','${JOB}','${A}','cv','submitted','direct',now()),
      ('${APP_B}','${cands[4]}','${JOB_B}','${B}','cv','submitted','direct',now());`);
  tokens.cand = await candidateToken();
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.managerA = await staffToken(MANAGER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
});

test('BM1 only the owner or a recruiter moves in bulk; a manager or a candidate gets 403, no token 401', async () => {
  const body = { application_ids: [ids[0]], to_status: 'under_review' };
  assert.equal((await bulk('managerA', body)).statusCode, 403);
  assert.equal((await bulk('cand', body)).statusCode, 403);
  assert.equal((await call('POST', '/company/applications/bulk-stage', null, body)).statusCode, 401);
  assert.equal(await status(ids[0]!), 'submitted');
});

test('BM2 the batch is 1 to 100 distinct ids, with a move the bulk action allows, and nothing else', async () => {
  for (const body of [
    { application_ids: [], to_status: 'under_review' },
    { application_ids: Array.from({ length: 101 }, () => crypto.randomUUID()), to_status: 'under_review' },
    { application_ids: [ids[0], ids[0]], to_status: 'under_review' },
    { application_ids: [ids[0]], to_status: 'hired' },
    { application_ids: ['nope'], to_status: 'under_review' },
    { application_ids: [ids[0]], to_status: 'under_review', company_id: B },
  ]) {
    assert.equal((await bulk('ownerA', body)).statusCode, 400, JSON.stringify(body).slice(0, 80));
  }
});

test('BM3 a bulk rejection needs one reason from the fixed list (T5)', async () => {
  assert.equal((await bulk('ownerA', { application_ids: [ids[0]], to_status: 'rejected' })).json().code, 'reason_required');
  assert.equal((await bulk('ownerA', { application_ids: [ids[0]], to_status: 'rejected', reason_code: 'bored_now' })).json().code, 'invalid_reason');
});

let undo = '';
test('BM4 each application stands alone: allowed ones move, others are refused with their reason, another company is not found', async () => {
  const r = await bulk('recruiterA', {
    application_ids: [ids[0], ids[1], ids[2], APP_B, ids[3]],
    to_status: 'rejected',
    reason_code: 'stronger_candidates',
    note: 'Not this time',
  });
  assert.equal(r.statusCode, 200, r.body);
  conforms('bulkChangeStage', r);
  const body = r.json();
  undo = body.undo_token;
  assert.equal(body.moved, 3);
  const by = Object.fromEntries(body.results.map((x: { application_id: string; outcome: string; reason: string | null }) => [x.application_id, `${x.outcome}${x.reason ? `:${x.reason}` : ''}`]));
  assert.deepEqual(by, {
    [ids[0]!]: 'moved',
    [ids[1]!]: 'moved',
    [ids[2]!]: 'refused:stage_change_not_allowed',
    [APP_B]: 'refused:application_not_found',
    [ids[3]!]: 'moved',
  });
  assert.equal(await status(APP_B), 'submitted');
  const left = Date.parse(body.undo_expires_at) - Date.now();
  assert.ok(left > 25_000 && left <= 31_000, `undo window ${left} ms`);
});

test('BM5 the same move again changes nothing and reports unchanged', async () => {
  const r = await bulk('ownerA', { application_ids: [ids[0]], to_status: 'rejected', reason_code: 'stronger_candidates' });
  assert.equal(r.json().results[0].outcome, 'unchanged');
  assert.equal(r.json().moved, 0);
});

test('BM6 another company cannot undo; a manager cannot undo; a bad token is 404', async () => {
  assert.equal((await call('POST', `/company/applications/bulk-stage/${undo}/undo`, 'ownerB')).statusCode, 404);
  assert.equal((await call('POST', `/company/applications/bulk-stage/${undo}/undo`, 'managerA')).statusCode, 403);
  assert.equal((await call('POST', '/company/applications/bulk-stage/not-a-uuid/undo', 'ownerA')).statusCode, 404);
});

test('BM7 undo puts back only what is still where the batch left it, once', async () => {
  await raw.exec(`UPDATE app.applications SET status = 'shortlisted' WHERE id = '${ids[3]}'`); // moved again since the batch
  const r = await call('POST', `/company/applications/bulk-stage/${undo}/undo`, 'ownerA');
  assert.equal(r.statusCode, 200, r.body);
  conforms('undoBulkChangeStage', r);
  assert.equal(r.json().restored, 2);
  assert.equal(await status(ids[0]!), 'submitted');
  assert.equal(await status(ids[1]!), 'under_review');
  assert.equal(await status(ids[3]!), 'shortlisted');
  const again = await call('POST', `/company/applications/bulk-stage/${undo}/undo`, 'ownerA');
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().code, 'already_undone');
});

test('BM8 after 30 seconds there is no undo', async () => {
  const r = await bulk('ownerA', { application_ids: [ids[0]], to_status: 'under_review' });
  assert.equal(r.json().moved, 1);
  await raw.exec(`UPDATE app.bulk_stage_operations SET undo_expires_at = now() - interval '1 second' WHERE id = '${r.json().undo_token}'`);
  const u = await call('POST', `/company/applications/bulk-stage/${r.json().undo_token}/undo`, 'ownerA');
  assert.equal(u.statusCode, 409);
  assert.equal(u.json().code, 'undo_expired');
  assert.equal(await status(ids[0]!), 'under_review');
});
