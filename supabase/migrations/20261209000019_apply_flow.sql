-- Phase 3, batch 2: applying to a job, alone or in a multi-apply (docs/phase-3/BATCH-2-APPLY.md, A1-A17; MA-1 to MA-13).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/apply_flow_test.sql.
--
-- * app.apply_form(job)            what a job asks before applying: questions, uncertain requirements, versions in force, quota.
-- * app.apply_to_job(...)          one item of a multi-apply: checks that item's answers against that job only (MA-3), then sends it
--                                  through app.submit_application (013/014: idempotency, quota lock, consent per application) and
--                                  stores the answers in the same transaction. A failed item creates, charges and keeps nothing.
-- * app.withdraw_my_application    the candidate withdraws their own open application (history + audit).
-- * Withdrawing the application_processing consent withdraws the candidate's open applications (spec: withdrawConsent).
-- * C6: an "uncertain" requirement becomes a required yes/no confirmation at apply time. The answer is stored for the company and
--   never blocks applying (C1: a warning for the company, never a lock).

-- ---------------------------------------------------------------------
-- 1. Confirmations of uncertain requirements. Written only by app.apply_to_job.
-- ---------------------------------------------------------------------
CREATE TABLE app.application_requirement_answers (
  application_id uuid NOT NULL REFERENCES app.applications(id) ON DELETE CASCADE,
  company_id     uuid NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES app.job_requirements(id) ON DELETE CASCADE,
  answer         boolean NOT NULL,
  answered_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (application_id, requirement_id),
  -- S4 (migration 006): a tenant reference always carries company_id, so a row can never point at another company's data
  CONSTRAINT application_requirement_answers_application_id_same_company FOREIGN KEY (application_id, company_id)
    REFERENCES app.applications(id, company_id) ON DELETE CASCADE,
  CONSTRAINT application_requirement_answers_requirement_id_same_company FOREIGN KEY (requirement_id, company_id)
    REFERENCES app.job_requirements(id, company_id) ON DELETE CASCADE
);
CREATE INDEX ON app.application_requirement_answers(company_id);
ALTER TABLE app.application_requirement_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.application_requirement_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY req_answers_read ON app.application_requirement_answers FOR SELECT USING (
  app.is_admin() OR company_id = app.current_company()
  OR EXISTS (SELECT 1 FROM app.applications a WHERE a.id = application_requirement_answers.application_id AND a.candidate_id = app.current_candidate())
);
-- a department manager sees only the applications of jobs assigned to them (same rule as application_answers, migration 006)
CREATE POLICY dept_scope ON app.application_requirement_answers AS RESTRICTIVE USING (
  (SELECT app.dept_manager_id()) IS NULL
  OR EXISTS (SELECT 1 FROM app.applications a WHERE a.id = application_requirement_answers.application_id)
);
REVOKE ALL ON app.application_requirement_answers FROM app_user;
GRANT SELECT ON app.application_requirement_answers TO app_user;

-- ---------------------------------------------------------------------
-- 2. What a job asks before applying (A2). No score or percentage (C1).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.apply_form(p_job uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); j app.jobs; q record;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  SELECT * INTO j FROM app.jobs WHERE id = p_job;
  IF j.id IS NULL THEN RAISE EXCEPTION 'job_not_found'; END IF;
  IF j.status <> 'published' OR (j.expires_at IS NOT NULL AND j.expires_at <= now()) OR NOT app.subscription_allows_activity(j.company_id) THEN
    RAISE EXCEPTION 'job_not_open';
  END IF;
  SELECT used, weekly_limit, resets_at INTO q FROM app.my_application_quota();
  RETURN jsonb_build_object(
    'job_id', j.id,
    'questions', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', s.id, 'qtype', s.qtype, 'prompt', s.prompt,
                                     'options', s.options, 'required', s.required)) ORDER BY s.position, s.id)
                             FROM app.screening_questions s WHERE s.job_id = j.id AND s.stage = 'application' AND s.qtype <> 'voice'), '[]'::jsonb),
    'confirm_requirements', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'text', r.text) ORDER BY r.position, r.id)
                                        FROM app.job_requirements r WHERE r.job_id = j.id AND r.is_uncertain), '[]'::jsonb),
    'consent', jsonb_build_object(
      'purpose', 'application_processing',
      'text_version', app.current_consent_version('application_processing'),
      'body_ar', (SELECT t.body_ar FROM app.consent_texts t WHERE t.purpose = 'application_processing'
                    AND t.version = app.current_consent_version('application_processing')),
      'policy_version', app.current_privacy_policy_version(),
      'policy_url', (SELECT p.url FROM app.privacy_policy_versions p WHERE p.version = app.current_privacy_policy_version()),
      'has_active_consent', app.has_consent(cid, 'application_processing')),
    'already_applied', EXISTS (SELECT 1 FROM app.applications a WHERE a.candidate_id = cid AND a.job_id = j.id AND a.status <> 'draft'),
    'quota', jsonb_build_object('used', coalesce(q.used, 0), 'weekly_limit', coalesce(q.weekly_limit, app.setting_int('weekly_application_limit', 5)),
                                'resets_at', q.resets_at)
  );
END $$;

-- ---------------------------------------------------------------------
-- 3. One item of a multi-apply with its answers (A5-A12).
--    p_answers:             [{"question_id": uuid, "answer": <boolean | string>}]
--    p_requirement_answers: [{"requirement_id": uuid, "answer": boolean}]
--    outcome: created | duplicate | job_closed | quota_exceeded | rejected; reason says why; problem_ids lists the questions or
--    requirements at fault for answers_invalid / answers_missing.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.apply_to_job(p_idempotency_key text, p_request_hash text, p_job uuid,
                                 p_consent_text_version text, p_privacy_policy_version text,
                                 p_answers jsonb DEFAULT '[]'::jsonb, p_requirement_answers jsonb DEFAULT '[]'::jsonb,
                                 p_method app.apply_method DEFAULT 'cv', p_source text DEFAULT 'direct')
RETURNS TABLE (outcome text, application_id uuid, replayed boolean, reason text, problem_ids uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); k app.application_idempotency; j app.jobs; r record;
        bad uuid[]; missing uuid[]; ans jsonb := coalesce(p_answers, '[]'::jsonb); req jsonb := coalesce(p_requirement_answers, '[]'::jsonb);
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9_-]{8,100}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF p_request_hash IS NULL OR p_request_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_request_hash'; END IF;
  IF p_job IS NULL THEN RAISE EXCEPTION 'invalid_job'; END IF;
  IF jsonb_typeof(ans) <> 'array' OR jsonb_typeof(req) <> 'array' THEN RAISE EXCEPTION 'invalid_answers'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('apply:' || cid::text, 0));

  -- a replay returns the original result before anything else is checked (MA-5)
  SELECT * INTO k FROM app.application_idempotency i WHERE i.candidate_id = cid AND i.idempotency_key = p_idempotency_key;
  IF k.candidate_id IS NOT NULL THEN
    IF k.request_hash <> p_request_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN QUERY SELECT k.outcome, k.application_id, true, NULL::text, NULL::uuid[];
    RETURN;
  END IF;

  -- answers are checked only when the item could be sent: a closed job, a duplicate or a missing consent keep their own outcome
  SELECT * INTO j FROM app.jobs WHERE id = p_job;
  IF j.id IS NOT NULL AND j.status = 'published' AND (j.expires_at IS NULL OR j.expires_at > now())
     AND NOT EXISTS (SELECT 1 FROM app.applications a WHERE a.candidate_id = cid AND a.job_id = p_job AND a.status <> 'draft') THEN
    -- answers that do not belong to this job's application questions, repeat one, or have the wrong shape (A5)
    SELECT array_agg(DISTINCT x.qid) INTO bad FROM (
      SELECT CASE WHEN e->>'question_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  THEN (e->>'question_id')::uuid ELSE '00000000-0000-0000-0000-000000000000'::uuid END AS qid,
             e->'answer' AS a
        FROM jsonb_array_elements(ans) e
    ) x
    LEFT JOIN app.screening_questions s ON s.id = x.qid AND s.job_id = p_job AND s.stage = 'application' AND s.qtype <> 'voice'
    WHERE s.id IS NULL
       OR (SELECT count(*) FROM jsonb_array_elements(ans) e2 WHERE e2->>'question_id' = x.qid::text) > 1
       OR (s.qtype = 'yes_no' AND jsonb_typeof(x.a) IS DISTINCT FROM 'boolean')
       OR (s.qtype = 'choice' AND (jsonb_typeof(x.a) IS DISTINCT FROM 'string' OR NOT coalesce(s.options, '[]'::jsonb) @> jsonb_build_array(x.a)))
       OR (s.qtype = 'text' AND (jsonb_typeof(x.a) IS DISTINCT FROM 'string' OR length(btrim(x.a #>> '{}')) = 0 OR length(x.a #>> '{}') > 2000));
    SELECT bad || coalesce(array_agg(DISTINCT x.rid), '{}') INTO bad FROM (
      SELECT CASE WHEN e->>'requirement_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  THEN (e->>'requirement_id')::uuid ELSE '00000000-0000-0000-0000-000000000000'::uuid END AS rid,
             e->'answer' AS a
        FROM jsonb_array_elements(req) e
    ) x
    LEFT JOIN app.job_requirements jr ON jr.id = x.rid AND jr.job_id = p_job AND jr.is_uncertain
    WHERE jr.id IS NULL OR jsonb_typeof(x.a) IS DISTINCT FROM 'boolean'
       OR (SELECT count(*) FROM jsonb_array_elements(req) e2 WHERE e2->>'requirement_id' = x.rid::text) > 1;
    IF cardinality(bad) > 0 THEN
      RETURN QUERY SELECT 'rejected'::text, NULL::uuid, false, 'answers_invalid'::text, bad;
      RETURN;
    END IF;

    -- required questions and every uncertain requirement need an answer (MA-3, C6)
    SELECT coalesce(array_agg(s.id ORDER BY s.position, s.id), '{}') INTO missing FROM app.screening_questions s
     WHERE s.job_id = p_job AND s.stage = 'application' AND s.qtype <> 'voice' AND s.required
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(ans) e WHERE e->>'question_id' = s.id::text);
    SELECT missing || coalesce(array_agg(jr.id ORDER BY jr.position, jr.id), '{}') INTO missing FROM app.job_requirements jr
     WHERE jr.job_id = p_job AND jr.is_uncertain
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(req) e WHERE e->>'requirement_id' = jr.id::text);
    IF cardinality(missing) > 0 THEN
      RETURN QUERY SELECT 'rejected'::text, NULL::uuid, false, 'answers_missing'::text, missing;
      RETURN;
    END IF;
  END IF;

  SELECT * INTO r FROM app.submit_application(p_idempotency_key, p_request_hash, p_job, p_consent_text_version,
                                              p_privacy_policy_version, p_method, p_source);
  IF r.outcome = 'created' AND NOT r.replayed THEN
    INSERT INTO app.application_answers(application_id, company_id, question_id, answer)
    SELECT r.application_id, j.company_id, (e->>'question_id')::uuid, e->'answer' FROM jsonb_array_elements(ans) e;
    INSERT INTO app.application_requirement_answers(application_id, company_id, requirement_id, answer)
    SELECT r.application_id, j.company_id, (e->>'requirement_id')::uuid, (e->>'answer')::boolean FROM jsonb_array_elements(req) e;
  END IF;
  RETURN QUERY SELECT r.outcome, r.application_id, r.replayed, r.reason, NULL::uuid[];
END $$;

-- ---------------------------------------------------------------------
-- 4. The candidate withdraws their own open application (A15). Withdrawing never gives the weekly slot back.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.withdraw_my_application(p_application uuid) RETURNS app.application_status
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); a app.applications;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  SELECT * INTO a FROM app.applications WHERE id = p_application AND candidate_id = cid FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF a.status NOT IN ('submitted','voice_requested','under_review','shortlisted','interview_scheduled','offer') THEN
    RAISE EXCEPTION 'application_not_withdrawable';
  END IF;
  UPDATE app.applications SET status = 'withdrawn' WHERE id = a.id;
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by)
  VALUES (a.id, a.company_id, a.status, 'withdrawn', 'candidate', cid);
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('candidate', cid, a.company_id, 'application.withdraw', 'application', a.id);
  RETURN 'withdrawn'::app.application_status;
END $$;

-- ---------------------------------------------------------------------
-- 5. Withdrawing the processing consent withdraws the open applications (A4).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.on_processing_consent_withdrawn() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NEW.withdrawn_at IS NOT NULL AND OLD.withdrawn_at IS NULL AND NEW.purpose = 'application_processing'
     AND NOT app.has_consent(NEW.candidate_id, 'application_processing') THEN
    WITH o AS (
      SELECT a.id, a.company_id, a.status FROM app.applications a
       WHERE a.candidate_id = NEW.candidate_id
         AND a.status IN ('submitted','voice_requested','under_review','shortlisted','interview_scheduled','offer')
       FOR UPDATE
    ), w AS (
      UPDATE app.applications a SET status = 'withdrawn' FROM o WHERE a.id = o.id
      RETURNING o.id, o.company_id, o.status AS from_status
    )
    INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by, reason_code)
    SELECT w.id, w.company_id, w.from_status, 'withdrawn', 'candidate', NEW.candidate_id, 'consent_withdrawn' FROM w;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_consent_processing_withdrawn AFTER UPDATE OF withdrawn_at ON app.consents
  FOR EACH ROW EXECUTE FUNCTION app.on_processing_consent_withdrawn();

-- ---------------------------------------------------------------------
-- 6. The candidate's own applications with the job's public fields (A14). Candidates cannot read app.jobs directly, and a job
--    they applied to may be closed by now. Same hiding rules as app.public_job_list(): salary only if shown, no name if confidential.
--    No score, percentage or company note (C1).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.my_applications()
RETURNS TABLE (application_id uuid, status app.application_status, submitted_at timestamptz, created_at timestamptz,
               job_id uuid, slug text, category app.job_category, title text, description text, city text, area text,
               employment_type app.employment_type, workplace app.workplace_type, work_days smallint[], start_time time,
               end_time time, shift app.shift_type, weekly_hours numeric, salary_min numeric, salary_max numeric,
               salary_basis app.salary_basis, company_name text, industry text, published_at timestamptz, expires_at timestamptz,
               avg_response_days numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
SELECT a.id, a.status, a.submitted_at, a.created_at,
       j.id, j.slug, j.category, j.title, j.description, j.city, j.area, j.employment_type, j.workplace,
       j.work_days, j.start_time, j.end_time, j.shift, j.weekly_hours,
       CASE WHEN j.show_salary THEN j.salary_min END,
       CASE WHEN j.show_salary THEN j.salary_max END,
       CASE WHEN j.show_salary THEN j.salary_basis END,
       CASE WHEN j.confidential THEN NULL ELSE c.name END,
       c.industry, j.published_at, j.expires_at, c.avg_response_days
  FROM app.applications a JOIN app.jobs j ON j.id = a.job_id JOIN app.companies c ON c.id = j.company_id
 WHERE app.ctx('actor_kind') = 'candidate' AND a.candidate_id = app.current_candidate() AND a.status <> 'draft'
 ORDER BY coalesce(a.submitted_at, a.created_at) DESC, a.id DESC
$$;

REVOKE EXECUTE ON FUNCTION app.apply_form(uuid),
  app.apply_to_job(text, text, uuid, text, text, jsonb, jsonb, app.apply_method, text),
  app.withdraw_my_application(uuid), app.on_processing_consent_withdrawn(), app.my_applications() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.apply_form(uuid),
  app.apply_to_job(text, text, uuid, text, text, jsonb, jsonb, app.apply_method, text),
  app.withdraw_my_application(uuid), app.my_applications() TO app_user;
