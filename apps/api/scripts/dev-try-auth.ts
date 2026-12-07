// LOCAL ONLY. Walks through the Phase 2 login scenarios against the running API (pnpm dev) and prints what happened.
//   pnpm --filter recruit-server dev:seed-auth     (once, and again to reset the demo accounts)
//   pnpm --filter recruit-server dev:try-auth
// Uses the demo accounts from dev-seed-auth; scenario 8 disables the demo owner for a moment and turns them back on.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base32Decode, currentStep, totpCode } from '../src/auth/totp.js';
import { DEV_PASSWORD } from './dev-seed-auth-password.js';

const API = process.env.API_URL ?? 'http://127.0.0.1:3000';
const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.env.local');
const b32 = existsSync(envFile) ? /^DEV_ADMIN_TOTP_SECRET=(.+)$/m.exec(readFileSync(envFile, 'utf8'))?.[1]?.trim() : undefined;
const sql = (q: string) =>
  spawnSync(
    'docker',
    ['exec', '-i', process.env.LOCAL_DB_CONTAINER ?? 'hiring-local-pg', 'psql', '-U', 'postgres', '-d', 'hiring', '-qAt', '-c', q],
    { encoding: 'utf8' },
  );

type Body = { code?: string; access_token?: string; refresh_token?: string; plan?: { code?: string } };
type Res = { status: number; body: Body };
async function call(method: string, path: string, body?: unknown, token?: string): Promise<Res> {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Body };
}
const login = (email: string, password = DEV_PASSWORD, totp?: string) =>
  call('POST', '/v1/auth/staff/login', { email, password, ...(totp ? { totp } : {}) });

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ->  ${got}`);
}
const show = (r: Res) => `${r.status} ${r.body.code ?? (r.body.access_token ? 'tokens issued' : JSON.stringify(r.body).slice(0, 60))}`;

async function main() {
  if ((await fetch(`${API}/health/ready`).catch(() => null))?.status !== 200)
    throw new Error(`the API is not running on ${API}: start it with pnpm dev`);
  if (!b32) throw new Error('run `pnpm --filter recruit-server dev:seed-auth` first');

  const owner = await login('owner@demo.test');
  check('1 owner logs in with email and password', owner.status === 200, show(owner));
  const sub = await call('GET', '/v1/employer/subscription', undefined, owner.body.access_token);
  check('2 the owner token opens the company page', sub.status === 200, `${sub.status} plan ${sub.body.plan?.code}`);

  const wrong = await login('owner@demo.test', 'wrong-password'),
    ghost = await login('nobody@demo.test', 'wrong-password');
  check(
    '3 wrong password and unknown email get the same answer',
    wrong.status === 401 && JSON.stringify(wrong.body) === JSON.stringify(ghost.body),
    `${show(wrong)} / ${show(ghost)}`,
  );

  const r1 = await call('POST', '/v1/auth/refresh', { refresh_token: owner.body.refresh_token });
  check('4 refresh gives a new pair', r1.status === 200 && r1.body.refresh_token !== owner.body.refresh_token, show(r1));
  const reuse = await call('POST', '/v1/auth/refresh', { refresh_token: owner.body.refresh_token });
  const after = await call('POST', '/v1/auth/refresh', { refresh_token: r1.body.refresh_token });
  check(
    '5 reusing an old refresh token is refused and ends the whole session',
    reuse.status === 401 && after.status === 401,
    `${show(reuse)} / new one: ${show(after)}`,
  );

  const noCode = await login('admin@demo.test');
  check(
    '6 admin with the password only is asked for the TOTP code',
    noCode.status === 401 && noCode.body.code === 'totp_required',
    show(noCode),
  );
  const code = await totpCode(base32Decode(b32), currentStep());
  const admin = await login('admin@demo.test', DEV_PASSWORD, code);
  check('7 admin with password and TOTP code logs in', admin.status === 200, show(admin));
  const again = await login('admin@demo.test', DEV_PASSWORD, code);
  check('8 the same TOTP code does not work twice', again.status === 401, show(again));

  for (let i = 0; i < 5; i++) await login('recruiter@demo.test', `wrong-${i}`);
  const locked = await login('recruiter@demo.test');
  check(
    '9 after 5 wrong passwords the account is locked, even for the right password',
    locked.status === 401 && locked.body.code === 'invalid_credentials',
    show(locked),
  );

  const o2 = await login('owner@demo.test');
  sql("UPDATE app.staff_users SET status = 'disabled' WHERE email = 'owner@demo.test'");
  const cut = await call('GET', '/v1/employer/subscription', undefined, o2.body.access_token);
  sql("UPDATE app.staff_users SET status = 'active' WHERE email = 'owner@demo.test'");
  check(
    '10 a disabled employee is cut off at once, with a token that has not expired',
    cut.status === 401 && cut.body.code === 'session_revoked',
    show(cut),
  );

  const out = await call('POST', '/v1/auth/logout', { refresh_token: o2.body.refresh_token });
  const dead = await call('POST', '/v1/auth/refresh', { refresh_token: o2.body.refresh_token });
  check('11 after logout the refresh token is dead', out.status === 204 && dead.status === 401, `${out.status} / ${show(dead)}`);

  const otp = await call('POST', '/v1/auth/otp/request', { phone_e164: '+201000000099' });
  check('12 candidate asks for an SMS code (locally printed as [DEV SMS] in the pnpm dev window)', otp.status === 202, `${otp.status}`);

  console.log(failed ? `\n${failed} scenario(s) FAILED` : '\nALL 12 SCENARIOS PASSED. Run dev:seed-auth again to unlock the recruiter.');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
