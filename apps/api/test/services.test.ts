// Unit tests for the module services with fake repositories: the business rules without a database.
// The same rules are covered end to end on real Postgres (PGlite) in company-jobs.test.ts and candidate-applications.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/session.js';
import { HttpError } from '../src/http/errors/index.js';
import { ConsentService } from '../src/modules/candidates/consent.service.js';
import type { ConsentRepository } from '../src/modules/candidates/consent.repository.js';
import type { StaffAccess } from '../src/shared/staff-access.js';
import type { AdminJobRepository } from '../src/modules/jobs/admin-job.repository.js';
import type { JobRepository, JobRow } from '../src/modules/jobs/job.repository.js';
import { CompanyJobService, JobReviewService } from '../src/modules/jobs/job.service.js';
import { JobInput } from '../src/modules/jobs/schemas.js';
import type { AuditLog } from '../src/modules/platform/index.js';
import { inject, staffToken, testClientIp, JWT_CFG, PEPPER, A, OWNER_A } from './helpers.js';

const ID = 'f0000000-0000-0000-0000-000000000001';

const input = JobInput.parse({
  category: 'sales',
  title: 'Sales rep',
  description: 'Sell things',
  city: 'Cairo',
  employment_type: 'full_time',
  workplace: 'onsite',
  schedule: { work_days: [0, 1, 2, 3, 4], weekly_hours: 40 },
  salary: { min: 8000, max: 10000, basis: 'net' },
  requirements: [{ kind: 'must', text: 'Arabic' }],
});

function row(over: Partial<JobRow> = {}): JobRow {
  return {
    id: ID, slug: 'j-x', status: 'draft', category: 'sales', job_title_id: null, title: 'Sales rep', description: 'Sell things',
    city: 'Cairo', area: null, employment_type: 'full_time', workplace: 'onsite', work_days: [0, 1, 2, 3, 4], start_time: null,
    end_time: null, shift: 'none', weekly_hours: 40, schedule_is_must: false, salary_min: 8000, salary_max: 10000, salary_basis: 'net',
    salary_structure: 'fixed', show_salary: false, confidential: false, track: 'standard', shortlist_size: 5, published_at: null,
    requirements: [{ kind: 'must', text: 'Arabic', weight: 1, is_uncertain: false }], screening_questions: [], counts: {}, review: null,
    ...over,
  };
}

/** A fake job store that records every write. */
function fakeJobs(start: JobRow, lock: { status: string; salary_at_interview?: boolean }) {
  const calls: string[] = [];
  let current = start;
  const repo = {
    get: async () => current,
    list: async () => [current],
    lockForUpdate: async () => ({ salary_at_interview: false, ...lock }),
    insert: async () => { calls.push('insert'); return ID; },
    update: async (_id: string, j: typeof input) => { calls.push('update'); current = { ...current, title: j.title }; },
    replaceChildren: async () => { calls.push('replaceChildren'); },
    sendToReview: async () => { calls.push('sendToReview'); current = { ...current, status: 'pending_review' }; },
    close: async () => 3,
  } as unknown as JobRepository;
  const audit = { staffAction: async (a: string) => { calls.push(`audit:${a}`); } } as unknown as AuditLog;
  return { repo, audit, calls };
}
const writer = { require: async () => undefined } as unknown as StaffAccess;
const notWriter = { require: async () => { throw new HttpError(403, 'forbidden', ''); } } as unknown as StaffAccess;

const code = (e: unknown) => (e instanceof HttpError ? e.code : String(e));

test('S1 only a writer may change a job: nothing is written for anyone else', async () => {
  const f = fakeJobs(row(), { status: 'draft' });
  await assert.rejects(new CompanyJobService(f.repo, notWriter, f.audit).update(ID, input), (e) => code(e) === 'forbidden');
  assert.deepEqual(f.calls, []);
});

test('S2 a closed job is not editable', async () => {
  const f = fakeJobs(row({ status: 'closed' }), { status: 'closed' });
  await assert.rejects(new CompanyJobService(f.repo, writer, f.audit).update(ID, input), (e) => code(e) === 'job_not_editable');
  assert.deepEqual(f.calls, []);
});

test('S3 requirements are locked once anyone applied', async () => {
  const f = fakeJobs(row({ status: 'published', counts: { submitted: 2 } }), { status: 'published' });
  const changed = { ...input, requirements: [{ kind: 'must' as const, text: 'English', weight: 1, is_uncertain: false }] };
  await assert.rejects(new CompanyJobService(f.repo, writer, f.audit).update(ID, changed), (e) => code(e) === 'job_requirements_locked');
  assert.deepEqual(f.calls, []);
});

test('S4 a content change to a published job sends it back to review and is audited', async () => {
  const f = fakeJobs(row({ status: 'published' }), { status: 'published' });
  const out = await new CompanyJobService(f.repo, writer, f.audit).update(ID, { ...input, title: 'Senior sales rep' });
  assert.equal(out.status, 'pending_review');
  assert.deepEqual(f.calls, ['update', 'sendToReview', 'audit:job.update']);
});

test('S5 an edit that changes nothing writes no audit row and keeps the status', async () => {
  const f = fakeJobs(row({ status: 'published' }), { status: 'published' });
  const out = await new CompanyJobService(f.repo, writer, f.audit).update(ID, input);
  assert.equal(out.status, 'published');
  assert.deepEqual(f.calls, ['update']);
});

test('S6 only a draft goes to review, and never with salary to be set at the interview', async () => {
  const pub = fakeJobs(row({ status: 'published' }), { status: 'published' });
  await assert.rejects(new CompanyJobService(pub.repo, writer, pub.audit).submitForReview(ID), (e) => code(e) === 'job_not_draft');
  const sal = fakeJobs(row(), { status: 'draft', salary_at_interview: true });
  await assert.rejects(new CompanyJobService(sal.repo, writer, sal.audit).submitForReview(ID), (e) => code(e) === 'salary_exception_required');
  const ok = fakeJobs(row(), { status: 'draft' });
  assert.equal((await new CompanyJobService(ok.repo, writer, ok.audit).submitForReview(ID)).status, 'pending_review');
  assert.deepEqual(ok.calls, ['sendToReview', 'audit:job.submit']);
});

test('S7 returning a job to the company needs a reason, checked before the database', async () => {
  let reviewed = false;
  const repo = { review: async () => { reviewed = true; }, statusOf: async () => null } as unknown as AdminJobRepository;
  await assert.rejects(new JobReviewService(repo).review(ID, { decision: 'return_to_company' }), (e) => code(e) === 'reason_required');
  assert.equal(reviewed, false);
});

test('S8 consent: only the processing purpose, only the current text, and granting twice returns the active one', async () => {
  const active = { id: ID, purpose: 'application_processing', text_version: 'v2', company_id: null, job_id: null, granted_at: 'x', withdrawn_at: null };
  let granted = 0;
  const repo = {
    currentTextVersion: async () => 'v2',
    activePlatformWide: async () => active,
    grant: async () => { granted++; return active; },
  } as unknown as ConsentRepository;
  const s = new ConsentService(repo);
  await assert.rejects(s.grant('job_alerts', 'v2'), (e) => code(e) === 'consent_purpose_not_available');
  await assert.rejects(s.grant('application_processing', 'v1'), (e) => code(e) === 'consent_text_not_current');
  assert.equal((await s.grant('application_processing', 'v2')).purpose_label_ar, 'معالجة طلبات التقديم');
  assert.equal(granted, 0);
});

test('S9 an unreadable JSON body is a 400 on every write route, before any database work', async () => {
  const db: Db = { transaction: () => Promise.reject(new Error('the database must not be reached')) };
  const app = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {} , async sendText() {} } });
  const auth = { authorization: `Bearer ${await staffToken(OWNER_A, A)}` };
  for (const [method, url] of [['POST', '/v1/company/jobs'], ['PATCH', `/v1/company/jobs/${ID}`]]) {
    const r = await inject(app, { method: method!, url: url!, headers: auth, rawBody: '{not json' });
    assert.equal(r.statusCode, 400, `${method} ${url}`);
    assert.equal(r.json().code, 'bad_request');
  }
});
