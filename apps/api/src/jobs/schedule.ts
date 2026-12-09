import type { Db } from '../db/session.js';
import type { Logger } from '../types.js';

/**
 * Scheduled jobs (docs/phase-3/BATCH-7-SCHEDULED-JOBS.md). Every task is a database function run through app.run_job by the cron
 * role (app_jobs), which can do nothing else. Times are UTC: Cairo is UTC+2 (UTC+3 in summer), so 05:00 UTC is 07:00 or 08:00.
 */
export const TASKS = [
  'expire_jobs',
  'queue_interview_reminders',
  'queue_subscription_reminders',
  'queue_verification_reminders',
  'purge_auth_artifacts',
  'purge_staff_admin_tokens',
  'purge_idempotency_keys',
  'purge_expired_employee_documents',
  'close_expired_absences',
  'escalate_overdue_reports',
  'enforce_subscription_states',
  'refresh_matches',
] as const;
export type Task = (typeof TASKS)[number];

/** Cron expression (as in wrangler.jsonc "triggers") to the tasks it runs. Each task appears exactly once. */
export const SCHEDULES: Readonly<Record<string, readonly Task[]>> = {
  '*/15 * * * *': ['expire_jobs', 'queue_interview_reminders', 'close_expired_absences', 'escalate_overdue_reports', 'refresh_matches'],
  '0 * * * *': ['enforce_subscription_states', 'purge_auth_artifacts', 'purge_staff_admin_tokens'],
  '0 5 * * *': [
    'queue_subscription_reminders',
    'queue_verification_reminders',
    'purge_idempotency_keys',
    'purge_expired_employee_documents',
  ],
};

export const isTask = (t: string): t is Task => (TASKS as readonly string[]).includes(t);

export interface TaskOutcome {
  task: Task;
  ok: boolean;
  result?: unknown;
  error?: string;
}

/**
 * Runs each task in its own transaction, in order. A task that fails is recorded by the database (job_runs) and here, and the
 * next task still runs. The connection must be the cron login (member of app_jobs only), never the API's.
 */
export async function runTasks(db: Db, tasks: readonly Task[], log: Logger): Promise<TaskOutcome[]> {
  const out: TaskOutcome[] = [];
  for (const task of tasks) {
    try {
      const r = await db.transaction(async (tx) => (await tx.query<{ v: TaskOutcome }>('SELECT app.run_job($1) AS v', [task])).rows[0]!.v);
      out.push({ task, ok: r.ok, result: r.result, error: r.error ?? undefined });
      log[r.ok ? 'info' : 'error']('job_run', { task, ok: r.ok, error: r.error ?? undefined });
    } catch (e) {
      // the database could not even record the run (connection, permission): log the reason only
      const error = e instanceof Error ? e.message.slice(0, 120) : 'unknown';
      out.push({ task, ok: false, error });
      log.error('job_run', { task, ok: false, error });
    }
  }
  return out;
}
