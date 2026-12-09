# Phase 3, batch 7: scheduled jobs

Status: built on `phase-3/core-backend`. Database: migration 023 (`app.job_runs`, `app.run_job`, `app.expire_jobs`,
`app.queue_interview_reminders`, `app.queue_subscription_reminders`, `app.queue_verification_reminders`). API:
`apps/api/src/jobs/schedule.ts`, the Worker's `scheduled` handler (`src/worker.ts`), `scripts/run-jobs.ts`, and
`GET /v1/admin/job-runs`. Login role: `supabase/roles/app_cron.sql`. Tests: `supabase/tests/scheduled_jobs_test.sql` and
`apps/api/test/scheduled-jobs.test.ts`.

## How it works

- The cron role `app_jobs` can execute one new function, `app.run_job(task)`, plus the maintenance functions of Phase 2. It reads
  no table and cannot act as a user (CAT6, CAT7 still pass). The login `app_cron` is a member of `app_jobs` only.
- `app.run_job` runs one named task, writes a row in `app.job_runs` with its result or its error, and never raises for a failing
  task: one broken task cannot stop the others in the same tick. Admins read the runs at `GET /v1/admin/job-runs`.
- Cloudflare Cron Triggers call the Worker; each schedule runs its tasks in order, each in its own transaction.

| Schedule (UTC) | Tasks |
| --- | --- |
| every 15 minutes | expire_jobs, queue_interview_reminders, close_expired_absences, escalate_overdue_reports, refresh_matches (batch 8) |
| every hour | enforce_subscription_states, purge_auth_artifacts, purge_staff_admin_tokens |
| daily 05:00 (07:00 Cairo in winter) | queue_subscription_reminders, queue_verification_reminders, purge_idempotency_keys, purge_expired_employee_documents |

## Criteria

- **SJ1** Only the cron role runs jobs (the API role cannot: its run fails and is reported). (SQL SJ1, API SJ3)
- **SJ2** An unknown task is refused; the cron role reads no table. (SQL SJ2, SJ2b)
- **SJ3** A published or paused job past its end date becomes `expired`; its submitted, voice-requested and under-review
  applications get `job_closed` with history by the system, as when a company closes a job; shortlisted and later are left alone;
  each expiry is audited. (SQL SJ3, SJ4)
- **SJ4** Every run is recorded with its result, or its error. (SQL SJ5, API SJ2)
- **SJ5** One SMS reminder per confirmed interview, queued within the 24 hours before it, even if the job runs many times. (SQL SJ6)
- **SJ6** The owner (not the recruiter) of a subscription ending in 7, 3 or 1 days gets one reminder a day. (SQL SJ7)
- **SJ7** The owner of a company whose verification ends within 30 days gets one reminder a week. (SQL SJ8)
- **SJ8** The seven maintenance jobs of Phase 2 run through `run_job`. (SQL SJ9, API SJ2)
- **SJ9** Company staff see no runs; admins see all; nobody writes runs directly. (SQL SJ10-SJ12, API SJ5)
- **SJ10** Every task is on exactly one schedule and every schedule is a Cron Trigger in `wrangler.jsonc`. (API SJ1)
- **SJ11** Without the cron database binding the Worker only logs `cron_not_configured`; unknown schedules are ignored. (API SJ4)

## Setup the owner does once per environment (not done yet)

1. Run `supabase/roles/app_cron.sql` as the migration owner, then set its password (`ALTER ROLE app_cron PASSWORD '...'`).
2. Create a second Hyperdrive config whose origin is the `app_cron` login (caching disabled, like the first), and add it to
   `wrangler.jsonc` as `{ "binding": "HYPERDRIVE_CRON", "id": "..." }`.
3. Until then, the cron ticks only log `cron_not_configured`. Jobs can also be run by hand:
   `CRON_DATABASE_URL=... pnpm --filter recruit-server jobs:run --schedule "*/15 * * * *"`.

## Not in this batch

- Sending queued notifications (SMS and email) is the notification sender of Phase 5. The reminders are queued rows until then.
- `app.job_runs` keeps every run; a retention purge can follow when the volume matters (about 1,000 rows a day).
