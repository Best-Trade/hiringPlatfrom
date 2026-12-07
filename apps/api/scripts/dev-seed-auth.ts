// LOCAL ONLY. Creates demo accounts so staff and admin login can be tried by hand:
//   a company "Demo Co" with an owner and a recruiter, and a platform admin with a password and TOTP.
// Run again at any time: it resets the passwords, the failure counters and the locks, and keeps the admin's TOTP secret
// (stored in apps/api/.env.local as DEV_ADMIN_TOTP_SECRET), so the authenticator app keeps working.
//   pnpm --filter recruit-server dev:seed-auth
// Refuses any database whose environment marker is not 'local'.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/auth/password.js';
import { base32Decode, base32Encode, encryptTotpSecret, newTotpSecret, otpauthUri, parseTotpKey } from '../src/auth/totp.js';

import { DEV_PASSWORD } from './dev-seed-auth-password.js';
const CONTAINER = process.env.LOCAL_DB_CONTAINER ?? 'hiring-local-pg';
const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.env.local');

function psql(sql: string): string {
  const r = spawnSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'hiring', '-X', '-At', '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`psql failed: ${(r.stderr || r.error?.message || '').split('\n')[0]}`);
  return r.stdout.trim();
}

function envValue(name: string): string | undefined {
  if (!existsSync(envFile)) return undefined;
  return new RegExp(`^${name}=(.+)$`, 'm').exec(readFileSync(envFile, 'utf8'))?.[1]?.trim();
}
function ensureEnv(name: string, make: () => string): string {
  const v = envValue(name);
  if (v) return v;
  if (!existsSync(envFile)) throw new Error('apps/api/.env.local is missing: run `pnpm setup:env` first');
  const value = make();
  appendFileSync(envFile, `\n${name}=${value}\n`);
  console.log(`added ${name} to apps/api/.env.local`);
  return value;
}

async function main() {
  const marker = psql('SELECT env FROM app.environment_marker');
  if (marker !== 'local') throw new Error(`refusing: the database marker is '${marker}', not 'local'`);

  const key = parseTotpKey(ensureEnv('TOTP_ENC_KEY', () => randomBytes(32).toString('base64url')));
  const secret = base32Decode(ensureEnv('DEV_ADMIN_TOTP_SECRET', () => base32Encode(newTotpSecret())));
  const hash = await hashPassword(DEV_PASSWORD);
  const enc = Buffer.from(await encryptTotpSecret(key, secret)).toString('hex');

  psql(`
    BEGIN;
    INSERT INTO app.companies(id, name, status, verification) VALUES ('d0000000-0000-0000-0000-000000000001', 'Demo Co', 'active', 'verified')
      ON CONFLICT (id) DO NOTHING;
    INSERT INTO app.staff_users(id, company_id, full_name, email, role, status) VALUES
      ('d1000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'Demo Owner', 'owner@demo.test', 'company_owner', 'active'),
      ('d1000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000001', 'Demo Recruiter', 'recruiter@demo.test', 'recruiter', 'active')
      ON CONFLICT (id) DO UPDATE SET status = 'active';
    INSERT INTO app.staff_credentials(staff_id, password_hash) VALUES
      ('d1000000-0000-0000-0000-000000000001', '${hash}'), ('d1000000-0000-0000-0000-000000000002', '${hash}')
      ON CONFLICT (staff_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, failed_attempts = 0, last_failed_at = NULL, locked_until = NULL;
    INSERT INTO app.admin_users(id, full_name, email, status) VALUES ('ad0000d0-0000-0000-0000-000000000001', 'Demo Admin', 'admin@demo.test', 'active')
      ON CONFLICT (id) DO UPDATE SET status = 'active';
    INSERT INTO app.admin_credentials(admin_id, password_hash, totp_secret_enc, totp_enabled_at) VALUES
      ('ad0000d0-0000-0000-0000-000000000001', '${hash}', '\\x${enc}', now())
      ON CONFLICT (admin_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, totp_secret_enc = EXCLUDED.totp_secret_enc,
        totp_enabled_at = now(), totp_last_step = NULL, failed_attempts = 0, last_failed_at = NULL, locked_until = NULL;
    COMMIT;`);

  console.log(`
Demo accounts ready (local database only). Password for all three: ${DEV_PASSWORD}
  company owner : owner@demo.test
  recruiter     : recruiter@demo.test
  admin         : admin@demo.test   (needs a TOTP code)

Admin TOTP: add this to an authenticator app (Google Authenticator, Microsoft Authenticator...) as a setup key:
  ${base32Encode(secret)}
or open this link on the phone:
  ${otpauthUri('Hiring (local)', 'admin@demo.test', secret)}
or print the current code with:  pnpm --filter recruit-server dev:totp

Restart \`pnpm dev\` if TOTP_ENC_KEY was just added, so the API reads it.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
