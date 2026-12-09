// Staff and admin login (migration 016 + modules/identity): password, lockout, no account enumeration, admin TOTP,
// refresh rotation with reuse detection, and the membership check on every request (withSession).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import type { Router } from '../src/types.js';
import { buildApp } from '../src/app.js';
import { verifyToken } from '../src/auth/jwt.js';
import { hashPassword } from '../src/auth/password.js';
import { currentStep, encryptTotpSecret, totpCode } from '../src/auth/totp.js';
import type { Db } from '../src/db/session.js';
import { A, AUDIENCE, inject, JWT_CFG, makeTestDb, OWNER_A, PEPPER, RECRUITER_A, testClientIp } from './helpers.js';

let db: Db; let raw: PGlite; let app: Router;
const TOTP_KEY = new Uint8Array(32).fill(9);
const SECRET = new TextEncoder().encode('admin-totp-secret-20') as Uint8Array<ArrayBuffer>;
const ADMIN = 'ad000000-0000-0000-0000-0000000000a1';
const ADMIN_NO_TOTP = 'ad000000-0000-0000-0000-0000000000a2';
const PW = 'staff-password-1234';

before(async () => {
  ({ db, raw } = await makeTestDb());
  app = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {} , async sendText() {} }, totpKey: TOTP_KEY });
  const h = await hashPassword(PW, 1000);
  const enc = Buffer.from(await encryptTotpSecret(TOTP_KEY, SECRET)).toString('hex');
  await raw.query(`INSERT INTO app.staff_credentials(staff_id, password_hash) VALUES ($1, $2), ($3, $2)`, [OWNER_A, h, RECRUITER_A]);
  await raw.exec(`
    INSERT INTO app.admin_users(id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'admin@platform.test'), ('${ADMIN_NO_TOTP}', 'Admin 2', 'admin2@platform.test');
    INSERT INTO app.admin_credentials(admin_id, password_hash, totp_secret_enc, totp_enabled_at) VALUES ('${ADMIN}', '${h}', '\\x${enc}', now());
    INSERT INTO app.admin_credentials(admin_id, password_hash) VALUES ('${ADMIN_NO_TOTP}', '${h}');`);
});

const post = (url: string, payload: unknown) => inject(app, { method: 'POST', url, payload: payload as object });
const login = (email: string, password = PW, totp?: string) => post('/v1/auth/staff/login', { email, password, ...(totp ? { totp } : {}) });
const sub = (t: string) => inject(app, { method: 'GET', url: '/v1/employer/subscription', headers: { authorization: `Bearer ${t}` } });

test('SL1 staff login: the token is a staff token for the right company, with the staff audience, and works', async () => {
  const r = await login('OA@a.test');                 // email is case-insensitive
  assert.equal(r.statusCode, 200);
  const c = await verifyToken(r.json().access_token, JWT_CFG);
  assert.deepEqual([c.actor_kind, c.sub, c.actor_kind === 'staff' && c.company_id], ['staff', OWNER_A, A]);
  const [, payload] = r.json().access_token.split('.');
  assert.equal(JSON.parse(Buffer.from(payload, 'base64url').toString()).aud, `${AUDIENCE}:staff`);
  assert.equal((await sub(r.json().access_token)).statusCode, 200);
});
test('SL2 no enumeration: unknown email, wrong password, no credentials all answer the same', async () => {
  const a = await login('nobody@a.test'), b = await login('ra@a.test', 'wrong-password-123'), c = await login('ob@b.test');
  for (const r of [a, b, c]) assert.equal(r.statusCode, 401);
  assert.equal(a.body, b.body); assert.equal(b.body, c.body);
  assert.equal(a.json().code, 'invalid_credentials');
});
test('SL3 lockout: 5 failures lock the account; the right password is then refused the same way; it opens when the lock ends', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('ra@a.test', `wrong-${i}-password`)).statusCode, 401);
  const locked = await login('ra@a.test');
  assert.equal(locked.statusCode, 401); assert.equal(locked.json().code, 'invalid_credentials');
  await raw.query(`UPDATE app.staff_credentials SET locked_until = now() - interval '1 second' WHERE staff_id = $1`, [RECRUITER_A]);
  assert.equal((await login('ra@a.test')).statusCode, 200);
  const f = await raw.query<{ failed_attempts: number }>('SELECT failed_attempts FROM app.staff_credentials WHERE staff_id = $1', [RECRUITER_A]);
  assert.equal(f.rows[0]!.failed_attempts, 0);       // success resets the count
});
test('SL4 refresh rotation: a new pair each time; replaying the old token kills the whole family', async () => {
  const r1 = (await login('oa@a.test')).json();
  const r2 = await post('/v1/auth/refresh', { refresh_token: r1.refresh_token });
  assert.equal(r2.statusCode, 200);
  assert.notEqual(r2.json().refresh_token, r1.refresh_token);
  assert.equal((await verifyToken(r2.json().access_token, JWT_CFG)).actor_kind, 'staff');
  assert.equal((await post('/v1/auth/refresh', { refresh_token: r1.refresh_token })).statusCode, 401);   // reuse
  assert.equal((await post('/v1/auth/refresh', { refresh_token: r2.json().refresh_token })).statusCode, 401); // family revoked
});
test('SL5 logout revokes the refresh token', async () => {
  const r = (await login('oa@a.test')).json();
  assert.equal((await post('/v1/auth/logout', { refresh_token: r.refresh_token })).statusCode, 204);
  assert.equal((await post('/v1/auth/refresh', { refresh_token: r.refresh_token })).statusCode, 401);
});
test('SL6 a disabled staff member: the live token stops at once (session_revoked), login and refresh are refused', async () => {
  const r = (await login('oa@a.test')).json();
  await raw.query(`UPDATE app.staff_users SET status = 'disabled' WHERE id = $1`, [OWNER_A]);
  try {
    const s = await sub(r.access_token);
    assert.equal(s.statusCode, 401); assert.equal(s.json().code, 'session_revoked');
    assert.equal((await login('oa@a.test')).statusCode, 401);
    assert.equal((await post('/v1/auth/refresh', { refresh_token: r.refresh_token })).statusCode, 401);
  } finally {
    await raw.query(`UPDATE app.staff_users SET status = 'active' WHERE id = $1`, [OWNER_A]);
  }
});

const code = async (offset = 0) => totpCode(SECRET, currentStep() + offset);
test('AL1 admin: password alone = totp_required; wrong code = invalid; right code = admin token with the admin audience', async () => {
  const noCode = await login('admin@platform.test');
  assert.equal(noCode.statusCode, 401); assert.equal(noCode.json().code, 'totp_required');
  const c = await code();
  const wrongCode = c === '000000' ? '111111' : '000000';
  const bad = await login('admin@platform.test', PW, wrongCode);
  assert.equal(bad.statusCode, 401); assert.equal(bad.json().code, 'invalid_credentials');
  const ok = await login('admin@platform.test', PW, c);
  assert.equal(ok.statusCode, 200);
  const claims = await verifyToken(ok.json().access_token, JWT_CFG);
  assert.deepEqual([claims.actor_kind, claims.sub], ['admin', ADMIN]);
});
test('AL2 a TOTP code is accepted once (replay refused)', async () => {
  await raw.query(`UPDATE app.admin_credentials SET totp_last_step = NULL WHERE admin_id = $1`, [ADMIN]);
  const c = await code(-1);                            // previous step, still inside the window
  assert.equal((await login('admin@platform.test', PW, c)).statusCode, 200);
  assert.equal((await login('admin@platform.test', PW, c)).statusCode, 401);
});
test('AL3 the right code with a wrong password is refused, and an admin without TOTP cannot log in', async () => {
  assert.equal((await login('admin@platform.test', 'wrong-password-xyz', await code(1))).json().code, 'invalid_credentials');
  const n = await login('admin2@platform.test', PW, '123456');
  assert.equal(n.statusCode, 401);
  assert.equal((await login('admin2@platform.test')).json().code, 'totp_not_set_up');
});
test('AL4 admin lockout after 5 failures, including wrong TOTP codes', async () => {
  await raw.query(`UPDATE app.admin_credentials SET failed_attempts = 0, locked_until = NULL, totp_last_step = NULL WHERE admin_id = $1`, [ADMIN]);
  const right = await code();
  const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await login('admin@platform.test', PW, wrong);
  const r = await login('admin@platform.test', PW, right);
  assert.equal(r.statusCode, 401); assert.equal(r.json().code, 'invalid_credentials');
  await raw.query(`UPDATE app.admin_credentials SET failed_attempts = 0, locked_until = NULL WHERE admin_id = $1`, [ADMIN]);
});
test('AL5 admin refresh rotates to an admin token; a disabled admin is refused on refresh', async () => {
  await raw.query(`UPDATE app.admin_credentials SET totp_last_step = NULL WHERE admin_id = $1`, [ADMIN]);
  const r = (await login('admin@platform.test', PW, await code())).json();
  const n = await post('/v1/auth/refresh', { refresh_token: r.refresh_token });
  assert.equal(n.statusCode, 200);
  assert.equal((await verifyToken(n.json().access_token, JWT_CFG)).actor_kind, 'admin');
  await raw.query(`UPDATE app.admin_users SET status = 'disabled' WHERE id = $1`, [ADMIN]);
  try {
    assert.equal((await post('/v1/auth/refresh', { refresh_token: n.json().refresh_token })).statusCode, 401);
  } finally {
    await raw.query(`UPDATE app.admin_users SET status = 'active' WHERE id = $1`, [ADMIN]);
  }
});
test('AL6 the login body is strict: bad email, bad code shape, unknown field = 400', async () => {
  assert.equal((await login('not-an-email')).statusCode, 400);
  assert.equal((await post('/v1/auth/staff/login', { email: 'oa@a.test', password: PW, totp: '12ab56' })).statusCode, 400);
  assert.equal((await post('/v1/auth/staff/login', { email: 'oa@a.test', password: PW, extra: 1 })).statusCode, 400);
});
