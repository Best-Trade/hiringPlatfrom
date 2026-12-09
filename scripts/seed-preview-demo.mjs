// Puts synthetic demo staff and applicants into the Preview database, so the company screens can be tried on the real API.
//   node scripts/seed-preview-demo.mjs                   adds what is missing; prints the demo password only if it created accounts
//   node scripts/seed-preview-demo.mjs --reset-password  sets a new demo password for the three demo accounts and prints it
// What it adds, all to the existing SYNTHETIC company (e0000000-...-f1), with fixed ids so a second run changes nothing:
//   - three staff: demo-owner@, demo-recruiter@, demo-manager@ example.test (owner, recruiter, department manager of one job)
//   - an active "growth" subscription if the company has none
//   - a draft job (synthetic-draft)
//   - three synthetic candidates (phones +20140000xxxx are not real numbers) who applied to the published sales job, in three states
// It refuses to run against anything but the Preview project and names Production explicitly. The password is generated here, written
// nowhere, and stored only as a PBKDF2 hash in the format the API verifies (apps/api/src/auth/password.ts). Synthetic data only.
import { spawnSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREVIEW_REF = 'hcgkcjjtbtvclhrkmbyd'; // hiringplatform-dev, the Preview database
const PRODUCTION_REF = 'nuiuajidhndjrybxjtcn'; // hiringplatform-prod: never touched
const root = path.join(import.meta.dirname, '..');
const ref = (process.argv.find((a) => a.startsWith('--ref=')) ?? `--ref=${PREVIEW_REF}`).slice(6);
if (ref === PRODUCTION_REF) {
  console.error('Refusing: that is the Production project. This script only seeds Preview.');
  process.exit(2);
}
if (ref !== PREVIEW_REF) {
  console.error(`Refusing: ${ref} is not the Preview project.`);
  process.exit(2);
}
const resetPassword = process.argv.includes('--reset-password');

const COMPANY = 'e0000000-0000-0000-0000-0000000000f1';
const SALES_JOB = 'e0000000-0000-0000-0000-0000000000f2';
const DRAFT_JOB = 'e0000000-0000-0000-0000-0000000000f4';
const STAFF = [
  ['e1000000-0000-0000-0000-000000000001', 'مالك تجريبي', 'demo-owner@example.test', 'company_owner'],
  ['e1000000-0000-0000-0000-000000000002', 'مسؤول توظيف تجريبي', 'demo-recruiter@example.test', 'recruiter'],
  ['e1000000-0000-0000-0000-000000000003', 'مدير قسم تجريبي', 'demo-manager@example.test', 'dept_manager'],
];
const CANDIDATES = [
  ['e2000000-0000-0000-0000-000000000001', 'أحمد محمود', '+201400000101', 'submitted'],
  ['e2000000-0000-0000-0000-000000000002', 'سارة علي', '+201400000102', 'under_review'],
  ['e2000000-0000-0000-0000-000000000003', 'منى سامي', '+201400000103', 'shortlisted'],
];

/** The API's hash format: $pbkdf2-sha256$i=100000$<salt b64>$<hash b64>, no padding. */
function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password.normalize('NFKC'), salt, 100_000, 32, 'sha256');
  const b64 = (b) => b.toString('base64').replace(/=+$/, '');
  return `$pbkdf2-sha256$i=100000$${b64(salt)}$${b64(hash)}`;
}
function newPassword() {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(randomBytes(14), (b) => abc[b % abc.length]).join('') + '!7';
}

function query(sql, { write }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-preview-'));
  const file = path.join(dir, 'q.sql');
  fs.writeFileSync(file, sql);
  const res = spawnSync(
    'pnpm',
    ['exec', 'supabase', 'db', 'query', `--remote=${ref}`, '--agent', 'yes', ...(write ? ['--yes'] : ['--read-only']), '-f', file],
    {
      cwd: root,
      encoding: 'utf8',
      shell: true,
    },
  );
  fs.rmSync(dir, { recursive: true, force: true });
  const text = `${res.stdout ?? ''}`;
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (res.status !== 0 || from < 0) throw new Error(`query failed: ${(res.stderr || text).slice(0, 600)}`);
  return JSON.parse(text.slice(from, to + 1)).rows ?? [];
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// 1. the marker and the company must be what we think they are
const marker = query(
  `SELECT (SELECT env FROM app.environment_marker LIMIT 1) AS m, (SELECT count(*) FROM app.companies WHERE id = ${q(COMPANY)}) AS c;`,
  { write: false },
)[0];
if (Number(marker?.c) !== 1) {
  console.error('The SYNTHETIC company is not in this database; nothing to attach the demo accounts to.');
  process.exit(1);
}
if (marker.m !== 'preview') {
  console.error(`Refusing: the environment marker says "${marker.m}", not "preview".`);
  process.exit(2);
}

const existing = query(`SELECT count(*)::int AS n FROM app.staff_credentials WHERE staff_id IN (${STAFF.map((s) => q(s[0])).join(',')});`, {
  write: false,
});
const haveCredentials = Number(existing[0]?.n ?? 0) > 0;
const createPassword = !haveCredentials || resetPassword;
const password = createPassword ? newPassword() : null;

const sql = [
  'BEGIN;',
  `INSERT INTO app.company_subscriptions(company_id, plan_code, status, payment_method, current_period_start, current_period_end)
     VALUES (${q(COMPANY)}, 'growth', 'active', 'manual', now(), now() + interval '90 days') ON CONFLICT (company_id) DO NOTHING;`,
  ...STAFF.map(
    ([id, name, email, role]) =>
      `INSERT INTO app.staff_users(id, company_id, full_name, email, role) VALUES (${q(id)}, ${q(COMPANY)}, ${q(name)}, ${q(email)}, ${q(role)}) ON CONFLICT (id) DO NOTHING;`,
  ),
  `INSERT INTO app.staff_job_access(staff_id, job_id, company_id) VALUES (${q(STAFF[2][0])}, ${q(SALES_JOB)}, ${q(COMPANY)}) ON CONFLICT DO NOTHING;`,
  ...(createPassword
    ? [
        ...STAFF.map(
          ([id]) =>
            `INSERT INTO app.staff_credentials(staff_id, password_hash) VALUES (${q(id)}, ${q(hashPassword(password))})
             ON CONFLICT (staff_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, password_changed_at = now(), failed_attempts = 0, locked_until = NULL;`,
        ),
      ]
    : []),
  `INSERT INTO app.jobs(id, company_id, slug, category, title, description, city, employment_type, workplace, work_days, salary_min, salary_max, salary_basis, status, published_at, created_by)
     VALUES (${q(DRAFT_JOB)}, ${q(COMPANY)}, 'synthetic-draft', 'sales', 'مسودة وظيفة تجريبية', 'وصف تجريبي', 'القاهرة', 'full_time', 'onsite', '{0,1,2,3,4}', 8000, 12000, 'net', 'draft', NULL, ${q(STAFF[0][0])})
     ON CONFLICT (id) DO NOTHING;`,
  ...CANDIDATES.map(
    ([id, name, phone]) =>
      `INSERT INTO app.candidates(id, full_name, phone_e164, phone_verified_at) VALUES (${q(id)}, ${q(name)}, ${q(phone)}, now()) ON CONFLICT (id) DO NOTHING;`,
  ),
  `INSERT INTO app.consents(candidate_id, purpose, text_version)
     SELECT c.id, 'application_processing', (SELECT version FROM app.consent_texts WHERE purpose = 'application_processing' ORDER BY version DESC LIMIT 1)
     FROM app.candidates c
     WHERE c.id IN (${CANDIDATES.map((c) => q(c[0])).join(',')})
       AND NOT EXISTS (SELECT 1 FROM app.consents x WHERE x.candidate_id = c.id AND x.purpose = 'application_processing');`,
  ...CANDIDATES.map(
    ([id, , , status], i) =>
      `INSERT INTO app.applications(id, candidate_id, job_id, company_id, method, status, application_source, submitted_at)
       VALUES (${q(`e3000000-0000-0000-0000-00000000000${i + 1}`)}, ${q(id)}, ${q(SALES_JOB)}, ${q(COMPANY)}, 'manual', ${q(status)}, 'search', now() - interval '${i + 1} day')
       ON CONFLICT (id) DO NOTHING;`,
  ),
  'COMMIT;',
].join('\n');

query(sql, { write: true });
console.log('Demo data is in the Preview database (synthetic company, 3 applicants, 1 draft job).');
console.log('Accounts (sign in at /employer/login):');
for (const [, , email, role] of STAFF) console.log(`  ${email}  (${role})`);
if (password) console.log(`Password (shown once, stored nowhere): ${password}`);
else console.log('Accounts already had a password; it was not changed. Use --reset-password to set a new one.');
