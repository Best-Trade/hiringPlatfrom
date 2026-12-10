// Verification documents: upload by the owner, list and download by an admin, then the request and decision that follow.
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import type { FileStore, StoredFile } from '../src/shared/file-store.js';
import type { Router } from '../src/types.js';
import { makeTestDb, staffToken, testClientIp, token, JWT_CFG, PEPPER, A, B, OWNER_A, RECRUITER_A, OWNER_B } from './helpers.js';

const ADMIN = 'ad000000-0000-0000-0000-0000000000e1';
const spec = loadSpec();
const stored = new Map<string, StoredFile>();
const files: FileStore = {
  put: async (key, bytes, contentType) => void stored.set(key, { bytes, contentType }),
  get: async (key) => stored.get(key) ?? null,
  delete: async (key) => void stored.delete(key),
};
let app: Router;
let noStore: Router;
const auth: Record<string, string> = {};

before(async () => {
  const { db, raw } = await makeTestDb();
  const base = { db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } };
  app = buildApp({ ...base, files });
  noStore = buildApp(base);
  await raw.exec(`INSERT INTO app.admin_users(id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'admin@docs.test');
                  UPDATE app.companies SET verification = 'not_submitted' WHERE id = '${A}'`);
  auth.ownerA = await staffToken(OWNER_A, A);
  auth.recruiterA = await staffToken(RECRUITER_A, A);
  auth.ownerB = await staffToken(OWNER_B, B);
  auth.admin = await token({ actor_kind: 'admin', sub: ADMIN });
});

const PDF = new TextEncoder().encode('%PDF-1.4 synthetic');
const call = (target: Router, method: string, path: string, who: string, body?: FormData | string) =>
  target.request(`/v1${path}`, {
    method,
    body,
    headers: { authorization: `Bearer ${auth[who]}`, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
  });
function form(docType: string, bytes: Uint8Array<ArrayBuffer> = PDF): FormData {
  const f = new FormData();
  f.set('doc_type', docType);
  f.set('file', new Blob([bytes], { type: 'application/pdf' }), 'a.pdf');
  return f;
}
const upload = (who: string, docType: string, bytes?: Uint8Array<ArrayBuffer>, target: Router = app) =>
  call(target, 'POST', '/employer/verification/documents', who, form(docType, bytes));
const code = async (r: Response) => ((await r.json()) as { code: string }).code;

test('D1 only the owner uploads; the type comes from the content; size is limited', async () => {
  assert.equal((await upload('recruiterA', 'tax_card')).status, 403);
  assert.equal(
    await code(await upload('ownerA', 'tax_card', new TextEncoder().encode('<script>alert(1)</script>'))),
    'file_type_not_allowed',
  );
  assert.equal(await code(await upload('ownerA', 'passport')), 'bad_request');
  const big = new Uint8Array(5 * 1024 * 1024 + 1);
  big.set(PDF);
  assert.equal((await upload('ownerA', 'tax_card', big)).status, 413);
  assert.equal(await code(await upload('ownerA', 'tax_card', PDF, noStore)), 'files_unavailable');
  assert.equal(stored.size, 0);
});

test('D2 both documents, then the request, the admin download, the call and "verified"', async () => {
  assert.equal(await code(await call(app, 'POST', '/employer/verification', 'ownerA')), 'documents_incomplete');
  assert.equal((await upload('ownerA', 'commercial_register')).status, 201);
  assert.equal((await upload('ownerA', 'tax_card')).status, 201);
  assert.ok([...stored.keys()].every((k) => k.startsWith(`company/${A}/`) && k.endsWith('.pdf')));
  assert.equal((await call(app, 'POST', '/employer/verification', 'ownerA')).status, 204);

  assert.equal((await call(app, 'GET', `/admin/companies/${A}/documents`, 'ownerA')).status, 403);
  const list = await call(app, 'GET', `/admin/companies/${A}/documents`, 'admin');
  const docs = (await list.json()) as { id: string }[];
  assert.equal(docs.length, 2);
  const op = spec.operations.find((o) => o.operationId === 'listCompanyDocuments')!;
  assert.ok(checkResponse(op, 200, 'application/json', docs).ok);
  assert.ok(!JSON.stringify(docs).includes('company/'), 'the storage key never leaves the API');

  assert.equal((await call(app, 'POST', `/admin/company-documents/${docs[0]!.id}/open`, 'ownerB')).status, 403);
  const file = await call(app, 'POST', `/admin/company-documents/${docs[0]!.id}/open`, 'admin');
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.match(file.headers.get('content-disposition') ?? '', /^attachment; filename="[a-z_]+\.pdf"$/);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), PDF);

  await call(
    app,
    'POST',
    `/admin/companies/${A}/verification-calls`,
    'admin',
    JSON.stringify({ result: 'passed', phone_called: '0100000000' }),
  );
  const decision = await call(
    app,
    'POST',
    `/admin/companies/${A}/verification-decision`,
    'admin',
    JSON.stringify({ decision: 'verified' }),
  );
  assert.equal(decision.status, 204);
});
