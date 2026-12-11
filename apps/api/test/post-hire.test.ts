// Offers, the offer link and new employees. The database rules are in supabase/tests/post_hire_test.sql.
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import type { Router } from '../src/types.js';
import { inject, makeTestDb, staffToken, testClientIp, JWT_CFG, PEPPER, A, B, OWNER_A, RECRUITER_A, OWNER_B, CAND } from './helpers.js';

const JOB = 'a2000000-0000-0000-0000-0000000000f1';
const APP = 'a4000000-0000-0000-0000-0000000000f1';
const spec = loadSpec();
const messages: { phone: string; body: string }[] = [];
let app: Router;
let raw: PGlite;
const tokens: Record<string, string> = {};

async function call(method: string, url: string, who: string | null, payload?: unknown, operationId?: string) {
  const r = await inject(app, { method, url: `/v1${url}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {}, payload });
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
  app = buildApp({
    db: t.db,
    jwt: JWT_CFG,
    clientIp: testClientIp,
    otpPepper: PEPPER,
    webBaseUrl: 'https://jobs.test',
    sms: {
      async sendOtp() {},
      async sendText(phone, body) {
        messages.push({ phone, body });
      },
    },
  });
  await raw.exec(`
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,show_salary,confidential,status,published_at,created_by)
    VALUES ('${JOB}','${A}','ph-open','sales','Sales rep','Sell','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net',true,false,'published',now(),'${OWNER_A}');
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id, purpose, text_version) VALUES ('${CAND}','application_processing','v1');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at)
    VALUES ('${APP}','${CAND}','${JOB}','${A}','manual','shortlisted','search',now());`);
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
});

const offer = {
  title: 'Sales rep',
  start_date: '2027-02-01',
  salary_amount: 9000,
  salary_basis: 'net',
  schedule_text: 'Sun-Thu 9-5',
  probation_months: 3,
};
let offerId = '';
let link = '';

test('OF1 an offer is drafted, edited and sent; another company never sees it', async () => {
  assert.equal((await call('POST', `/employer/applications/${APP}/offers`, 'ownerB', offer)).statusCode, 404);
  const created = await call('POST', `/employer/applications/${APP}/offers`, 'recruiterA', offer, 'createOfferDraft');
  assert.equal(created.statusCode, 201, created.body);
  offerId = created.json().id;
  assert.equal((await call('POST', `/employer/applications/${APP}/offers`, 'ownerA', offer)).statusCode, 409);
  assert.equal(
    (await call('PATCH', `/employer/offers/${offerId}`, 'ownerA', { ...offer, salary_amount: 9500 }, 'updateOfferDraft')).statusCode,
    200,
  );
  assert.equal((await call('GET', `/employer/offers/${offerId}`, 'ownerB')).statusCode, 404);
  await call('GET', `/employer/applications/${APP}/offers`, 'ownerA', undefined, 'listApplicationOffers');

  const sent = await call('POST', `/employer/offers/${offerId}/send`, 'ownerA', { expiry_days: 5 }, 'sendOffer');
  assert.equal(sent.statusCode, 200, sent.body);
  assert.equal(sent.json().status, 'sent');
  assert.equal(sent.json().sms, 'sent');
  link = /https:\/\/jobs\.test\/o\/([0-9a-f]{48})/.exec(messages.at(-1)!.body)![1]!;
  assert.ok(!sent.body.includes(link), 'the token is only in the message');
  assert.equal((await call('PATCH', `/employer/offers/${offerId}`, 'ownerA', offer)).statusCode, 409);
});

test('OF2 the link shows the offer without a login; accepting makes the employee once', async () => {
  assert.equal((await call('GET', `/links/offers/${'0'.repeat(48)}`, null)).statusCode, 404);
  const seen = await call('GET', `/links/offers/${link}`, null, undefined, 'getOfferByLink');
  assert.equal(seen.statusCode, 200, seen.body);
  assert.equal(seen.json().salary_amount, 9500);
  const ok = await call('POST', `/links/offers/${link}/respond`, null, { accept: true }, 'respondToOfferByLink');
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().result, 'accepted');
  assert.equal((await call('POST', `/links/offers/${link}/respond`, null, { accept: false })).statusCode, 409);
  const hired = await raw.query<{ status: string }>(`SELECT status FROM app.applications WHERE id = '${APP}'`);
  assert.equal(hired.rows[0]!.status, 'hired');
});

test('OF3 the new employee is listed; an outside one is added; another company sees neither', async () => {
  const list = await call('GET', '/employer/employees', 'ownerA', undefined, 'listEmployees');
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().items.length, 1);
  assert.equal(list.json().items[0].source, 'platform');
  const added = await call(
    'POST',
    '/employer/employees',
    'recruiterA',
    { full_name: 'Mona', job_title: 'Designer', start_date: '2026-11-01', probation_months: 3 },
    'addExternalEmployee',
  );
  assert.equal(added.statusCode, 201, added.body);
  assert.equal((await call('GET', `/employer/employees/${added.json().id}`, 'ownerA', undefined, 'getEmployee')).statusCode, 200);
  assert.deepEqual((await call('GET', '/employer/employees', 'ownerB')).json().items, []);
  assert.equal((await call('GET', `/employer/employees/${added.json().id}`, 'ownerB')).statusCode, 404);
});

test('OF4 the template makes the onboarding list; tasks are ticked; the employee moves to probation', async () => {
  const template = [
    { kind: 'task', title: 'Laptop', assignee: 'company' },
    { kind: 'task', title: 'Meet the team', assignee: 'manager' },
  ];
  assert.equal((await call('PUT', '/employer/onboarding-template', 'recruiterA', template)).statusCode, 403);
  assert.equal((await call('PUT', '/employer/onboarding-template', 'ownerA', template)).statusCode, 200);
  await call('GET', '/employer/onboarding-template', 'recruiterA', undefined, 'getOnboardingTemplate');
  const added = await call('POST', '/employer/employees', 'ownerA', {
    full_name: 'Sami',
    job_title: 'Accountant',
    start_date: '2026-11-15',
    probation_months: 3,
  });
  const id = added.json().id;
  const list = await call('GET', `/employer/employees/${id}/onboarding`, 'ownerA', undefined, 'listOnboardingItems');
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().length, 2);
  assert.equal((await call('GET', `/employer/employees/${id}/onboarding`, 'ownerB')).statusCode, 404);
  const [first, second] = list.json() as { id: string }[];
  assert.equal((await call('PATCH', `/employer/onboarding-items/${first!.id}`, 'ownerA', { status: 'accepted' })).statusCode, 422);
  assert.equal((await call('PATCH', `/employer/onboarding-items/${first!.id}`, 'ownerB', { status: 'done' })).statusCode, 404);
  assert.equal(
    (await call('PATCH', `/employer/onboarding-items/${first!.id}`, 'ownerA', { status: 'done' }, 'updateOnboardingItem')).statusCode,
    200,
  );
  await call('PATCH', `/employer/onboarding-items/${second!.id}`, 'ownerA', { status: 'done' });
  assert.equal((await call('GET', `/employer/employees/${id}`, 'ownerA')).json().status, 'probation');
  const extra = await call(
    'POST',
    `/employer/employees/${id}/onboarding`,
    'ownerA',
    { kind: 'task', title: 'Targets', assignee: 'manager' },
    'addOnboardingItem',
  );
  assert.equal(extra.statusCode, 201, extra.body);
});

test('OF5 probation: reviews are written, then one final decision', async () => {
  const people = (await call('GET', '/employer/employees', 'ownerA')).json().items as { id: string; full_name: string }[];
  const id = people.find((p) => p.full_name === 'Sami')!.id;
  const view = await call('GET', `/employer/employees/${id}/probation`, 'ownerA', undefined, 'getProbation');
  assert.equal(view.statusCode, 200, view.body);
  assert.equal(view.json().reviews.length, 3);
  const review = view.json().reviews[0].id;
  assert.equal((await call('PUT', `/employer/probation-reviews/${review}`, 'ownerB', { rating: 'on_track' })).statusCode, 404);
  assert.equal(
    (
      await call(
        'PUT',
        `/employer/probation-reviews/${review}`,
        'ownerA',
        { rating: 'partial', note: 'Better lately' },
        'submitProbationReview',
      )
    ).statusCode,
    200,
  );
  const url = `/employer/employees/${id}/probation-decision`;
  assert.equal((await call('POST', url, 'ownerA', { outcome: 'end', targets_met: 'no' })).statusCode, 422);
  const done = await call('POST', url, 'ownerA', { outcome: 'confirm', targets_met: 'yes' }, 'decideProbation');
  assert.equal(done.statusCode, 201, done.body);
  assert.equal((await call('POST', url, 'ownerA', { outcome: 'confirm', targets_met: 'yes' })).statusCode, 409);
  assert.equal((await call('GET', `/employer/employees/${id}`, 'ownerA')).json().status, 'confirmed');
});
