-- Phase 3, batch 10: privacy requests, appeals, admin actions and settings (docs/phase-3/BATCH-10-PRIVACY-AND-ADMIN.md).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/privacy_and_admin_test.sql.
--
-- * Appeals: a candidate opens one on their own application or fact; due in appeal_sla_working_days working days (Friday and
--   Saturday off, Cairo time). The company answers disputes about its own applications; the platform (admin) answers any appeal,
--   and an accepted data correction updates the fact. A closed appeal stays closed. Every answer is audited.
-- * Privacy: the candidate downloads all their data at once (app.my_data_export) and asks for deletion (one open request,
--   due in deletion_sla_days). Only a senior admin carries a deletion out: files and facts go, open applications are withdrawn,
--   consents end, sessions end, the record is anonymised, and every company that held the candidate is told.
-- * Admin actions take a reason and are logged; a senior admin can undo one, once. Suspending a company needs a second (senior)
--   admin's one-time approval, as the spec says.
-- * Only a senior admin changes platform settings, only known keys, within limits; each change is audited with before and after.

-- ---------------------------------------------------------------------
-- 0. Helpers
-- ---------------------------------------------------------------------
-- (app.add_working_days comes from migration 004: Friday and Saturday off, Cairo time.)

CREATE FUNCTION app.is_senior_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT app.ctx('actor_kind') = 'admin'
     AND EXISTS (SELECT 1 FROM app.admin_users a WHERE a.id = app.current_user_id() AND a.status = 'active' AND a.role = 'senior_admin')
$$;

-- ---------------------------------------------------------------------
-- 1. Appeals
-- ---------------------------------------------------------------------
CREATE FUNCTION app.create_appeal(p_kind app.appeal_kind, p_application uuid, p_fact uuid, p_body text, p_proposed jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cand uuid := app.current_candidate(); comp uuid; aid uuid;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cand IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_kind = 'transcription_error' THEN RAISE EXCEPTION 'appeal_kind_not_available'; END IF;   -- comes with the voice interview
  IF coalesce(length(btrim(p_body)), 0) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'appeal_body_invalid'; END IF;
  IF p_kind IN ('result_dispute', 'human_review') AND p_application IS NULL THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF p_kind = 'data_correction' AND p_fact IS NULL THEN RAISE EXCEPTION 'fact_not_found'; END IF;
  IF p_application IS NOT NULL THEN
    SELECT company_id INTO comp FROM app.applications WHERE id = p_application AND candidate_id = cand AND status <> 'draft';
    IF comp IS NULL THEN RAISE EXCEPTION 'application_not_found'; END IF;
  END IF;
  IF p_fact IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.profile_facts WHERE id = p_fact AND candidate_id = cand) THEN
    RAISE EXCEPTION 'fact_not_found';
  END IF;
  IF EXISTS (SELECT 1 FROM app.appeals x WHERE x.candidate_id = cand AND x.kind = p_kind AND x.status IN ('submitted','in_review')
               AND x.application_id IS NOT DISTINCT FROM p_application AND x.target_fact_id IS NOT DISTINCT FROM p_fact) THEN
    RAISE EXCEPTION 'appeal_already_open';
  END IF;
  -- a data correction is the platform's to answer, so no company sees it
  IF p_kind = 'data_correction' THEN comp := NULL; END IF;
  INSERT INTO app.appeals(candidate_id, application_id, company_id, kind, target_fact_id, body, proposed_value, due_at)
  VALUES (cand, p_application, comp, p_kind, p_fact, btrim(p_body), CASE WHEN p_kind = 'data_correction' THEN p_proposed END,
          app.add_working_days(now(), app.setting_int('appeal_sla_working_days', 5)))
  RETURNING id INTO aid;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('candidate', cand, comp, 'appeal.create', 'appeal', aid);
  RETURN aid;
END $$;

CREATE FUNCTION app.resolve_appeal(p_appeal uuid, p_decision text, p_note text, p_updated_fact jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE ap app.appeals; by_admin boolean := app.is_admin();
BEGIN
  IF p_decision NOT IN ('accepted', 'rejected') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  IF NOT by_admin AND (app.ctx('actor_kind') IS DISTINCT FROM 'staff'
                       OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true)) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO ap FROM app.appeals WHERE id = p_appeal FOR UPDATE;
  IF ap.id IS NULL OR (NOT by_admin AND (ap.company_id IS DISTINCT FROM app.current_company()
                                         OR ap.kind NOT IN ('result_dispute', 'human_review'))) THEN
    RAISE EXCEPTION 'appeal_not_found';
  END IF;
  IF ap.status IN ('accepted', 'rejected') THEN RAISE EXCEPTION 'appeal_closed'; END IF;
  IF coalesce(length(btrim(p_note)), 0) < 10 THEN RAISE EXCEPTION 'resolution_too_short'; END IF;
  IF length(p_note) > 2000 THEN RAISE EXCEPTION 'note_too_long'; END IF;

  UPDATE app.appeals
     SET status = p_decision::app.appeal_status, resolved_by_kind = CASE WHEN by_admin THEN 'admin' ELSE 'staff' END,
         resolved_by = app.current_user_id(), resolution_note = btrim(p_note), resolved_at = now()
   WHERE id = ap.id;
  IF by_admin AND p_decision = 'accepted' AND ap.kind = 'data_correction' AND ap.target_fact_id IS NOT NULL
     AND coalesce(p_updated_fact, ap.proposed_value) IS NOT NULL THEN
    UPDATE app.profile_facts SET value = coalesce(p_updated_fact, ap.proposed_value), status = 'candidate_corrected'
     WHERE id = ap.target_fact_id;
  END IF;
  INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
  VALUES ('candidate', ap.candidate_id, NULL, 'sms', 'appeal_resolved');
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES (CASE WHEN by_admin THEN 'admin' ELSE 'staff' END, app.current_user_id(),
          CASE WHEN by_admin THEN ap.company_id ELSE app.current_company() END, 'appeal.resolve', 'appeal', ap.id,
          jsonb_build_object('decision', p_decision));
END $$;

-- ---------------------------------------------------------------------
-- 2. Privacy: export and deletion
-- ---------------------------------------------------------------------
CREATE FUNCTION app.my_data_export() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cand uuid := app.current_candidate();
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cand IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  RETURN jsonb_build_object(
    'exported_at', now(),
    'profile', (SELECT jsonb_build_object('id', c.id, 'full_name', c.full_name, 'phone_e164', c.phone_e164, 'email', c.email,
                                          'city', c.city, 'area', c.area, 'job_search_status', c.job_search_status,
                                          'acquisition_source', c.original_acquisition_source, 'created_at', c.created_at,
                                          'data_updated_at', c.data_updated_at)
                  FROM app.candidates c WHERE c.id = cand),
    'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'fact_type', f.fact_type, 'value', f.value, 'source', f.source,
                                                           'status', f.status, 'fact_date', f.fact_date) ORDER BY f.created_at)
                         FROM app.profile_facts f WHERE f.candidate_id = cand), '[]'),
    'applications', coalesce((SELECT jsonb_agg(jsonb_build_object(
                                 'id', a.id, 'job_title', j.title, 'company', CASE WHEN j.confidential THEN NULL ELSE co.name END,
                                 'status', a.status, 'submitted_at', a.submitted_at,
                                 'history', (SELECT jsonb_agg(jsonb_build_object('to', h.to_status, 'at', h.changed_at) ORDER BY h.changed_at)
                                               FROM app.application_status_history h WHERE h.application_id = a.id),
                                 'answers', (SELECT jsonb_agg(jsonb_build_object('question', q.prompt, 'answer', x.answer))
                                               FROM app.application_answers x JOIN app.screening_questions q ON q.id = x.question_id
                                              WHERE x.application_id = a.id))
                                 ORDER BY a.submitted_at)
                                FROM app.applications a JOIN app.jobs j ON j.id = a.job_id JOIN app.companies co ON co.id = a.company_id
                               WHERE a.candidate_id = cand AND a.status <> 'draft'), '[]'),
    'consents', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', x.purpose, 'text_version', x.text_version,
                                                              'granted_at', x.granted_at, 'withdrawn_at', x.withdrawn_at) ORDER BY x.granted_at)
                            FROM app.consents x WHERE x.candidate_id = cand), '[]'),
    'appeals', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'body', x.body, 'status', x.status,
                                                             'created_at', x.created_at, 'resolution_note', x.resolution_note) ORDER BY x.created_at)
                           FROM app.appeals x WHERE x.candidate_id = cand), '[]'),
    'deletion_requests', coalesce((SELECT jsonb_agg(jsonb_build_object('status', x.status, 'created_at', x.created_at, 'due_at', x.due_at))
                                     FROM app.deletion_requests x WHERE x.candidate_id = cand), '[]'),
    'reports', coalesce((SELECT jsonb_agg(jsonb_build_object('body', x.body, 'status', x.status, 'created_at', x.created_at))
                           FROM app.complaints x WHERE x.from_kind = 'candidate' AND x.from_id = cand), '[]'),
    'who_viewed_my_data', coalesce((SELECT jsonb_agg(jsonb_build_object('at', v.at, 'company', v.company_name, 'action', v.action))
                                      FROM app.my_data_access() v), '[]'));
END $$;

CREATE FUNCTION app.request_deletion() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cand uuid := app.current_candidate(); rid uuid;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cand IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  SELECT id INTO rid FROM app.deletion_requests WHERE candidate_id = cand AND status IN ('open','in_progress');
  IF rid IS NOT NULL THEN RETURN rid; END IF;
  INSERT INTO app.deletion_requests(candidate_id, due_at)
  VALUES (cand, now() + make_interval(days => app.setting_int('deletion_sla_days', 30)))
  RETURNING id INTO rid;
  UPDATE app.candidates SET deletion_requested_at = now() WHERE id = cand;
  INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id) VALUES ('candidate', cand, 'deletion.request', 'deletion_request', rid);
  RETURN rid;
END $$;

-- Returns the storage keys of the deleted files (the objects are removed from storage by the file service, Phase 5).
CREATE FUNCTION app.execute_deletion(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE r app.deletion_requests; keys text[]; n_comp int; n_apps int; ph text; tries int := 0;
BEGIN
  IF NOT app.is_senior_admin() THEN RAISE EXCEPTION 'senior_admin_required'; END IF;
  SELECT * INTO r FROM app.deletion_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'deletion_not_found'; END IF;
  IF r.status NOT IN ('open','in_progress') THEN RAISE EXCEPTION 'deletion_not_open'; END IF;

  SELECT coalesce(array_agg(storage_key), '{}') INTO keys FROM app.candidate_files WHERE candidate_id = r.candidate_id;
  -- allow-destructive: the candidate's own deletion request (law 151/2020), run only by a senior admin, one candidate at a time
  DELETE FROM app.candidate_files WHERE candidate_id = r.candidate_id;
  -- allow-destructive: same deletion request, the candidate's facts
  DELETE FROM app.profile_facts WHERE candidate_id = r.candidate_id;
  -- allow-destructive: same deletion request, company talent pools holding the candidate
  DELETE FROM app.talent_pool_entries WHERE candidate_id = r.candidate_id;

  -- every company that held the candidate is told (one message to each company's owner)
  INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
  SELECT 'staff', o.id, o.company_id, 'email', 'candidate_deleted'
    FROM (SELECT DISTINCT ON (s.company_id) s.id, s.company_id
            FROM app.staff_users s
           WHERE s.role = 'company_owner' AND s.status = 'active'
             AND s.company_id IN (SELECT a.company_id FROM app.applications a WHERE a.candidate_id = r.candidate_id AND a.status <> 'draft')
           ORDER BY s.company_id, s.created_at) o;
  GET DIAGNOSTICS n_comp = ROW_COUNT;

  WITH open_apps AS (
    SELECT id, company_id, status FROM app.applications
     WHERE candidate_id = r.candidate_id AND status IN ('draft','submitted','voice_requested','under_review','shortlisted','interview_scheduled','offer')
     FOR UPDATE),
  w AS (UPDATE app.applications a SET status = 'withdrawn' FROM open_apps o WHERE a.id = o.id RETURNING a.id)
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, note)
  SELECT o.id, o.company_id, o.status, 'withdrawn', 'system', 'deletion request' FROM open_apps o JOIN w ON w.id = o.id;
  GET DIAGNOSTICS n_apps = ROW_COUNT;

  UPDATE app.consents SET withdrawn_at = now() WHERE candidate_id = r.candidate_id AND withdrawn_at IS NULL;
  UPDATE app.auth_refresh_tokens SET revoked_at = now() WHERE candidate_id = r.candidate_id AND revoked_at IS NULL;

  LOOP   -- a placeholder phone that no real number uses (+99 is not an assigned country code)
    ph := '+99' || lpad((floor(random() * 1e12))::bigint::text, 12, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM app.candidates WHERE phone_e164 = ph);
    tries := tries + 1;
    IF tries > 20 THEN RAISE EXCEPTION 'internal_error'; END IF;
  END LOOP;
  UPDATE app.candidates
     SET full_name = 'Deleted', phone_e164 = ph, phone_verified_at = NULL, email = NULL, city = NULL, area = NULL,
         job_search_status = NULL, original_acquisition_source = NULL, original_utm = NULL, anonymized_at = now()
   WHERE id = r.candidate_id;

  UPDATE app.deletion_requests SET status = 'done', done_at = now(), handled_by = app.current_user_id() WHERE id = r.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id, after)
  VALUES ('admin', app.current_user_id(), 'candidate.delete', 'candidate', r.candidate_id,
          jsonb_build_object('request_id', r.id, 'companies_notified', n_comp, 'applications_withdrawn', n_apps, 'files', cardinality(keys)));
  RETURN jsonb_build_object('storage_keys', to_jsonb(keys), 'companies_notified', n_comp, 'applications_withdrawn', n_apps);
END $$;

-- ---------------------------------------------------------------------
-- 3. Admin actions
-- ---------------------------------------------------------------------
CREATE TABLE app.admin_action_approvals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action      app.admin_action_kind NOT NULL,
  target_type text NOT NULL,
  target_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  approved_by uuid NOT NULL REFERENCES app.admin_users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
ALTER TABLE app.admin_action_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.admin_action_approvals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.admin_action_approvals FROM app_user;   -- only the functions below
REVOKE INSERT, UPDATE, DELETE ON app.admin_actions FROM app_user;

-- A second admin approves one action on one target; the approval lasts 30 minutes and works once.
CREATE FUNCTION app.approve_admin_action(p_action app.admin_action_kind, p_target_type text, p_target uuid, p_token_hash text)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE exp timestamptz := now() + interval '30 minutes';
BEGIN
  IF NOT app.is_senior_admin() THEN RAISE EXCEPTION 'senior_admin_required'; END IF;
  IF p_action <> 'suspend_company' THEN RAISE EXCEPTION 'approval_not_needed'; END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token_hash'; END IF;
  INSERT INTO app.admin_action_approvals(action, target_type, target_id, token_hash, approved_by, expires_at)
  VALUES (p_action, p_target_type, p_target, p_token_hash, app.current_user_id(), exp);
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('admin', app.current_user_id(), CASE WHEN p_target_type = 'company' THEN p_target END, 'admin.approve.' || p_action, p_target_type, p_target);
  RETURN exp;
END $$;

-- Applies one action (or its opposite, for a revert). Refuses when the target is not in the state the action changes.
CREATE FUNCTION app.apply_admin_effect(p_action app.admin_action_kind, p_target uuid) RETURNS uuid   -- the company, for the audit
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE comp uuid;
BEGIN
  CASE p_action
    WHEN 'disable_account' THEN
      UPDATE app.staff_users SET status = 'disabled' WHERE id = p_target AND status = 'active' RETURNING company_id INTO comp;
      UPDATE app.staff_admin_refresh_tokens SET revoked_at = now() WHERE staff_id = p_target AND revoked_at IS NULL;
    WHEN 'enable_account' THEN
      UPDATE app.staff_users SET status = 'active' WHERE id = p_target AND status = 'disabled' RETURNING company_id INTO comp;
    WHEN 'hide_job' THEN
      UPDATE app.jobs SET status = 'hidden' WHERE id = p_target AND status IN ('published','paused') RETURNING company_id INTO comp;
    WHEN 'unhide_job' THEN
      UPDATE app.jobs SET status = 'published' WHERE id = p_target AND status = 'hidden' RETURNING company_id INTO comp;
    WHEN 'suspend_company' THEN
      UPDATE app.companies SET status = 'suspended' WHERE id = p_target AND status IN ('active','pending_verification') RETURNING id INTO comp;
    WHEN 'unsuspend_company' THEN
      UPDATE app.companies SET status = 'active' WHERE id = p_target AND status = 'suspended' RETURNING id INTO comp;
    ELSE RAISE EXCEPTION 'action_not_supported';
  END CASE;
  IF comp IS NULL THEN RAISE EXCEPTION 'action_not_applicable'; END IF;
  RETURN comp;
END $$;

CREATE FUNCTION app.perform_admin_action(p_action app.admin_action_kind, p_target_type text, p_target uuid, p_reason text,
                                         p_note text, p_approval_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE ap app.admin_action_approvals; comp uuid; aid uuid; expected text;
BEGIN
  IF NOT app.is_admin() OR app.ctx('actor_kind') IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF coalesce(btrim(p_reason), '') !~ '^[a-z_]{3,40}$' THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN RAISE EXCEPTION 'note_too_long'; END IF;
  expected := CASE WHEN p_action IN ('disable_account','enable_account') THEN 'staff_user'
                   WHEN p_action IN ('hide_job','unhide_job') THEN 'job'
                   WHEN p_action IN ('suspend_company','unsuspend_company') THEN 'company' END;
  IF expected IS NULL THEN RAISE EXCEPTION 'action_not_supported'; END IF;   -- verify/reject company: the verification routes
  IF p_target_type IS DISTINCT FROM expected THEN RAISE EXCEPTION 'invalid_target'; END IF;
  IF p_action = 'suspend_company' THEN
    SELECT * INTO ap FROM app.admin_action_approvals
     WHERE token_hash = p_approval_hash AND used_at IS NULL AND expires_at > now()
       AND action = p_action AND target_type = p_target_type AND target_id = p_target FOR UPDATE;
    IF ap.id IS NULL OR ap.approved_by = app.current_user_id() THEN RAISE EXCEPTION 'second_admin_required'; END IF;
    UPDATE app.admin_action_approvals SET used_at = now() WHERE id = ap.id;
  END IF;
  comp := app.apply_admin_effect(p_action, p_target);
  INSERT INTO app.admin_actions(action, target_type, target_id, reason_code, note, performed_by, approved_by)
  VALUES (p_action, p_target_type, p_target, p_reason, nullif(btrim(p_note), ''), app.current_user_id(), ap.approved_by)
  RETURNING id INTO aid;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason, after)
  VALUES ('admin', app.current_user_id(), comp, 'admin.' || p_action, p_target_type, p_target, p_reason,
          jsonb_build_object('admin_action_id', aid, 'approved_by', ap.approved_by));
  RETURN aid;
END $$;

CREATE FUNCTION app.revert_admin_action(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.admin_actions; opposite app.admin_action_kind; comp uuid;
BEGIN
  IF NOT app.is_senior_admin() THEN RAISE EXCEPTION 'senior_admin_required'; END IF;
  SELECT * INTO a FROM app.admin_actions WHERE id = p_id FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'action_not_found'; END IF;
  IF a.reverted_at IS NOT NULL THEN RAISE EXCEPTION 'already_reverted'; END IF;
  opposite := CASE a.action WHEN 'disable_account' THEN 'enable_account' WHEN 'enable_account' THEN 'disable_account'
                            WHEN 'hide_job' THEN 'unhide_job' WHEN 'unhide_job' THEN 'hide_job'
                            WHEN 'suspend_company' THEN 'unsuspend_company' WHEN 'unsuspend_company' THEN 'suspend_company' END;
  IF opposite IS NULL THEN RAISE EXCEPTION 'action_not_supported'; END IF;
  comp := app.apply_admin_effect(opposite, a.target_id);
  UPDATE app.admin_actions SET reverted_at = now() WHERE id = a.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('admin', app.current_user_id(), comp, 'admin.revert', a.target_type, a.target_id, jsonb_build_object('admin_action_id', a.id));
END $$;

-- ---------------------------------------------------------------------
-- 4. Settings
-- ---------------------------------------------------------------------
CREATE FUNCTION app.update_settings(p_changes jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE k text; v jsonb; cur jsonb; lo numeric; hi numeric;
BEGIN
  IF NOT app.is_senior_admin() THEN RAISE EXCEPTION 'senior_admin_required'; END IF;
  IF jsonb_typeof(p_changes) <> 'object' OR p_changes = '{}' THEN RAISE EXCEPTION 'invalid_input'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_changes) LOOP
    SELECT value INTO cur FROM app.platform_settings WHERE key = k FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'unknown_setting'; END IF;
    IF jsonb_typeof(cur) IS DISTINCT FROM jsonb_typeof(v) THEN RAISE EXCEPTION 'setting_out_of_range'; END IF;
    IF jsonb_typeof(v) = 'number' THEN
      SELECT r.lo, r.hi INTO lo, hi FROM (VALUES
        ('coverage_threshold_pct', 0, 100), ('default_shortlist_size', 1, 50), ('data_refresh_months', 1, 24),
        ('inactive_delete_months', 6, 60), ('recording_retention_days', 7, 365), ('appeal_sla_working_days', 1, 30),
        ('deletion_sla_days', 1, 30), ('max_marketing_msgs_per_week', 0, 7), ('voice_interview_max_minutes', 1, 30)
      ) AS r(key, lo, hi) WHERE r.key = k;
      IF (v::text)::numeric <> trunc((v::text)::numeric) OR (v::text)::numeric < coalesce(lo, 0) OR (v::text)::numeric > coalesce(hi, 100000) THEN
        RAISE EXCEPTION 'setting_out_of_range';
      END IF;
    END IF;
    UPDATE app.platform_settings SET value = v, updated_by = app.current_user_id(), updated_at = now() WHERE key = k;
    INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, reason, before, after)
    VALUES ('admin', app.current_user_id(), 'setting.update', 'platform_setting', k, jsonb_build_object(k, cur), jsonb_build_object(k, v));
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION app.is_senior_admin(), app.create_appeal(app.appeal_kind, uuid, uuid, text, jsonb),
  app.resolve_appeal(uuid, text, text, jsonb), app.my_data_export(), app.request_deletion(), app.execute_deletion(uuid),
  app.approve_admin_action(app.admin_action_kind, text, uuid, text), app.apply_admin_effect(app.admin_action_kind, uuid),
  app.perform_admin_action(app.admin_action_kind, text, uuid, text, text, text), app.revert_admin_action(uuid),
  app.update_settings(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_senior_admin(),
  app.create_appeal(app.appeal_kind, uuid, uuid, text, jsonb), app.resolve_appeal(uuid, text, text, jsonb), app.my_data_export(),
  app.request_deletion(), app.execute_deletion(uuid), app.approve_admin_action(app.admin_action_kind, text, uuid, text),
  app.perform_admin_action(app.admin_action_kind, text, uuid, text, text, text), app.revert_admin_action(uuid),
  app.update_settings(jsonb) TO app_user;
