-- Phase 3, batch 3: the company's side of applications (docs/phase-3/BATCH-3-APPLICANTS.md, B1-B14).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/company_applicants_test.sql.
--
-- * app.rejection_reasons       the fixed list a rejection must use (G5/T5: no automatic rejection; a person rejects, with a reason).
-- * app.change_application_stage a person in the company (owner or recruiter) moves an application: submitted / voice_requested
--                                 -> under_review, shortlisted or rejected; under_review -> shortlisted or rejected; shortlisted ->
--                                 under_review or rejected; interview_scheduled -> rejected. Every move writes history and audit.
--                                 Offers, hires and interviews have their own operations later; final states never move here.
-- Reading applicants, answers and facts stays on row-level security (company isolation, department-manager scope, migration 006).
-- Contact details stay behind app.unlock_contact (006): shortlisted and later only, every unlock audited.

-- ---------------------------------------------------------------------
-- 1. Rejection reasons. Proposed list (to confirm with the owner); changing it is a new migration.
-- ---------------------------------------------------------------------
CREATE TABLE app.rejection_reasons (
  code     text PRIMARY KEY CONSTRAINT rejection_reasons_code_format CHECK (code ~ '^[a-z_]{3,40}$'),
  label_ar text NOT NULL,
  active   boolean NOT NULL DEFAULT true,
  position smallint NOT NULL DEFAULT 0
);
ALTER TABLE app.rejection_reasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.rejection_reasons FORCE ROW LEVEL SECURITY;
CREATE POLICY rejection_reasons_read ON app.rejection_reasons FOR SELECT USING (true);
REVOKE ALL ON app.rejection_reasons FROM app_user;
GRANT SELECT ON app.rejection_reasons TO app_user;
INSERT INTO app.rejection_reasons(code, label_ar, position) VALUES
  ('must_requirement_not_met', 'شرط أساسي مش متحقق', 1),
  ('experience_not_enough',    'الخبرة أقل من المطلوب', 2),
  ('salary_mismatch',          'المرتب المتوقع مختلف', 3),
  ('location_or_schedule',     'المكان أو المواعيد مش مناسبة', 4),
  ('stronger_candidates',      'فيه مرشحين أنسب للوظيفة دي', 5),
  ('position_filled',          'الوظيفة اتملت', 6),
  ('other',                    'سبب تاني', 7);

-- ---------------------------------------------------------------------
-- 2. A person moves an application (B8-B11)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.change_application_stage(p_application uuid, p_to app.application_status, p_reason_code text DEFAULT NULL,
                                             p_note text DEFAULT NULL)
RETURNS app.application_status
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.applications; allowed boolean;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff'
     OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO a FROM app.applications WHERE id = p_application AND company_id = app.current_company() AND status <> 'draft' FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF a.status = p_to THEN RETURN a.status; END IF;                                  -- the same move twice changes nothing
  allowed := CASE a.status
    WHEN 'submitted'           THEN p_to IN ('under_review','shortlisted','rejected')
    WHEN 'voice_requested'     THEN p_to IN ('under_review','shortlisted','rejected')
    WHEN 'under_review'        THEN p_to IN ('shortlisted','rejected')
    WHEN 'shortlisted'         THEN p_to IN ('under_review','rejected')
    WHEN 'interview_scheduled' THEN p_to IN ('rejected')
    ELSE false END;
  IF NOT allowed THEN RAISE EXCEPTION 'stage_change_not_allowed'; END IF;
  IF p_to = 'rejected' THEN
    IF p_reason_code IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
    IF NOT EXISTS (SELECT 1 FROM app.rejection_reasons r WHERE r.code = p_reason_code AND r.active) THEN RAISE EXCEPTION 'invalid_reason'; END IF;
  ELSIF p_reason_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.rejection_reasons r WHERE r.code = p_reason_code AND r.active) THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN RAISE EXCEPTION 'note_too_long'; END IF;

  UPDATE app.applications SET status = p_to WHERE id = a.id;
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by, reason_code, note)
  VALUES (a.id, a.company_id, a.status, p_to, 'staff', app.current_user_id(), p_reason_code, nullif(btrim(p_note), ''));
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('staff', app.current_user_id(), a.company_id, 'application.stage', 'application', a.id,
          jsonb_build_object('from', a.status, 'to', p_to, 'reason_code', p_reason_code));
  RETURN p_to;
END $$;

-- ---------------------------------------------------------------------
-- 3. Opening an application (B6): the first view is stamped once, and every view is audited on the candidate
--    (so it shows in the candidate's "who viewed my data", my_data_access).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.record_application_view(p_application uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.applications;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_staff_role() IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  -- a department manager is held to the jobs assigned to them, as in row-level security (migration 006)
  SELECT * INTO a FROM app.applications WHERE id = p_application AND company_id = app.current_company() AND status <> 'draft';
  IF a.id IS NULL OR (app.dept_manager_id() IS NOT NULL
                      AND NOT EXISTS (SELECT 1 FROM app.staff_job_access s WHERE s.staff_id = app.dept_manager_id() AND s.job_id = a.job_id)) THEN
    RAISE EXCEPTION 'application_not_found';
  END IF;
  UPDATE app.applications SET first_viewed_at = now() WHERE id = a.id AND first_viewed_at IS NULL;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), a.company_id, 'candidate.view', 'candidate', a.candidate_id);
END $$;

REVOKE EXECUTE ON FUNCTION app.change_application_stage(uuid, app.application_status, text, text),
  app.record_application_view(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.change_application_stage(uuid, app.application_status, text, text),
  app.record_application_view(uuid) TO app_user;
