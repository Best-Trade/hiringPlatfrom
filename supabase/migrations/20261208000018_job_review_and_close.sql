-- Phase 3: a job reaches the public list only through an admin's review, and closing a job answers its open applications.
-- New migration: applied migrations are never edited. Tests first: supabase/tests/job_review_test.sql.
--
-- Until now the company could write status = 'published' on its own jobs (the publish rules only checked the company, the
-- subscription and the plan limit). The product rule is different (OpenAPI submitJobForReview / reviewJob): the company sends a draft
-- to review and an admin publishes it or returns it with a reason.
--
--   1. app.job_review_guard: for the company, a job starts as draft; it can go draft -> pending_review, pending_review -> draft
--      (take it back), and published/paused -> pending_review (an edit of terms or salary puts it back in review).
--      Publishing, hiding, pausing, closing and reopening are not the company's to write: publishing is app.review_job,
--      closing is app.close_job, hiding is the existing report flow. Admin and the table owner (the SECURITY DEFINER functions) pass.
--      The salary exception state keeps its own guard (migration 011).
--   2. app.job_reviews: what the admin decided and why, readable by the company that owns the job.
--   3. app.review_job: an active admin publishes a job in review (the usual publish rules still apply) or returns it to draft.
--   4. app.close_job: owner or recruiter closes a job; applications nobody has decided on (submitted, voice_requested, under_review)
--      get job_closed. Shortlisted, interview, offer and finished applications are left alone: those candidates are in a real process.

-- ---------------------------------------------------------------------
-- 1. The guard. Not SECURITY DEFINER on purpose: it must see who is writing (same pattern as salary_exception_guard).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.job_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public AS $$
DECLARE trusted boolean := app.is_admin() OR current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID);
BEGIN
  IF trusted THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status THEN RETURN NEW; END IF;
  -- the salary exception state is guarded by its own trigger (salary_exception_via_request / salary_exception_pending_review)
  IF NEW.status::text = 'salary_exception_pending' OR (TG_OP = 'UPDATE' AND OLD.status::text = 'salary_exception_pending') THEN RETURN NEW; END IF;
  IF NEW.status = 'published' THEN RAISE EXCEPTION 'job_review_required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'draft' THEN RETURN NEW; END IF;
  ELSIF (OLD.status, NEW.status) IN (('draft', 'pending_review'), ('pending_review', 'draft'), ('published', 'pending_review'), ('paused', 'pending_review')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'job_status_change_not_allowed' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER trg_jobs_review_guard BEFORE INSERT OR UPDATE OF status ON app.jobs
  FOR EACH ROW EXECUTE FUNCTION app.job_review_guard();

-- ---------------------------------------------------------------------
-- 2. Review decisions: written only by app.review_job. The company reads those of its own jobs (a department manager only
--    those of the jobs assigned to them), the admin reads all.
-- ---------------------------------------------------------------------
CREATE TABLE app.job_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid NOT NULL,
  company_id  uuid NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
  decided_by  uuid NOT NULL REFERENCES app.admin_users(id),
  decision    text NOT NULL CONSTRAINT job_reviews_decision_known CHECK (decision IN ('publish', 'return_to_company')),
  reason_code text,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_reviews_job_same_company FOREIGN KEY (job_id, company_id) REFERENCES app.jobs(id, company_id) ON DELETE CASCADE,
  CONSTRAINT job_reviews_return_has_reason CHECK (decision = 'publish' OR reason_code IS NOT NULL)
);
CREATE INDEX job_reviews_by_job ON app.job_reviews(job_id, created_at DESC);
ALTER TABLE app.job_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.job_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY job_reviews_read ON app.job_reviews FOR SELECT
  USING (app.is_admin() OR (company_id = app.current_company()
         AND ((SELECT app.dept_manager_id()) IS NULL
              OR job_id IN (SELECT s.job_id FROM app.staff_job_access s WHERE s.staff_id = (SELECT app.dept_manager_id())))));
GRANT SELECT ON app.job_reviews TO app_user;

-- ---------------------------------------------------------------------
-- 3. The admin decides.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.review_job(p_job uuid, p_decision text, p_reason_code text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); j app.jobs;
BEGIN
  IF p_decision NOT IN ('publish', 'return_to_company') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  SELECT * INTO j FROM app.jobs WHERE id = p_job FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'job_not_found'; END IF;
  IF j.status <> 'pending_review' THEN RAISE EXCEPTION 'job_not_pending_review'; END IF;
  IF p_decision = 'return_to_company' AND length(trim(coalesce(p_reason_code, ''))) = 0 THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF p_decision = 'publish' THEN
    UPDATE app.jobs SET status = 'published', published_at = now() WHERE id = j.id;      -- the publish rules (verified company, plan, title) run here
  ELSE
    UPDATE app.jobs SET status = 'draft' WHERE id = j.id;
  END IF;
  INSERT INTO app.job_reviews(job_id, company_id, decided_by, decision, reason_code, note)
  VALUES (j.id, j.company_id, adm, p_decision, nullif(trim(p_reason_code), ''), nullif(trim(p_note), ''));
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason, after)
  VALUES ('admin', adm, j.company_id, 'job.review', 'job', j.id, p_decision, jsonb_build_object('reason_code', nullif(trim(p_reason_code), '')));
END $$;

-- ---------------------------------------------------------------------
-- 4. The company closes a job. Returns how many applications it answered.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.close_job(p_job uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE j app.jobs; n int;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR coalesce(app.current_staff_role() NOT IN ('company_owner', 'recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO j FROM app.jobs WHERE id = p_job AND company_id = app.current_company() FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'job_not_found'; END IF;                     -- another company's job = not found
  IF j.status NOT IN ('draft', 'pending_review', 'published', 'paused') THEN RAISE EXCEPTION 'job_not_closable'; END IF;
  UPDATE app.jobs SET status = 'closed', closed_at = now() WHERE id = j.id;
  WITH old AS (
    SELECT id, company_id, status FROM app.applications
     WHERE job_id = j.id AND status IN ('submitted', 'voice_requested', 'under_review') FOR UPDATE),
  upd AS (
    UPDATE app.applications a SET status = 'job_closed', final_response_at = coalesce(a.final_response_at, now())
      FROM old WHERE a.id = old.id RETURNING a.id)
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind)
  SELECT old.id, old.company_id, old.status, 'job_closed', 'system' FROM old JOIN upd ON upd.id = old.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('staff', app.current_user_id(), j.company_id, 'job.close', 'job', j.id, jsonb_build_object('applications_answered', n));
  RETURN n;
END $$;

REVOKE EXECUTE ON FUNCTION app.job_review_guard(), app.review_job(uuid, text, text, text), app.close_job(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.review_job(uuid, text, text, text), app.close_job(uuid) TO app_user;
