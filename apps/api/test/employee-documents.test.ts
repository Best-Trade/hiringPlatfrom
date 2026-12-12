// The new employee uploads their documents, the company downloads and answers them, and forgotten files leave storage.
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import type { Db, Tx } from '../src/db/session.js';
import { drainStorageDeletions } from '../src/jobs/storage.js';
import { createLogger } from '../src/logging.js';
import type { FileStore, StoredFile } from '../src/shared/file-store.js';
import type { Router } from '../src/types.js';
import { makeTestDb, staffToken, testClientIp, token, JWT_CFG, PEPPER, A, B, OWNER_A, OWNER_B, CAND } from './helpers.js';

const EMP = 'e5000000-0000-0000-0000-0000000000d1';
const ITEM = 'e6000000-0000-0000-0000-0000000000d1';
const TASK = 'e6000000-0000-0000-0000-0000000000d2';
const spec = loadSpec();
const stored = new Map<string, StoredFile>();
const files: FileStore = {
  put: async (key, bytes, contentType) => void stored.set(key, { bytes, contentType }),
  get: async (key) => stored.get(key) ?? null,
  delete: async (key) => void stored.delete(key),
};
let app: Router;
let raw: PGlite;
let db: Db;
const auth: Record<string, string> = {};

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  // The cleanup runs as the jobs role, which the API's own role must not be able to do.
  db = {
    transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      return raw.transaction(async (x) => {
        await x.query('SET LOCAL ROLE app_jobs');
        return fn(x as unknown as Tx);
      }) as Promise<T>;
    },
  };
  app = buildApp({
    db: t.db,
    files,
    jwt: JWT_CFG,
    clientIp: testClientIp,
    otpPepper: PEPPER,
    sms: { async sendOtp() {}, async sendText() {} },
  });
  await raw.exec(`
    INSERT INTO app.employees(id, company_id, candidate_id, full_name, job_title, source, start_date, probation_months)
    VALUES ('${EMP}','${A}','${CAND}','سامي','محاسب','platform','2027-01-01',3);
    INSERT INTO app.onboarding_items(id, company_id, employee_id, kind, title, assignee, sensitive) VALUES
      ('${ITEM}','${A}','${EMP}','document','صورة البطاقة','employee',true),
      ('${TASK}','${A}','${EMP}','task','تجهيز اللابتوب','company',false);`);
  auth.employee = await token({ actor_kind: 'candidate', sub: CAND, candidate_id: CAND });
  auth.stranger = await token({
    actor_kind: 'candidate',
    sub: 'c0000000-0000-0000-0000-0000000000ff',
    candidate_id: 'c0000000-0000-0000-0000-0000000000ff',
  });
  auth.ownerA = await staffToken(OWNER_A, A);
  auth.ownerB = await staffToken(OWNER_B, B);
});

const PDF = new TextEncoder().encode('%PDF-1.4 synthetic');
async function call(method: string, path: string, who: string, body?: FormData | string, operationId?: string) {
  const r = await app.request(`/v1${path}`, {
    method,
    body,
    headers: { authorization: `Bearer ${auth[who]}`, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
  });
  if (operationId) {
    const op = spec.operations.find((o) => o.operationId === operationId);
    assert.ok(op, operationId);
    const v = checkResponse(op, r.status, r.headers.get('content-type') ?? '', await r.clone().json());
    assert.ok(v.ok, `${operationId} ${r.status}: ${v.errors.join('; ')}`);
  }
  return r;
}
function form(bytes: Uint8Array<ArrayBuffer> = PDF) {
  const f = new FormData();
  f.set('file', new Blob([bytes]), 'a.pdf');
  return f;
}
const code = async (r: Response) => ((await r.json()) as { code: string }).code;
const answer = (status: string, reject_note?: string) =>
  call('PATCH', `/employer/onboarding-items/${ITEM}`, 'ownerA', JSON.stringify({ status, reject_note }));
const queued = async () => (await raw.query<{ storage_key: string }>('SELECT storage_key FROM app.storage_deletions')).rows;

test('ED1 only the employee sees and uploads their own documents, and the type comes from the content', async () => {
  const mine = (await (await call('GET', '/me/onboarding', 'employee', undefined, 'getMyOnboarding')).json()) as { id: string }[];
  assert.deepEqual(
    mine.map((i) => i.id),
    [ITEM],
  );
  assert.deepEqual(await (await call('GET', '/me/onboarding', 'stranger')).json(), []);
  assert.equal((await call('POST', `/me/onboarding/${ITEM}/upload`, 'stranger', form())).status, 404);
  assert.equal((await call('POST', `/me/onboarding/${TASK}/upload`, 'employee', form())).status, 404);
  const html = new TextEncoder().encode('<script>alert(1)</script>');
  assert.equal(await code(await call('POST', `/me/onboarding/${ITEM}/upload`, 'employee', form(html))), 'file_type_not_allowed');
  assert.equal(stored.size, 0);

  const up = await call('POST', `/me/onboarding/${ITEM}/upload`, 'employee', form(), 'uploadMyDocument');
  assert.equal(up.status, 200);
  assert.equal(stored.size, 1);
  assert.equal(await code(await call('POST', `/me/onboarding/${ITEM}/upload`, 'employee', form())), 'item_not_uploadable');
});

test('ED2 their company downloads it, and each download is logged; another company cannot', async () => {
  assert.equal((await call('POST', `/employer/onboarding-items/${ITEM}/open`, 'ownerB')).status, 404);
  const r = await call('POST', `/employer/onboarding-items/${ITEM}/open`, 'ownerA');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition')!, /^attachment/);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PDF);
  const log = await raw.query<{ n: number }>('SELECT count(*)::int AS n FROM app.employee_document_access_log');
  assert.equal(log.rows[0]!.n, 1);
});

test('the API role cannot read or empty the deletion queue', async () => {
  const t = await makeTestDb();
  await assert.rejects(drainStorageDeletions(t.db, files, createLogger()), /permission denied/);
});

test('ED3 a rejected document is uploaded again, and the old file leaves storage', async () => {
  assert.equal((await answer('rejected', 'الصورة مش واضحة')).status, 200);
  assert.equal((await call('POST', `/me/onboarding/${ITEM}/upload`, 'employee', form())).status, 200);
  assert.equal(stored.size, 2);
  assert.equal((await queued()).length, 1);
  assert.equal(await drainStorageDeletions(db, files, createLogger()), 1);
  assert.equal(stored.size, 1);
  assert.deepEqual(await queued(), []);
});

test('ED4 after the retention purge the file itself is deleted; a storage failure keeps it queued', async () => {
  assert.equal((await answer('accepted')).status, 200);
  await raw.exec(`UPDATE app.onboarding_items SET purge_after = current_date WHERE id = '${ITEM}';
                  SELECT app.purge_expired_employee_documents();`);
  const failing: FileStore = { ...files, delete: async () => Promise.reject(new Error('down')) };
  assert.equal(await drainStorageDeletions(db, failing, createLogger()), 0);
  assert.equal((await queued()).length, 1);
  assert.equal(await drainStorageDeletions(db, files, createLogger()), 1);
  assert.equal(stored.size, 0);
  assert.equal(await code(await call('POST', `/employer/onboarding-items/${ITEM}/open`, 'ownerA')), 'document_not_available');
});

test('CV1 the candidate keeps one CV; the company reads it only from the shortlist on, and it is logged', async () => {
  const JOB = 'a2000000-0000-0000-0000-0000000000d9';
  const APP = 'a4000000-0000-0000-0000-0000000000d9';
  await raw.exec(`
    INSERT INTO app.jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,weekly_hours,salary_min,salary_max,salary_basis,show_salary,confidential,status,published_at,created_by)
    VALUES ('${JOB}','${A}','cv-job','sales','Rep','x','Cairo','full_time','onsite','{0,1,2}',40,8000,9000,'net',true,false,'published',now(),'${OWNER_A}');
    INSERT INTO app.consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
    INSERT INTO app.consents(candidate_id, purpose, text_version) VALUES ('${CAND}','application_processing','v1');
    INSERT INTO app.applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at)
    VALUES ('${APP}','${CAND}','${JOB}','${A}','manual','submitted','search',now());`);
  assert.deepEqual(await (await call('GET', '/me/cv', 'employee', undefined, 'getMyCv')).json(), { has_cv: false });
  assert.equal((await call('POST', '/me/cv', 'employee', form(), 'uploadMyCv')).status, 201);
  const before = stored.size;
  assert.equal((await call('POST', '/me/cv', 'employee', form())).status, 201); // replaces
  assert.equal(await drainStorageDeletions(db, files, createLogger()), 1);
  assert.equal(stored.size, before);
  assert.equal(((await (await call('GET', '/me/cv', 'employee')).json()) as { has_cv: boolean }).has_cv, true);

  assert.equal(await code(await call('POST', `/company/applications/${APP}/cv`, 'ownerA')), 'contact_locked');
  await raw.exec(`UPDATE app.applications SET status = 'shortlisted' WHERE id = '${APP}'`);
  assert.equal((await call('POST', `/company/applications/${APP}/cv`, 'ownerB')).status, 404);
  const r = await call('POST', `/company/applications/${APP}/cv`, 'ownerA');
  assert.equal(r.status, 200);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PDF);
  const seen = await raw.query<{ n: number }>(`SELECT count(*)::int AS n FROM app.audit_log WHERE action = 'candidate.view' AND entity_id = '${CAND}'`);
  assert.equal(seen.rows[0]!.n, 1);

  assert.equal((await call('DELETE', '/me/cv', 'employee')).status, 204);
  assert.equal(await code(await call('POST', `/company/applications/${APP}/cv`, 'ownerA')), 'document_not_available');
});
