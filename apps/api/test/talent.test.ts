// The talent pool: nothing without the candidate's consent for that company, and gone when they withdraw it.
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import type { Router } from '../src/types.js';
import { candidateToken, inject, makeTestDb, staffToken, testClientIp, JWT_CFG, PEPPER, A, B, OWNER_A, OWNER_B, CAND } from './helpers.js';

const JOB = 'a2000000-0000-0000-0000-0000000000a9';
const APP = 'a4000000-0000-0000-0000-0000000000a9';
const spec = loadSpec();
let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown, operationId?: string) {
  const r = await inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${tokens[who]}` }, payload });
  if (operationId) {
    const op = spec.operations.find((o) => o.operationId === operationId);
    assert.ok(op, operationId);
    const v = checkResponse(op, r.statusCode, r.headers['content-type'] ?? '', r.body === '' ? undefined : r.json());
    assert.ok(v.ok, `${operationId} ${r.statusCode}: ${v.errors.join('; ')}\n${r.body}`);
  }
  return r;
}

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } });
  await raw.exec(`
    UPDATE app.plans SET talent_pool_enabled = true;
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id, purpose, text_version) VALUES ('${CAND}','application_processing','v1');
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by)
    VALUES ('${JOB}','${A}','tp-open','sales','Sales rep','Sell','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net','published',now(),'${OWNER_A}');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at)
    VALUES ('${APP}','${CAND}','${JOB}','${A}','manual','submitted','search',now());`);
  tokens.cand = await candidateToken();
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
});

let entry = '';

test('TP1 a company cannot save someone who did not agree', async () => {
  const r = await call('POST', `/company/applications/${APP}/talent-pool`, 'ownerA');
  assert.equal(r.json().code, 'talent_pool_consent_missing', r.body);
});

test('TP2 the candidate agrees for that company, then the company saves them', async () => {
  const offer = await call('GET', `/me/applications/${APP}/talent-pool`, 'cand', undefined, 'getTalentPoolOffer');
  assert.equal(offer.statusCode, 200, offer.body);
  assert.equal(offer.json().granted, false);
  const agree = `/me/applications/${APP}/talent-pool`;
  assert.equal((await call('POST', agree, 'cand', { text_version: 'old' })).json().code, 'consent_text_not_current');
  assert.equal((await call('POST', agree, 'cand', { text_version: offer.json().text_version })).statusCode, 204);
  assert.equal((await call('POST', agree, 'cand', { text_version: offer.json().text_version })).statusCode, 204);

  assert.equal((await call('POST', `/company/applications/${APP}/talent-pool`, 'ownerB')).statusCode, 404);
  const saved = await call('POST', `/company/applications/${APP}/talent-pool`, 'ownerA', undefined, 'addToTalentPool');
  assert.equal(saved.statusCode, 201, saved.body);
  entry = saved.json().id;
});

test('TP3 the pool is listed, searched, rated and filed; another company sees nothing', async () => {
  const list = await call('GET', '/company/talent-pool', 'ownerA', undefined, 'listTalentPool');
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().items[0].last_job, 'Sales rep');
  assert.equal((await call('GET', '/company/talent-pool?q=nobody', 'ownerA')).json().items.length, 0);
  assert.deepEqual((await call('GET', '/company/talent-pool', 'ownerB')).json().items, []);
  assert.equal((await call('PATCH', `/company/talent-pool/${entry}`, 'ownerB', { rating: 5 })).statusCode, 404);
  assert.equal(
    (await call('PATCH', `/company/talent-pool/${entry}`, 'ownerA', { rating: 4, folder: 'Sales' }, 'updateTalentPoolEntry')).statusCode,
    200,
  );
  const filed = await call('GET', '/company/talent-pool?folder=Sales', 'ownerA');
  assert.equal(filed.json().items[0].rating, 4);
  assert.deepEqual(filed.json().folders, [{ name: 'Sales', count: 1 }]);
});

test('TP4 withdrawing the consent removes them from the pool at once', async () => {
  const mine = (await call('GET', '/me/consents', 'cand')).json() as { id: string; purpose: string }[];
  const pool = mine.find((c) => c.purpose === 'company_talent_pool')!;
  assert.equal((await call('POST', `/me/consents/${pool.id}/withdraw`, 'cand')).statusCode, 200);
  assert.deepEqual((await call('GET', '/company/talent-pool', 'ownerA')).json().items, []);
  const left = await raw.query(`SELECT 1 FROM app.talent_pool_entries`);
  assert.equal(left.rows.length, 0);
});
