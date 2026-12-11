// Internship setup, publishing and the public list. The database rules are in supabase/tests/internships_test.sql.
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import type { Router } from '../src/types.js';
import { inject, makeTestDb, staffToken, token, testClientIp, JWT_CFG, PEPPER, A, B, OWNER_A, RECRUITER_A, OWNER_B } from './helpers.js';

const ADMIN = 'ad000000-0000-0000-0000-0000000000f2';
const spec = loadSpec();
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
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } });
  await raw.exec(`INSERT INTO app.admin_users(id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'admin@in.test');
                  UPDATE app.companies SET status = 'active', verification = 'verified'`);
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
  tokens.admin = await token({ actor_kind: 'admin', sub: ADMIN });
});

const program = {
  slug: 'ai-content-1',
  title: 'AI content',
  category: 'content',
  starts_on: '2027-03-01',
  weeks: 8,
  max_companies: 5,
  max_interns: 12,
};
let programId = '';
let id = '';
const internship = () => ({
  program_id: programId,
  category: 'content',
  title: 'Content intern',
  description: 'Learn to plan and write content.',
  workplace: 'hybrid',
  hours_per_week: 25,
  starts_on: '2027-03-01',
  weeks: 8,
  seats: 2,
  stipend_monthly: 4000,
  stipend_method: 'instapay',
  mentor_staff_id: OWNER_A,
  mentor_hours_per_week: 3,
  mentor_background: 'Five years running content for food brands.',
  entry_task: 'Write three post ideas for a product.',
  entry_task_minutes: 30,
});
const plan = [1, 3, 5].map((w) => ({ week_from: w, week_to: w + 1, title: `Part ${w}`, deliverable: 'A written plan and samples' }));

test('IN1 only an admin opens a program; a company sees it and its own mentors', async () => {
  assert.equal((await call('POST', '/admin/internship-programs', 'ownerA', program)).statusCode, 403);
  const made = await call('POST', '/admin/internship-programs', 'admin', program);
  assert.equal(made.statusCode, 201, made.body);
  programId = made.json().id;
  assert.equal((await call('GET', '/employer/internship-programs', 'ownerA', undefined, 'listProgramsForCompany')).json().length, 1);
  const mentors = await call('GET', '/employer/mentors', 'recruiterA', undefined, 'listMentors');
  assert.ok(mentors.json().some((m: { id: string }) => m.id === OWNER_A));
});

test('IN2 a draft is created and edited; another company cannot touch it', async () => {
  const made = await call('POST', '/employer/internships', 'recruiterA', internship(), 'createInternshipDraft');
  assert.equal(made.statusCode, 201, made.body);
  id = made.json().id;
  assert.equal(
    (await call('PATCH', `/employer/internships/${id}`, 'ownerA', { ...internship(), seats: 3 }, 'updateInternship')).statusCode,
    200,
  );
  assert.equal((await call('PATCH', `/employer/internships/${id}`, 'ownerB', internship())).statusCode, 404);
  assert.deepEqual((await call('GET', '/employer/internships', 'ownerB')).json(), []);
});

test('IN3 publishing needs a learning plan of three and the commitment', async () => {
  const publish = `/employer/internships/${id}/publish`;
  const early = await call('POST', publish, 'ownerA', { commitment: true });
  assert.equal(early.json().code, 'learning_plan_needs_3_outcomes');
  assert.equal((await call('PUT', `/employer/internships/${id}/learning-plan`, 'ownerA', plan.slice(0, 2))).statusCode, 400);
  assert.equal((await call('PUT', `/employer/internships/${id}/learning-plan`, 'ownerA', plan)).statusCode, 200);
  assert.equal((await call('POST', publish, 'ownerA', { commitment: false })).statusCode, 400);
  const done = await call('POST', publish, 'ownerA', { commitment: true }, 'publishInternship');
  assert.equal(done.statusCode, 200, done.body);
  assert.equal(done.json().status, 'published');
  assert.equal((await call('PATCH', `/employer/internships/${id}`, 'ownerA', internship())).statusCode, 409);
  await call('GET', '/employer/internships', 'ownerA', undefined, 'listCompanyInternships');
});

test('IN4 the public pages do not exist before launch, and show published places after it', async () => {
  assert.equal((await call('GET', '/public/internships', null)).statusCode, 404);
  await raw.exec(`UPDATE app.platform_settings SET value = 'true' WHERE key = 'internships_public_enabled';
                  UPDATE app.platform_settings SET value = '1' WHERE key = 'program_min_published_to_show'`);
  const list = await call('GET', '/public/internships?program=ai-content-1', null, undefined, 'listPublicInternships');
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json()[0].seats_left, 3);
  await call('GET', '/public/internship-programs', null, undefined, 'listInternshipPrograms');
});
