// The company owner's team (migration 028): list, invite, and the invited person setting a password.
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import type { Router } from '../src/types.js';
import { inject, makeTestDb, staffToken, testClientIp, JWT_CFG, PEPPER, A, B, OWNER_A, RECRUITER_A, OWNER_B } from './helpers.js';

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
  app = buildApp({
    db: t.db,
    jwt: JWT_CFG,
    clientIp: testClientIp,
    otpPepper: PEPPER,
    webBaseUrl: 'https://jobs.test',
    sms: { async sendOtp() {}, async sendText() {} },
  });
  await raw.exec(`UPDATE app.company_subscriptions SET plan_code = 'growth' WHERE company_id IN ('${A}','${B}')`);
  tokens.ownerA = await staffToken(OWNER_A, A);
  tokens.recruiterA = await staffToken(RECRUITER_A, A);
  tokens.ownerB = await staffToken(OWNER_B, B);
});

const secret = (link: string) => link.split('/staff/setup/')[1]!;

test('TM1 only the owner sees the team, and only their own', async () => {
  const mine = await call('GET', '/company/team', 'ownerA', undefined, 'listTeam');
  assert.equal(mine.statusCode, 200, mine.body);
  assert.ok(mine.json().some((m: { id: string }) => m.id === OWNER_A));
  assert.ok(!mine.json().some((m: { id: string }) => m.id === OWNER_B));
  assert.equal((await call('GET', '/company/team', 'recruiterA')).statusCode, 403);
});

test('TM2 an invite makes a member and a link that sets their password once', async () => {
  const body = { email: 'new.recruiter@a.test', role: 'recruiter' };
  assert.equal((await call('POST', '/company/team', 'recruiterA', body)).statusCode, 403);
  const first = await call('POST', '/company/team', 'ownerA', body, 'inviteTeamMember');
  assert.equal(first.statusCode, 201, first.body);
  assert.match(first.json().setup_link, /^https:\/\/jobs\.test\/staff\/setup\/[A-Za-z0-9_-]{43}$/);
  const status = async () =>
    (await call('GET', '/company/team', 'ownerA')).json().find((m: { email: string }) => m.email === body.email).status;
  assert.equal(await status(), 'invited');

  // Inviting again replaces the lost link: the old one stops working.
  const second = await call('POST', '/company/team', 'ownerA', body);
  assert.equal(second.statusCode, 201, second.body);
  const set = (link: string) => call('POST', '/auth/staff/password-setup', null, { token: secret(link), password: 'A-long-password-1' });
  assert.equal((await set(first.json().setup_link)).statusCode, 410);
  assert.ok((await set(second.json().setup_link)).statusCode < 300);
  assert.equal(await status(), 'active');
});

test('TM3 an account that has a password, or belongs to another company, is never taken over', async () => {
  const again = await call('POST', '/company/team', 'ownerA', { email: 'new.recruiter@a.test', role: 'recruiter' });
  assert.equal(again.json().code, 'email_taken');
  const other = await call('POST', '/company/team', 'ownerB', { email: 'new.recruiter@a.test', role: 'recruiter' });
  assert.equal(other.json().code, 'email_taken');
});

test('TM5 the owner makes a new password link for their own member, and for nobody else', async () => {
  const id = (await call('GET', '/company/team', 'ownerA')).json().find((m: { role: string }) => m.role === 'recruiter').id;
  const url = `/company/team/${id}/setup-link`;
  assert.equal((await call('POST', url, 'recruiterA')).statusCode, 403);
  assert.equal((await call('POST', url, 'ownerB')).statusCode, 404);
  assert.equal((await call('POST', `/company/team/${OWNER_A}/setup-link`, 'ownerA')).statusCode, 404);

  const r = await call('POST', url, 'ownerA', undefined, 'newTeamPasswordLink');
  assert.equal(r.statusCode, 201, r.body);
  const set = { token: secret(r.json().setup_link), password: 'Another-password-1' };
  assert.ok((await call('POST', '/auth/staff/password-setup', null, set)).statusCode < 300);
});

test('TM4 the plan limits the size of the team', async () => {
  await raw.exec(`UPDATE app.plans SET max_team_members = 1 WHERE code = 'growth'`);
  const r = await call('POST', '/company/team', 'ownerA', { email: 'one.more@a.test', role: 'dept_manager' });
  assert.equal(r.json().code, 'plan_team_limit', r.body);
});
