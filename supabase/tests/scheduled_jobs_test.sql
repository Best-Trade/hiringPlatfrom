-- =====================================================================
-- Phase 3, migration 023: scheduled jobs (docs/phase-3/BATCH-7-SCHEDULED-JOBS.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/scheduled_jobs_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * only the cron role runs jobs, through app.run_job, by name; every run is recorded; admins read the record
--   * expired jobs stop and answer their open applications (like closing); shortlisted and later are left alone
--   * reminders are queued once: interview (24 hours before), subscription (7, 3, 1 days), verification renewal (30 days)
-- =====================================================================
SET search_path = app, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tester') THEN CREATE ROLE tester LOGIN; GRANT app_user TO tester; END IF;
END $$;

CREATE OR REPLACE FUNCTION app.expect_error(p_sql text, p_like text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql;
  EXCEPTION WHEN others THEN
    IF SQLERRM ILIKE '%' || p_like || '%' THEN RAISE NOTICE 'PASS %', p_label; RETURN; END IF;
    RAISE EXCEPTION '% FAIL: wrong error: %', p_label, SQLERRM;
  END;
  RAISE EXCEPTION '% FAIL: statement succeeded', p_label;
END $$;
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text) TO app_user, app_jobs;

-- ---------- seed (as owner) ----------
INSERT INTO companies(id,name,status,verification,verification_expires_at) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified', now() + interval '20 days'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified', now() + interval '200 days');
UPDATE company_subscriptions SET plan_code = 'pro', status = 'active', current_period_end = ((now()::date + 3)::timestamp + interval '12 hours')::timestamptz
 WHERE company_id = 'a0000000-0000-0000-0000-000000000001';
UPDATE company_subscriptions SET plan_code = 'pro', status = 'active', current_period_end = now() + interval '20 days'
 WHERE company_id = 'b0000000-0000-0000-0000-000000000002';
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO admin_users(id, full_name, email) VALUES ('ad000000-0000-0000-0000-000000000001','Admin','admin@sj.test');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,expires_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','sj-old','sales','Old','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now() - interval '40 days', now() + interval '1 hour','a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','sj-new','sales','New','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(), now() + interval '30 days','a1000000-0000-0000-0000-000000000001');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Mona','+201800000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Omar','+201800000002',now()),
 ('c0000000-0000-0000-0000-000000000003','Sara','+201800000003',now());
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version) SELECT id, 'application_processing', 'v1' FROM candidates;
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','shortlisted','direct',now()),
 ('a4000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','cv','interview_scheduled','direct',now());
-- the old job's end has passed (set after insert: publishing needs a future end)
UPDATE jobs SET expires_at = now() - interval '1 hour' WHERE id = 'a2000000-0000-0000-0000-000000000001';
INSERT INTO interviews(application_id,company_id,proposed_slots,scheduled_slot,location,status,link_token_hash,link_expires_at,created_by) VALUES
 ('a4000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001',
  ARRAY[tstzrange(now() + interval '20 hours', now() + interval '21 hours')], tstzrange(now() + interval '20 hours', now() + interval '21 hours'),
  'Office','confirmed', digest('sj-1','sha256'), now() + interval '3 days','a1000000-0000-0000-0000-000000000001'),
 ('a4000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001',
  ARRAY[tstzrange(now() + interval '30 hours', now() + interval '31 hours')], tstzrange(now() + interval '30 hours', now() + interval '31 hours'),
  'Office','confirmed', digest('sj-2','sha256'), now() + interval '3 days','a1000000-0000-0000-0000-000000000001');

-- ---------- who may run ----------
DO $$ BEGIN
  IF has_function_privilege('app_user', 'app.run_job(text)', 'EXECUTE') THEN RAISE EXCEPTION 'SJ1 FAIL api role may run jobs'; END IF;
  IF NOT has_function_privilege('app_jobs', 'app.run_job(text)', 'EXECUTE') THEN RAISE EXCEPTION 'SJ1 FAIL cron role cannot run jobs'; END IF;
  RAISE NOTICE 'PASS SJ1 only the cron role runs jobs';
END $$;
SET ROLE app_jobs;
SELECT app.expect_error($$SELECT app.run_job('drop_everything')$$, 'unknown_task', 'SJ2 an unknown task is refused');
SELECT app.expect_error($$SELECT count(*) FROM app.jobs$$, 'permission denied', 'SJ2b the cron role reads no table directly');

-- ---------- expired jobs ----------
DO $$ DECLARE r jsonb; BEGIN
  r := app.run_job('expire_jobs');
  IF (r->>'ok')::boolean IS NOT TRUE OR (r->'result'->>'jobs')::int <> 1 OR (r->'result'->>'applications')::int <> 1 THEN RAISE EXCEPTION 'SJ3 FAIL %', r; END IF;
  RAISE NOTICE 'PASS SJ3 one expired job, one application answered';
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM jobs WHERE id = 'a2000000-0000-0000-0000-000000000001') <> 'expired'
     OR (SELECT status FROM jobs WHERE id = 'a2000000-0000-0000-0000-000000000002') <> 'published' THEN RAISE EXCEPTION 'SJ4 FAIL jobs'; END IF;
  IF (SELECT status FROM applications WHERE id = 'a4000000-0000-0000-0000-000000000001') <> 'job_closed'
     OR (SELECT status FROM applications WHERE id = 'a4000000-0000-0000-0000-000000000002') <> 'shortlisted' THEN RAISE EXCEPTION 'SJ4 FAIL applications'; END IF;
  IF NOT EXISTS (SELECT 1 FROM application_status_history WHERE application_id = 'a4000000-0000-0000-0000-000000000001'
                 AND to_status = 'job_closed' AND changed_by_kind = 'system') THEN RAISE EXCEPTION 'SJ4 FAIL history'; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'job.expire' AND entity_id = 'a2000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'SJ4 FAIL audit'; END IF;
  RAISE NOTICE 'PASS SJ4 the expired job stops, a submitted application gets job_closed with history; shortlisted is left alone; audited';
  IF (SELECT count(*) FROM job_runs WHERE task = 'expire_jobs' AND ok AND finished_at IS NOT NULL) <> 1 THEN RAISE EXCEPTION 'SJ5 FAIL'; END IF;
  RAISE NOTICE 'PASS SJ5 every run is recorded with its result';
END $$;

-- ---------- reminders, queued once ----------
SET ROLE app_jobs;
SELECT app.run_job('queue_interview_reminders');
SELECT app.run_job('queue_interview_reminders');
SELECT app.run_job('queue_subscription_reminders');
SELECT app.run_job('queue_subscription_reminders');
SELECT app.run_job('queue_verification_reminders');
SELECT app.run_job('queue_verification_reminders');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM notifications WHERE template = 'interview_reminder') <> 1
     OR NOT EXISTS (SELECT 1 FROM notifications WHERE template = 'interview_reminder' AND recipient_id = 'c0000000-0000-0000-0000-000000000003' AND channel = 'sms') THEN
    RAISE EXCEPTION 'SJ6 FAIL %', (SELECT count(*) FROM notifications WHERE template = 'interview_reminder'); END IF;
  RAISE NOTICE 'PASS SJ6 one SMS reminder for the interview within 24 hours, none for the one after, even when run twice';
  IF (SELECT count(*) FROM notifications WHERE template = 'subscription_reminder') <> 1
     OR NOT EXISTS (SELECT 1 FROM notifications WHERE template = 'subscription_reminder' AND recipient_id = 'a1000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'SJ7 FAIL'; END IF;
  RAISE NOTICE 'PASS SJ7 the owner of a subscription ending in 3 days is reminded once a day; not the recruiter, not company B';
  IF (SELECT count(*) FROM notifications WHERE template = 'verification_renewal') <> 1
     OR NOT EXISTS (SELECT 1 FROM notifications WHERE template = 'verification_renewal' AND company_id = 'a0000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'SJ8 FAIL'; END IF;
  RAISE NOTICE 'PASS SJ8 the owner is reminded once that verification ends within 30 days';
END $$;

-- ---------- every existing maintenance job runs by name ----------
SET ROLE app_jobs;
DO $$ DECLARE t text; r jsonb; BEGIN
  FOREACH t IN ARRAY ARRAY['purge_auth_artifacts','purge_staff_admin_tokens','purge_idempotency_keys','purge_expired_employee_documents',
                           'close_expired_absences','escalate_overdue_reports','enforce_subscription_states'] LOOP
    r := app.run_job(t);
    IF (r->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'SJ9 FAIL % %', t, r; END IF;
  END LOOP;
  RAISE NOTICE 'PASS SJ9 the seven maintenance jobs of Phase 2 run through run_job';
END $$;
RESET ROLE;

-- ---------- who reads the record ----------
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.job_runs) THEN RAISE EXCEPTION 'SJ10 FAIL staff sees runs'; END IF;
  RAISE NOTICE 'PASS SJ10 company staff see no job runs';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.job_runs) < 14 THEN RAISE EXCEPTION 'SJ11 FAIL admin sees %', (SELECT count(*) FROM app.job_runs); END IF;
  RAISE NOTICE 'PASS SJ11 an admin reads every run';
END $$;
SELECT app.expect_error($$INSERT INTO app.job_runs(task) VALUES ('fake')$$, 'permission denied', 'SJ12 nobody writes runs directly');
COMMIT;
RESET ROLE;
