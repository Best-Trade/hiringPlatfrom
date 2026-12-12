-- The candidate's CV. The candidate reads and writes their own file row (policy files_owner). A company reaches it only here:
-- the same stages as the contact details, owner or recruiter, and every download is written where the candidate sees it
-- under "who saw my data".
CREATE FUNCTION app.open_candidate_cv(p_application uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.applications; k text;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO a FROM app.applications WHERE id = p_application AND company_id = app.current_company();
  IF a.id IS NULL OR EXISTS (SELECT 1 FROM app.candidates c WHERE c.id = a.candidate_id AND c.anonymized_at IS NOT NULL) THEN
    RAISE EXCEPTION 'application_not_found';
  END IF;
  IF a.status NOT IN ('shortlisted','interview_scheduled','offer','hired') THEN RAISE EXCEPTION 'contact_locked'; END IF;
  SELECT storage_key INTO k FROM app.candidate_files WHERE candidate_id = a.candidate_id AND kind = 'cv' ORDER BY created_at DESC LIMIT 1;
  IF k IS NULL THEN RAISE EXCEPTION 'document_not_available'; END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), a.company_id, 'candidate.view', 'candidate', a.candidate_id);
  RETURN k;
END $$;
REVOKE EXECUTE ON FUNCTION app.open_candidate_cv(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.open_candidate_cv(uuid) TO app_user;
