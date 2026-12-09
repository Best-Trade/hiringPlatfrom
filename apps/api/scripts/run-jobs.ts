// Runs scheduled jobs by hand, or as the Node runtime's cron (docs/phase-3/BATCH-7-SCHEDULED-JOBS.md).
//   CRON_DATABASE_URL=postgresql://app_cron:CHANGE_ME@host/db pnpm --filter recruit-server jobs:run expire_jobs close_expired_absences
//   CRON_DATABASE_URL=... pnpm --filter recruit-server jobs:run --schedule "*/15 * * * *"
// The URL must be the cron login (member of app_jobs only), never app_api. Prints one JSON line per task; exits 1 if any failed.
import { createClientDb } from '../src/db/pg-client.js';
import { isTask, runTasks, SCHEDULES, TASKS, type Task } from '../src/jobs/schedule.js';
import { createLogger } from '../src/logging.js';

const url = process.env.CRON_DATABASE_URL;
if (!url) {
  console.error('CRON_DATABASE_URL is required (the cron login, not app_api)');
  process.exit(2);
}
const args = process.argv.slice(2);
let tasks: readonly Task[];
if (args[0] === '--schedule') {
  const s = SCHEDULES[args[1] ?? ''];
  if (!s) {
    console.error(`unknown schedule; one of: ${Object.keys(SCHEDULES).join(' | ')}`);
    process.exit(2);
  }
  tasks = s;
} else {
  const bad = args.filter((a) => !isTask(a));
  if (args.length === 0 || bad.length > 0) {
    console.error(`tasks: ${TASKS.join(', ')}${bad.length ? `\nunknown: ${bad.join(', ')}` : ''}`);
    process.exit(2);
  }
  tasks = args as Task[];
}
const out = await runTasks(createClientDb(url), tasks, createLogger());
process.exit(out.every((o) => o.ok) ? 0 : 1);
