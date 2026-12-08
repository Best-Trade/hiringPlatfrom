// Checks that the shared Preview database is what the repository says it is. Read this before running it:
//   node scripts/check-preview.mjs            checks the Preview Supabase project (needs the Supabase CLI logged in)
//   node scripts/check-preview.mjs --local    runs the same checks that apply to the local Docker database (tests this script)
// What it checks, in order:
//   1. the environment marker says "preview" (local: "local"), so this really is the database we think it is
//   2. every migration file in the repository is recorded as applied, in order, with the same statements, and nothing else is recorded
//   3. the role and grant audit (supabase/tests/role_audit_test.sql) passes
//   4. what the API login role can and cannot do (supabase/preview-checks/app_api_login_audit.sql) passes
//   5. the Supabase Data API is closed: the public (anon) key reads nothing over HTTP, and the anon and authenticated roles hold no
//      privilege on any table in the app schema. The key is fetched with the CLI, used in memory and never printed or written.
// It never changes data: the two audits only read the catalog and attempt writes that must be refused. It refuses to run against
// anything but the Preview project and names Production explicitly. It is run by a person, not by CI (CI has no Supabase login).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREVIEW_REF = 'hcgkcjjtbtvclhrkmbyd'; // hiringplatform-dev, the Preview database
const PRODUCTION_REF = 'nuiuajidhndjrybxjtcn'; // hiringplatform-prod: never touched
const root = path.join(import.meta.dirname, '..');
const local = process.argv.includes('--local');
const ref = (process.argv.find((a) => a.startsWith('--ref=')) ?? `--ref=${PREVIEW_REF}`).slice(6);
if (ref === PRODUCTION_REF) {
  console.error('Refusing: that is the Production project. This script only checks Preview.');
  process.exit(2);
}
if (!local && ref !== PREVIEW_REF) {
  console.error(`Refusing: ${ref} is not the Preview project.`);
  process.exit(2);
}

/** Runs SQL (text or a file) against the target and returns { ok, rows, message }. */
function run({ sql, file }) {
  let res;
  if (local) {
    const args = [
      'exec',
      '-i',
      process.env.LOCAL_DB_CONTAINER ?? 'hiring-local-pg',
      'psql',
      '-U',
      'postgres',
      '-d',
      'hiring',
      '-X',
      '-At',
      '-v',
      'ON_ERROR_STOP=1',
      '-F',
      '\t',
    ];
    res = spawnSync('docker', file ? args : [...args, '-c', sql], { input: file ? fs.readFileSync(file) : undefined, encoding: 'utf8' });
    const rows = (res.stdout ?? '')
      .split('\n')
      .filter((l) => l && !l.startsWith('NOTICE'))
      .map((l) => l.split('\t'));
    return { ok: res.status === 0, rows, message: firstError(res.stderr) };
  }
  // A file holds a DO block (audit); the CLI only lets a hosted database run those with --yes. They change nothing.
  // Plain queries go through a temporary file too, so no quoting is needed on any shell.
  // --agent yes: the CLI prints {"rows": [...]} JSON only in agent mode; in a person's terminal it prints a table instead.
  let tmp;
  if (!file) {
    tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'check-preview-')), 'q.sql');
    fs.writeFileSync(tmp, sql);
  }
  const flags = file ? ['--yes', '-f', file] : ['--read-only', '-f', tmp];
  res = spawnSync('pnpm', ['exec', 'supabase', 'db', 'query', `--remote=${ref}`, '--agent', 'yes', ...flags], {
    cwd: root,
    encoding: 'utf8',
    shell: true,
  });
  if (tmp) fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  const text = `${res.stdout ?? ''}`;
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  let rows = [];
  if (from >= 0 && to > from) {
    try {
      rows = JSON.parse(text.slice(from, to + 1)).rows ?? [];
    } catch {
      /* not JSON: the exit code decides */
    }
  }
  return { ok: res.status === 0, rows, message: firstError(`${res.stderr ?? ''}\n${text}`) };
}
const firstError = (t) =>
  (t ?? '')
    .split('\n')
    .find((l) => /error|fail/i.test(l))
    ?.trim()
    .slice(0, 200) ?? '';

/** Whitespace, semicolons and comments carry no meaning; the CLI stores statements split and trimmed, not the file bytes. */
const normalise = (s) =>
  s
    .replace(/--[^\n]*/g, '')
    .replace(/\s+/g, '')
    .replace(/;/g, '');

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
};

// 1. environment marker
{
  const expected = local ? 'local' : 'preview';
  const r = run({ sql: 'SELECT env FROM app.environment_marker' });
  const found = local ? r.rows[0]?.[0] : r.rows[0]?.env;
  check(`environment marker is "${expected}"`, r.ok && found === expected, r.ok ? `found ${found ?? 'no row'}` : r.message);
}

// 2. migrations recorded (hosted only: the local database is built by scripts/local-db.sh and keeps no history)
if (local) {
  console.log('SKIP  migrations recorded (the local database keeps no migration history)');
} else {
  const files = fs
    .readdirSync(path.join(root, 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const r = run({ sql: 'SELECT version, name, statements FROM supabase_migrations.schema_migrations ORDER BY version' });
  if (!r.ok) check('migrations recorded', false, r.message);
  else {
    const recorded = new Map(r.rows.map((x) => [x.version, x]));
    const problems = [];
    for (const f of files) {
      const [version, ...rest] = f.replace(/\.sql$/, '').split('_');
      const row = recorded.get(version);
      if (!row) problems.push(`${f} is not recorded`);
      else if (row.name !== rest.join('_')) problems.push(`${version} is recorded as "${row.name}"`);
      else if (
        normalise((row.statements ?? []).join(';\n')) !== normalise(fs.readFileSync(path.join(root, 'supabase', 'migrations', f), 'utf8'))
      )
        problems.push(`${f} differs from what was applied`);
    }
    for (const v of recorded.keys()) if (!files.some((f) => f.startsWith(`${v}_`))) problems.push(`${v} is recorded but has no file`);
    check(`all ${files.length} migrations are recorded, in order, with their statements`, problems.length === 0, problems.join('; '));
  }
}

// 3 and 4. the audits
for (const [name, file] of [
  ['role and grant audit (AUD-1..7)', 'supabase/tests/role_audit_test.sql'],
  ['API login role audit (AL-1..6)', 'supabase/preview-checks/app_api_login_audit.sql'],
]) {
  const r = run({ file: path.join(root, file) });
  check(name, r.ok, r.ok ? '' : r.message);
}

// 5. the Data API is closed (hosted only: a local Docker database has no Data API and no anon role)
if (local) {
  console.log('SKIP  Data API closed (the local database has no Data API)');
} else {
  const grants = run({
    sql: `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) r
          WHERE n.nspname = 'app' AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
            AND has_table_privilege(r.rolname, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')`,
  });
  check(
    'anon and authenticated hold no privilege on any app table',
    grants.ok && grants.rows[0]?.n === 0,
    grants.ok ? `${grants.rows[0]?.n} grants` : grants.message,
  );

  const keys = spawnSync('pnpm', ['exec', 'supabase', 'projects', 'api-keys', `--remote=${ref}`, '-o', 'json'], {
    cwd: root,
    encoding: 'utf8',
    shell: true,
  });
  let anon;
  try {
    const out = keys.stdout ?? '';
    anon = JSON.parse(out.slice(out.indexOf('['))).find((k) => (k.name ?? k.id) === 'anon')?.api_key;
  } catch {
    /* handled below */
  }
  if (!anon) check('Data API closed to the anon key', false, 'could not read the anon key with the CLI');
  else {
    const base = `https://${ref}.supabase.co/rest/v1/`;
    const probe = async (suffix) => {
      try {
        const res = await fetch(base + suffix, {
          headers: { apikey: anon, authorization: `Bearer ${anon}` },
          signal: AbortSignal.timeout(20000),
        });
        const body = await res.text();
        let rows = null;
        try {
          const j = JSON.parse(body);
          if (Array.isArray(j)) rows = j.length;
        } catch {
          /* not JSON */
        }
        return { status: res.status, rows };
      } catch (e) {
        return { error: e.cause?.code ?? e.name };
      }
    };
    const results5 = await Promise.all(['', 'jobs?select=id&limit=1', 'public_jobs?select=id&limit=1'].map(probe));
    const unreachable = results5.find((r) => r.error);
    // Closed means: no probe answers with rows, and none answers 200 with data. Any 4xx/5xx is a closed door.
    const open = results5.find((r) => r.rows !== null || r.status === 200);
    check(
      'Data API closed to the anon key (no rows, no schema)',
      !unreachable && !open,
      unreachable ? `could not reach it: ${unreachable.error}` : `statuses ${results5.map((r) => r.status).join(', ')}`,
    );
  }
}

const failed = results.filter((ok) => !ok).length;
console.log(failed === 0 ? `\nOK: ${local ? 'local database' : 'Preview'} matches the repository` : `\n${failed} CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
