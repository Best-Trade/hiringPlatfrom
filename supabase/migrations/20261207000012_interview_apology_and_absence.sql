-- Phase 2: interview apology and absence (owner decision C5; acceptance criteria AB-1 to AB-12).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/interview_absence_test.sql.
--
-- C5  A candidate who confirmed an interview apologises for free by the SMS link until 2 hours before it starts.
--     The company marks "did not attend" only for a confirmed interview of its own, after it started. The candidate is told and
--     answers within 48 hours with one of the four answers of screen 17; after that the record closes unanswered.
--     No quota penalty, ever (the v4 "3 absences = quota 3" is dropped, D-19). Absences are recorded for later review by an admin
--     and never shown to another company.
-- Links: the server makes a random token, sends it by SMS after commit, and gives the database only its SHA-256 hash.

INSERT INTO app.platform_settings(key, value) VALUES
  ('interview_apology_cutoff_hours', '2'),
  ('absence_reply_hours',            '48')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------
-- 0. Fix found by this migration's tests: app.subscription_gate() (migration 004) compared OLD.status with 'draft' in one
--    expression for both tables it guards. On interviews that literal is cast to interview_status, which has no 'draft', so every
--    INSERT into interviews failed for every actor. Same rule, with the offer comparison only reached for offer_letters.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.subscription_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE new_activity boolean := false;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    new_activity := true;
  ELSIF TG_TABLE_NAME = 'offer_letters' THEN
    new_activity := OLD.status::text = 'draft' AND NEW.status::text = 'sent';
  END IF;
  IF new_activity AND NOT app.subscription_allows_activity(NEW.company_id) THEN
    RAISE EXCEPTION 'subscription_inactive';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- 1. Interviews: who apologised and who marked attendance, written only by the functions below
-- ---------------------------------------------------------------------
ALTER TABLE app.interviews
  ADD COLUMN apology_at timestamptz,
  ADD COLUMN apology_reason text CONSTRAINT interviews_apology_reason_len CHECK (length(apology_reason) <= 500),
  ADD COLUMN attendance_marked_at timestamptz,
  ADD COLUMN attendance_marked_by uuid,
  ADD CONSTRAINT interviews_id_company_key UNIQUE (id, company_id);

-- Not SECURITY DEFINER on purpose: it must see who is writing. The functions below run as the table owner and pass.
CREATE FUNCTION app.interview_attendance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public AS $$
BEGIN
  IF app.is_admin() OR current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('attended', 'no_show', 'cancelled_by_candidate') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status)
     OR (TG_OP = 'UPDATE' AND OLD.status IN ('attended', 'no_show', 'cancelled_by_candidate') AND NEW.status IS DISTINCT FROM OLD.status)
     OR (TG_OP = 'INSERT' AND (NEW.apology_at, NEW.apology_reason, NEW.attendance_marked_at, NEW.attendance_marked_by) IS DISTINCT FROM (NULL::timestamptz, NULL::text, NULL::timestamptz, NULL::uuid))
     OR (TG_OP = 'UPDATE' AND (NEW.apology_at, NEW.apology_reason, NEW.attendance_marked_at, NEW.attendance_marked_by)
                              IS DISTINCT FROM (OLD.apology_at, OLD.apology_reason, OLD.attendance_marked_at, OLD.attendance_marked_by)) THEN
    RAISE EXCEPTION 'attendance_via_function' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_interviews_attendance_guard BEFORE INSERT OR UPDATE ON app.interviews
  FOR EACH ROW EXECUTE FUNCTION app.interview_attendance_guard();

-- ---------------------------------------------------------------------
-- 2. Absence records (one per no-show mark). Read: the company that marked it, the candidate, admins. Written by functions only.
-- ---------------------------------------------------------------------
CREATE TABLE app.interview_absences (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id     uuid NOT NULL UNIQUE,
  company_id       uuid NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
  application_id   uuid NOT NULL,
  candidate_id     uuid NOT NULL REFERENCES app.candidates(id) ON DELETE CASCADE,
  marked_by        uuid NOT NULL,
  marked_at        timestamptz NOT NULL DEFAULT now(),
  response_due_at  timestamptz NOT NULL,
  reply_token_hash bytea NOT NULL UNIQUE,
  response         text CONSTRAINT interview_absences_response_known CHECK (response IN ('attended', 'company_changed', 'emergency', 'other')),
  response_note    text CONSTRAINT interview_absences_note_len CHECK (length(response_note) <= 500),
  responded_at     timestamptz,
  closed_at        timestamptz,
  CONSTRAINT interview_absences_interview_same_company FOREIGN KEY (interview_id, company_id) REFERENCES app.interviews(id, company_id) ON DELETE CASCADE,
  CONSTRAINT interview_absences_application_same_company FOREIGN KEY (application_id, company_id) REFERENCES app.applications(id, company_id) ON DELETE CASCADE,
  CONSTRAINT interview_absences_answered CHECK ((response IS NULL) = (responded_at IS NULL))
);
CREATE INDEX ON app.interview_absences(candidate_id, marked_at);
CREATE INDEX ON app.interview_absences(response_due_at) WHERE responded_at IS NULL AND closed_at IS NULL;
ALTER TABLE app.interview_absences ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.interview_absences FORCE ROW LEVEL SECURITY;
CREATE POLICY absences_read ON app.interview_absences FOR SELECT
  USING (app.is_admin() OR company_id = app.current_company() OR candidate_id = app.current_candidate());
CREATE POLICY dept_scope ON app.interview_absences AS RESTRICTIVE
  USING ((SELECT app.dept_manager_id()) IS NULL OR EXISTS (SELECT 1 FROM app.applications a WHERE a.id = interview_absences.application_id));
-- the reply link hash is readable by no one but the functions
GRANT SELECT (id, interview_id, company_id, application_id, candidate_id, marked_by, marked_at, response_due_at, response,
              response_note, responded_at, closed_at) ON app.interview_absences TO app_user;

-- ---------------------------------------------------------------------
-- 3. Candidate: free apology by the SMS link, until the cutoff (AB-1 to AB-3)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.interview_apologize(p_token_hash bytea, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE i app.interviews; cand uuid;
BEGIN
  SELECT * INTO i FROM app.interviews WHERE link_token_hash = p_token_hash FOR UPDATE;
  IF i.id IS NULL OR i.link_expires_at <= now() THEN RAISE EXCEPTION 'link_invalid'; END IF;
  IF i.status <> 'confirmed' THEN RAISE EXCEPTION 'interview_not_confirmed'; END IF;
  IF now() > lower(i.scheduled_slot) - make_interval(hours => app.setting_int('interview_apology_cutoff_hours', 2)) THEN
    RAISE EXCEPTION 'apology_window_closed';
  END IF;
  IF length(p_reason) > 500 THEN RAISE EXCEPTION 'reason_too_long'; END IF;
  SELECT candidate_id INTO cand FROM app.applications WHERE id = i.application_id;
  UPDATE app.interviews SET status = 'cancelled_by_candidate', apology_at = now(), apology_reason = nullif(trim(p_reason), '')
   WHERE id = i.id;
  INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
  VALUES ('staff', i.created_by, i.company_id, 'email', 'interview_cancelled_by_candidate');
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('candidate', cand, i.company_id, 'interview.apology', 'interview', i.id);
END $$;

-- ---------------------------------------------------------------------
-- 4. Company: attendance (owner or recruiter; markAttendance x-roles). No-show only for a confirmed interview that started.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.mark_interview_attendance(p_interview uuid, p_attended boolean, p_reply_token_hash bytea DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE i app.interviews; cand uuid;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR coalesce(app.current_staff_role() NOT IN ('company_owner', 'recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_attended IS NULL THEN RAISE EXCEPTION 'invalid_attendance'; END IF;
  SELECT * INTO i FROM app.interviews WHERE id = p_interview AND company_id = app.current_company() FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'interview_not_found'; END IF;                -- another company's interview = not found
  IF i.status <> 'confirmed' THEN RAISE EXCEPTION 'interview_not_confirmed'; END IF;
  IF now() < lower(i.scheduled_slot) THEN RAISE EXCEPTION 'interview_not_started'; END IF;
  IF NOT p_attended AND p_reply_token_hash IS NULL THEN RAISE EXCEPTION 'reply_token_required'; END IF;
  SELECT candidate_id INTO cand FROM app.applications WHERE id = i.application_id;
  UPDATE app.interviews SET status = CASE WHEN p_attended THEN 'attended'::interview_status ELSE 'no_show'::interview_status END,
         attendance_marked_at = now(), attendance_marked_by = app.current_user_id()
   WHERE id = i.id;
  IF NOT p_attended THEN
    INSERT INTO app.interview_absences(interview_id, company_id, application_id, candidate_id, marked_by, response_due_at, reply_token_hash)
    VALUES (i.id, i.company_id, i.application_id, cand, app.current_user_id(),
            now() + make_interval(hours => app.setting_int('absence_reply_hours', 48)), p_reply_token_hash);
    INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
    VALUES ('candidate', cand, i.company_id, 'sms', 'absence_reply_request');
  END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), i.company_id, CASE WHEN p_attended THEN 'interview.attended' ELSE 'interview.no_show' END, 'interview', i.id);
END $$;

-- ---------------------------------------------------------------------
-- 5. Candidate: the answer, within the window, once (AB-6)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.respond_to_absence(p_token_hash bytea, p_response text, p_note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.interview_absences;
BEGIN
  IF p_response IS NULL OR p_response NOT IN ('attended', 'company_changed', 'emergency', 'other') THEN RAISE EXCEPTION 'invalid_response'; END IF;
  IF length(p_note) > 500 THEN RAISE EXCEPTION 'note_too_long'; END IF;
  SELECT * INTO a FROM app.interview_absences WHERE reply_token_hash = p_token_hash FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'link_invalid'; END IF;
  IF a.responded_at IS NOT NULL THEN RAISE EXCEPTION 'already_answered'; END IF;
  IF a.closed_at IS NOT NULL OR now() > a.response_due_at THEN RAISE EXCEPTION 'response_window_closed'; END IF;
  UPDATE app.interview_absences SET response = p_response, response_note = nullif(trim(p_note), ''), responded_at = now() WHERE id = a.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('candidate', a.candidate_id, a.company_id, 'interview.absence_response', 'interview', a.interview_id, p_response);
END $$;

-- Scheduled job: closes the records whose window passed without an answer. Returns how many it closed.
CREATE FUNCTION app.close_expired_absences() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  UPDATE app.interview_absences SET closed_at = now() WHERE responded_at IS NULL AND closed_at IS NULL AND response_due_at < now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------
-- 6. Admin review (AB-8): counts only, used for no automatic restriction
-- ---------------------------------------------------------------------
CREATE FUNCTION app.admin_candidate_absences(p_candidate uuid)
RETURNS TABLE (absences int, unanswered int, apologies int, last_absence_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  PERFORM app.require_admin();
  RETURN QUERY
  SELECT (SELECT count(*)::int FROM app.interview_absences x WHERE x.candidate_id = p_candidate),
         (SELECT count(*)::int FROM app.interview_absences x WHERE x.candidate_id = p_candidate AND x.responded_at IS NULL),
         (SELECT count(*)::int FROM app.interviews i JOIN app.applications a ON a.id = i.application_id
           WHERE a.candidate_id = p_candidate AND i.apology_at IS NOT NULL),
         (SELECT max(x.marked_at) FROM app.interview_absences x WHERE x.candidate_id = p_candidate);
END $$;

REVOKE EXECUTE ON FUNCTION app.interview_attendance_guard(), app.interview_apologize(bytea, text),
  app.mark_interview_attendance(uuid, boolean, bytea), app.respond_to_absence(bytea, text, text), app.close_expired_absences(),
  app.admin_candidate_absences(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.interview_apologize(bytea, text), app.mark_interview_attendance(uuid, boolean, bytea),
  app.respond_to_absence(bytea, text, text), app.admin_candidate_absences(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION app.close_expired_absences() TO app_jobs;
