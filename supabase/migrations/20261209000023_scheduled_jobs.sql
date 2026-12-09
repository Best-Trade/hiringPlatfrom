-- Phase 3, batch 7: scheduled jobs (docs/phase-3/BATCH-7-SCHEDULED-JOBS.md, SJ1-SJ12). New migration: applied migrations are never
-- edited. Tests first: supabase/tests/scheduled_jobs_test.sql.
--
-- * One entry point for the cron role: app.run_job(task). It runs one named task, records the run in app.job_runs (with its result
--   or its error) and never raises for a task that fails, so one broken task cannot stop the others in the same tick.
-- * The cron role (app_jobs) can run nothing else new, and reads no table. The API role cannot run jobs (CAT6).
-- * New tasks: expire_jobs (like closing a job, by the system), and three reminders queued once each as notifications:
--   interview (within 24 hours), subscription (7, 3 and 1 days before the end) and verification renewal (30 days before).
--   Sending queued notifications is the notification sender's work (Phase 5).

-- ---------------------------------------------------------------------
-- 1. The record of runs (admins read it)
-- ---------------------------------------------------------------------
CREATE TABLE app.job_runs (
  id          bigserial PRIMARY KEY,
  task        text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  ok          boolean,
  result      jsonb,
  error       text
);
CREATE INDEX ON app.job_runs(task, started_at DESC);
ALTER TABLE app.job_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.job_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY job_runs_admin ON app.job_runs FOR SELECT USING (app.is_admin());
REVOKE ALL ON app.job_runs FROM app_user;
GRANT SELECT ON app.job_runs TO app_user;

ALTER TABLE app.interviews ADD COLUMN reminder_queued_at timestamptz;

-- ---------------------------------------------------------------------
-- 2. New tasks
-- ---------------------------------------------------------------------
-- A published or paused job past its end date stops, and answers its open applications as closing does (migration 018).
CREATE FUNCTION app.expire_jobs() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE nj int; na int;
BEGIN
  WITH ex AS (
    UPDATE app.jobs SET status = 'expired'
     WHERE status IN ('published', 'paused') AND expires_at IS NOT NULL AND expires_at <= now()
    RETURNING id, company_id),
  au AS (
    INSERT INTO app.audit_log(actor_kind, company_id, action, entity_type, entity_id)
    SELECT 'system', company_id, 'job.expire', 'job', id FROM ex RETURNING 1)
  SELECT count(*) INTO nj FROM ex;

  WITH old AS (
    SELECT a.id, a.company_id, a.status FROM app.applications a JOIN app.jobs j ON j.id = a.job_id
     WHERE j.status = 'expired' AND a.status IN ('submitted', 'voice_requested', 'under_review') FOR UPDATE OF a),
  upd AS (
    UPDATE app.applications a SET status = 'job_closed', final_response_at = coalesce(a.final_response_at, now())
      FROM old WHERE a.id = old.id RETURNING a.id)
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind)
  SELECT old.id, old.company_id, old.status, 'job_closed', 'system' FROM old JOIN upd ON upd.id = old.id;
  GET DIAGNOSTICS na = ROW_COUNT;
  RETURN jsonb_build_object('jobs', nj, 'applications', na);
END $$;

-- An SMS reminder for each confirmed interview that starts within 24 hours, once.
CREATE FUNCTION app.queue_interview_reminders() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  WITH due AS (
    UPDATE app.interviews i SET reminder_queued_at = now()
     WHERE i.status = 'confirmed' AND i.reminder_queued_at IS NULL
       AND lower(i.scheduled_slot) > now() AND lower(i.scheduled_slot) <= now() + interval '24 hours'
    RETURNING i.application_id, i.company_id)
  INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
  SELECT 'candidate', a.candidate_id, due.company_id, 'sms', 'interview_reminder'
    FROM due JOIN app.applications a ON a.id = due.application_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('queued', n);
END $$;

-- The owners of a subscription ending in 7, 3 or 1 days, once a day (app.subscriptions_to_remind, migration 004).
CREATE FUNCTION app.queue_subscription_reminders() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
  SELECT 'staff', u.id, r.company_id, 'email', 'subscription_reminder'
    FROM app.subscriptions_to_remind() r
    JOIN app.staff_users u ON u.company_id = r.company_id AND u.role = 'company_owner' AND u.status = 'active'
   WHERE NOT EXISTS (SELECT 1 FROM app.notifications n
                      WHERE n.template = 'subscription_reminder' AND n.recipient_id = u.id
                        AND n.created_at >= date_trunc('day', now()));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('queued', n);
END $$;

-- The owners of a company whose verification ends within 30 days, at most once a week (app.verification_renewal_due, 004).
CREATE FUNCTION app.queue_verification_reminders() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
  SELECT 'staff', u.id, r.company_id, 'email', 'verification_renewal'
    FROM app.verification_renewal_due() r
    JOIN app.staff_users u ON u.company_id = r.company_id AND u.role = 'company_owner' AND u.status = 'active'
   WHERE NOT EXISTS (SELECT 1 FROM app.notifications n
                      WHERE n.template = 'verification_renewal' AND n.recipient_id = u.id
                        AND n.created_at >= now() - interval '7 days');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('queued', n);
END $$;

-- ---------------------------------------------------------------------
-- 3. The cron role's single entry point
-- ---------------------------------------------------------------------
CREATE FUNCTION app.run_job(p_task text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE rid bigint; res jsonb; err text;
BEGIN
  IF p_task IS NULL OR p_task NOT IN ('expire_jobs', 'queue_interview_reminders', 'queue_subscription_reminders',
                                      'queue_verification_reminders', 'purge_auth_artifacts', 'purge_staff_admin_tokens',
                                      'purge_idempotency_keys', 'purge_expired_employee_documents', 'close_expired_absences',
                                      'escalate_overdue_reports', 'enforce_subscription_states') THEN
    RAISE EXCEPTION 'unknown_task';
  END IF;
  INSERT INTO app.job_runs(task) VALUES (p_task) RETURNING id INTO rid;
  BEGIN
    res := CASE p_task
      WHEN 'expire_jobs'                      THEN app.expire_jobs()
      WHEN 'queue_interview_reminders'        THEN app.queue_interview_reminders()
      WHEN 'queue_subscription_reminders'     THEN app.queue_subscription_reminders()
      WHEN 'queue_verification_reminders'     THEN app.queue_verification_reminders()
      WHEN 'purge_auth_artifacts'             THEN jsonb_build_object('count', app.purge_auth_artifacts())
      WHEN 'purge_staff_admin_tokens'         THEN jsonb_build_object('count', app.purge_staff_admin_tokens())
      WHEN 'purge_idempotency_keys'           THEN jsonb_build_object('count', app.purge_idempotency_keys())
      WHEN 'purge_expired_employee_documents' THEN jsonb_build_object('count', app.purge_expired_employee_documents())
      WHEN 'close_expired_absences'           THEN jsonb_build_object('count', app.close_expired_absences())
      WHEN 'escalate_overdue_reports'         THEN jsonb_build_object('count', app.escalate_overdue_reports())
      WHEN 'enforce_subscription_states'      THEN jsonb_build_object('count', app.enforce_subscription_states())
    END;
  EXCEPTION WHEN others THEN
    err := left(SQLSTATE || ' ' || SQLERRM, 300);                 -- the task's own work is rolled back; the run record stays
  END;
  UPDATE app.job_runs SET finished_at = clock_timestamp(), ok = err IS NULL, result = res, error = err WHERE id = rid;
  RETURN jsonb_build_object('task', p_task, 'ok', err IS NULL, 'result', res, 'error', err);
END $$;

REVOKE EXECUTE ON FUNCTION app.expire_jobs(), app.queue_interview_reminders(), app.queue_subscription_reminders(),
  app.queue_verification_reminders(), app.run_job(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.run_job(text) TO app_jobs;
GRANT USAGE ON SEQUENCE app.job_runs_id_seq TO app_jobs;
