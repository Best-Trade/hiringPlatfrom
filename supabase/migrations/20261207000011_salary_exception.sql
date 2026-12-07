-- Phase 2: salary exception (owner decision C8, DEVELOPER-HANDOFF section 4).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/salary_exception_test.sql.
--
-- C8  The salary is mandatory when a job is published. "Set at the interview" is an exception approved by an admin:
--     the company asks for it with app.request_salary_exception, the job waits in the new state salary_exception_pending
--     (the admin review queue), and app.decide_salary_exception either publishes it or returns it to draft.
--     An approval belongs to the job, so pausing and publishing it again needs no new request.
--
-- The new enum value is used only inside function bodies below, never in a constraint or policy, so this file also works
-- when the migration runner wraps it in one transaction.

ALTER TYPE app.job_status ADD VALUE IF NOT EXISTS 'salary_exception_pending' AFTER 'pending_review';

-- ---------------------------------------------------------------------
-- 1. Jobs: the salary may be empty only for a job flagged "set at the interview", and such a job never shows a salary
-- ---------------------------------------------------------------------
ALTER TABLE app.jobs
  ADD COLUMN salary_at_interview boolean NOT NULL DEFAULT false,
  ALTER COLUMN salary_min DROP NOT NULL,
  ALTER COLUMN salary_max DROP NOT NULL,
  ADD CONSTRAINT jobs_salary_required CHECK (salary_at_interview OR (salary_min IS NOT NULL AND salary_max IS NOT NULL)),
  ADD CONSTRAINT jobs_salary_at_interview_hidden CHECK (NOT (salary_at_interview AND show_salary));
COMMENT ON COLUMN app.jobs.salary_at_interview IS 'C8: the salary is set at the interview. Publishing such a job needs an approved salary_exception_requests row';

-- ---------------------------------------------------------------------
-- 2. Requests: written only by the two functions below; the company reads its own, the admin reads all (review queue)
-- ---------------------------------------------------------------------
CREATE TABLE app.salary_exception_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid NOT NULL,
  company_id    uuid NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
  requested_by  uuid NOT NULL,
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CONSTRAINT salary_exception_status_known CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by    uuid REFERENCES app.admin_users(id),
  decision_note text,
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT salary_exception_job_same_company FOREIGN KEY (job_id, company_id) REFERENCES app.jobs(id, company_id) ON DELETE CASCADE,
  CONSTRAINT salary_exception_requester_same_company FOREIGN KEY (requested_by, company_id) REFERENCES app.staff_users(id, company_id),
  CONSTRAINT salary_exception_decided CHECK ((status = 'pending') = (decided_at IS NULL) AND (status = 'pending') = (decided_by IS NULL))
);
CREATE UNIQUE INDEX salary_exception_one_pending ON app.salary_exception_requests(job_id) WHERE status = 'pending';
CREATE INDEX salary_exception_queue ON app.salary_exception_requests(status, created_at);
ALTER TABLE app.salary_exception_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.salary_exception_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY salary_exception_read ON app.salary_exception_requests FOR SELECT
  USING (app.is_admin() OR company_id = app.current_company());
GRANT SELECT ON app.salary_exception_requests TO app_user;

-- ---------------------------------------------------------------------
-- 3. Guard on jobs. Not SECURITY DEFINER on purpose: it must see who is writing. The two functions below run as the table
--    owner and pass the state checks (they check permission themselves); the publish check applies to everyone.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.salary_exception_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public AS $$
DECLARE trusted boolean := app.is_admin() OR current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID);
BEGIN
  IF NOT trusted THEN
    IF NEW.status = 'salary_exception_pending' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
      RAISE EXCEPTION 'salary_exception_via_request' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = 'salary_exception_pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'salary_exception_pending_review' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NEW.status = 'published' AND NEW.salary_at_interview
     AND NOT EXISTS (SELECT 1 FROM app.salary_exception_requests r WHERE r.job_id = NEW.id AND r.status = 'approved') THEN
    RAISE EXCEPTION 'salary_exception_required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_jobs_salary_exception BEFORE INSERT OR UPDATE OF status, salary_at_interview, salary_min, salary_max ON app.jobs
  FOR EACH ROW EXECUTE FUNCTION app.salary_exception_guard();

-- ---------------------------------------------------------------------
-- 4. The company asks (owner or recruiter of the job's company)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.request_salary_exception(p_job uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE j app.jobs; rid uuid;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR coalesce(app.current_staff_role() NOT IN ('company_owner', 'recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO j FROM app.jobs WHERE id = p_job AND company_id = app.current_company() FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'job_not_found'; END IF;                     -- another company's job = not found
  IF NOT j.salary_at_interview THEN RAISE EXCEPTION 'salary_exception_not_needed'; END IF;
  IF j.status::text = 'salary_exception_pending' THEN RAISE EXCEPTION 'salary_exception_already_requested'; END IF;
  IF j.status NOT IN ('draft', 'pending_review', 'paused') THEN RAISE EXCEPTION 'job_not_editable'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 10 THEN RAISE EXCEPTION 'reason_too_short'; END IF;
  INSERT INTO app.salary_exception_requests(job_id, company_id, requested_by, reason)
  VALUES (j.id, j.company_id, app.current_user_id(), trim(p_reason)) RETURNING id INTO rid;
  UPDATE app.jobs SET status = 'salary_exception_pending' WHERE id = j.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('staff', app.current_user_id(), j.company_id, 'salary_exception.request', 'job', j.id, trim(p_reason));
  RETURN rid;
END $$;

-- ---------------------------------------------------------------------
-- 5. An active admin decides, with a written reason. Approval publishes (the usual publish rules still apply: verified company,
--    subscription, plan limit); rejection returns the job to draft.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.decide_salary_exception(p_request uuid, p_decision text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); r app.salary_exception_requests; n int;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  IF length(trim(coalesce(p_note, ''))) < 10 THEN RAISE EXCEPTION 'resolution_too_short'; END IF;
  SELECT * INTO r FROM app.salary_exception_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'request_not_found'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'already_decided'; END IF;
  UPDATE app.salary_exception_requests SET status = p_decision, decided_by = adm, decided_at = now(), decision_note = trim(p_note)
   WHERE id = r.id;
  IF p_decision = 'approved' THEN
    UPDATE app.jobs SET status = 'published', published_at = now() WHERE id = r.job_id AND status::text = 'salary_exception_pending';
  ELSE
    UPDATE app.jobs SET status = 'draft' WHERE id = r.job_id AND status::text = 'salary_exception_pending';
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'job_not_pending'; END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('admin', adm, r.company_id, 'salary_exception.decision', 'job', r.job_id, p_decision);
END $$;

REVOKE EXECUTE ON FUNCTION app.salary_exception_guard(), app.request_salary_exception(uuid, text),
  app.decide_salary_exception(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.request_salary_exception(uuid, text), app.decide_salary_exception(uuid, text, text) TO app_user;
