// Phase 3, batch 7: scheduled jobs. Criteria SJ1-SJ12 in docs/phase-3/BATCH-7-SCHEDULED-JOBS.md.
// The task rules are in supabase/tests/scheduled_jobs_test.sql; this file checks the schedule, the runner, the Worker's cron handler
// and the admin view of runs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { checkResponse, loadSpec } from '@hiring/contracts';
import { buildApp } from '../src/app.js';
import type { Db, Tx } from '../src/db/session.js';
import { runTasks, SCHEDULES, TASKS } from '../src/jobs/schedule.js';
import worker from '../src/worker.js';
import { inject, makeTestDb, staffToken, token, testClientIp, JWT_CFG, PEPPER, A, OWNER_A } from './helpers.js';
import type { Logger, Router } from '../src/types.js';

const ADMIN = 'ad000000-0000-0000-0000-0000000000b1';
let raw: PGlite;
let app: Router;
let cronDb: Db;
let apiDb: Db;
const tokens: Record<string, string> = {};
const lines: Array<{ level: string; event: string; data: Record<string, unknown> }> = [];
const log: Logger = {
  info: (event, data = {}) => lines.push({ level: 'info', event, data }),
  warn: (event, data = {}) => lines.push({ level: 'warn', event, data }),
  error: (event, data = {}) => lines.push({ level: 'error', event, data }),
};

before(async () => {
  const t = await makeTestDb();
  raw = t.raw;
  apiDb = t.db;
  // The cron connection: the role app_jobs only, as the app_cron login is in a real database.
  cronDb = {
    transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      return raw.transaction(async (x) => {
        await x.query('SET LOCAL ROLE app_jobs');
        return fn({ query: (sql, params) => x.query(sql, params as unknown[]) as never });
      });
    },
  };
  app = buildApp({ db: t.db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {}, async sendText() {} } });
  await raw.exec(`INSERT INTO app.admin_users(id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'admin@jobs.test')`);
  tokens.admin = await token({ actor_kind: 'admin', sub: ADMIN });
  tokens.ownerA = await staffToken(OWNER_A, A);
});

test('SJ1 every task runs on exactly one schedule, and every schedule is a Cron Trigger in wrangler.jsonc', async () => {
  const scheduled = Object.values(SCHEDULES).flat();
  assert.deepEqual([...scheduled].sort(), [...TASKS].sort());
  const fs = await import('node:fs');
  const wrangler = fs.readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  for (const cron of Object.keys(SCHEDULES)) assert.ok(wrangler.includes(`"${cron}"`), `${cron} missing from wrangler.jsonc`);
});

test('SJ2 the runner runs every task through the cron role and records each run', async () => {
  const out = await runTasks(cronDb, TASKS, log);
  assert.equal(out.length, TASKS.length);
  for (const o of out) assert.equal(o.ok, true, `${o.task}: ${o.error}`);
  const n = (await raw.query<{ n: number }>('SELECT count(*)::int AS n FROM app.job_runs WHERE ok')).rows[0]!.n;
  assert.equal(n, TASKS.length);
  assert.ok(lines.some((l) => l.event === 'job_run' && l.data.task === 'expire_jobs'));
});

test('SJ3 the API connection cannot run jobs: the failure is reported and the next task still runs', async () => {
  const out = await runTasks(apiDb, ['expire_jobs', 'close_expired_absences'], log);
  assert.deepEqual(
    out.map((o) => o.ok),
    [false, false],
  );
  assert.match(out[0]!.error ?? '', /permission denied/);
});

test('SJ4 the Worker cron handler does nothing without the cron database binding, and ignores unknown schedules', async () => {
  const waited: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => waited.push(p) };
  await worker.scheduled({ cron: '*/15 * * * *' }, { APP_ENV: 'preview' }, ctx);
  await worker.scheduled({ cron: '1 2 3 4 5' }, { HYPERDRIVE_CRON: { connectionString: 'postgresql://x@127.0.0.1:1/none' } }, ctx);
  assert.equal(waited.length, 0);
});

test('SJ5 admins read the runs, newest first, and can ask for failures only; staff cannot', async () => {
  const call = (url: string, who: string) =>
    inject(app, { method: 'GET', url: `/v1${url}`, headers: { authorization: `Bearer ${tokens[who]}` } });
  assert.equal((await call('/admin/job-runs', 'ownerA')).statusCode, 403);
  await raw.exec(`INSERT INTO app.job_runs(task, finished_at, ok, error) VALUES ('expire_jobs', now(), false, 'XX000 boom')`);
  const r = await call('/admin/job-runs?limit=5', 'admin');
  assert.equal(r.statusCode, 200, r.body);
  const o = loadSpec().operations.find((x) => x.operationId === 'listJobRuns')!;
  const v = checkResponse(o, r.statusCode, r.headers['content-type'] ?? '', r.json());
  assert.ok(v.ok, v.errors.join('; '));
  assert.equal(r.json().length, 5);
  const failed = (await call('/admin/job-runs?failed=true', 'admin')).json();
  assert.equal(failed.length, 1);
  assert.equal(failed[0].error, 'XX000 boom');
  assert.equal((await call('/admin/job-runs?task=expire_jobs', 'admin')).json().length, 2);
});
