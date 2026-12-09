-- Phase 3, batch 4: interviews by SMS link (docs/phase-3/BATCH-4-INTERVIEWS.md, I1-I16). Builds on migration 012 (apology,
-- attendance, absence answers, C5). New migration: applied migrations are never edited. Tests first: supabase/tests/interview_links_test.sql.
--
-- * The company proposes 1 to 6 slots to a shortlisted applicant; the candidate opens the SMS link (no login, no personal data in the
--   URL), picks a slot, asks for another time, or declines. Picking a slot confirms the interview and moves the application to
--   interview_scheduled. After confirming, "cancel" is the free apology of 012 (until 2 hours before).
-- * The server makes each link token, sends it by SMS after commit, and gives the database only its SHA-256 hash (as in 012).
-- * The candidate's phone leaves the database only to the API, only for an applicant the company may contact (shortlisted on, T6),
--   and never in an API answer.

-- ---------------------------------------------------------------------
-- 1. The company proposes slots (I2-I5)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.propose_interview(p_application uuid, p_slots tstzrange[], p_location text, p_confirm_deadline timestamptz,
                                      p_token_hash bytea)
RETURNS TABLE (interview_id uuid, notification_id uuid, phone_e164 text, link_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.applications; s tstzrange; iid uuid; nid uuid; exp timestamptz;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO a FROM app.applications WHERE id = p_application AND company_id = app.current_company() FOR UPDATE;
  IF a.id IS NULL OR a.status = 'draft' THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF a.status NOT IN ('shortlisted','interview_scheduled') THEN RAISE EXCEPTION 'interview_needs_shortlist'; END IF;
  IF EXISTS (SELECT 1 FROM app.interviews i WHERE i.application_id = a.id AND i.status IN ('proposed','confirmed','reschedule_requested')) THEN
    RAISE EXCEPTION 'interview_already_active';
  END IF;
  IF p_slots IS NULL OR cardinality(p_slots) NOT BETWEEN 1 AND 6 THEN RAISE EXCEPTION 'invalid_slots'; END IF;
  FOREACH s IN ARRAY p_slots LOOP
    IF s IS NULL OR isempty(s) OR lower(s) IS NULL OR upper(s) IS NULL OR lower(s) <= now()
       OR upper(s) - lower(s) > interval '4 hours' THEN
      RAISE EXCEPTION 'invalid_slots';
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT x) FROM unnest(p_slots) x) <> cardinality(p_slots) THEN RAISE EXCEPTION 'invalid_slots'; END IF;
  IF p_location IS NULL OR length(btrim(p_location)) = 0 OR length(p_location) > 300 THEN RAISE EXCEPTION 'invalid_location'; END IF;
  IF p_confirm_deadline IS NOT NULL AND (p_confirm_deadline <= now() OR p_confirm_deadline > (SELECT min(lower(x)) FROM unnest(p_slots) x)) THEN
    RAISE EXCEPTION 'invalid_confirm_deadline';
  END IF;
  IF p_token_hash IS NULL OR length(p_token_hash) <> 32 THEN RAISE EXCEPTION 'invalid_token'; END IF;
  exp := (SELECT max(upper(x)) FROM unnest(p_slots) x) + interval '1 day';

  INSERT INTO app.interviews(application_id, company_id, proposed_slots, location, status, confirm_deadline, link_token_hash,
                             link_expires_at, created_by)
  VALUES (a.id, a.company_id, p_slots, btrim(p_location), 'proposed', p_confirm_deadline, p_token_hash, exp, app.current_user_id())
  RETURNING id INTO iid;
  INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
  VALUES ('candidate', a.candidate_id, a.company_id, 'sms', 'interview_invitation') RETURNING id INTO nid;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), a.company_id, 'interview.propose', 'interview', iid);
  RETURN QUERY SELECT iid, nid, c.phone_e164, exp FROM app.candidates c WHERE c.id = a.candidate_id AND c.anonymized_at IS NULL;
END $$;

-- ---------------------------------------------------------------------
-- 2. What the link shows (I6). NULL for an unknown or expired link: the API answers 410 for both, so tokens cannot be probed.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.interview_for_link(p_token_hash bytea) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT jsonb_build_object(
           'job_title', j.title,
           'company_name', c.name,
           'location', i.location,
           'status', i.status,
           'slots', (SELECT jsonb_agg(jsonb_build_object('start', lower(x), 'end', upper(x)) ORDER BY o) FROM unnest(i.proposed_slots) WITH ORDINALITY u(x, o)),
           'scheduled', CASE WHEN i.scheduled_slot IS NULL THEN NULL
                             ELSE jsonb_build_object('start', lower(i.scheduled_slot), 'end', upper(i.scheduled_slot)) END,
           'confirm_deadline', i.confirm_deadline,
           'can_apologize', i.status = 'confirmed'
                            AND now() <= lower(i.scheduled_slot) - make_interval(hours => app.setting_int('interview_apology_cutoff_hours', 2)))
    FROM app.interviews i JOIN app.applications a ON a.id = i.application_id JOIN app.jobs j ON j.id = a.job_id
    JOIN app.companies c ON c.id = i.company_id
   WHERE i.link_token_hash = p_token_hash AND i.link_expires_at > now()
$$;

-- ---------------------------------------------------------------------
-- 3. What the candidate does from the link (I7-I11)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.interview_link_act(p_token_hash bytea, p_action text, p_slot_index int DEFAULT NULL, p_text text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE i app.interviews; a app.applications; s tstzrange;
BEGIN
  SELECT * INTO i FROM app.interviews WHERE link_token_hash = p_token_hash FOR UPDATE;
  IF i.id IS NULL OR i.link_expires_at <= now() THEN RAISE EXCEPTION 'link_invalid'; END IF;
  IF p_text IS NOT NULL AND length(p_text) > 500 THEN RAISE EXCEPTION 'note_too_long'; END IF;
  SELECT * INTO a FROM app.applications WHERE id = i.application_id FOR UPDATE;

  IF p_action IN ('choose_slot', 'confirm') THEN
    IF i.status NOT IN ('proposed', 'reschedule_requested') THEN RAISE EXCEPTION 'interview_not_open'; END IF;
    IF i.confirm_deadline IS NOT NULL AND now() > i.confirm_deadline THEN RAISE EXCEPTION 'confirm_deadline_passed'; END IF;
    IF p_slot_index IS NULL AND cardinality(i.proposed_slots) = 1 THEN p_slot_index := 0; END IF;
    IF p_slot_index IS NULL OR p_slot_index < 0 OR p_slot_index >= cardinality(i.proposed_slots) THEN RAISE EXCEPTION 'invalid_slot'; END IF;
    s := i.proposed_slots[p_slot_index + 1];
    IF lower(s) <= now() THEN RAISE EXCEPTION 'slot_passed'; END IF;
    UPDATE app.interviews SET status = 'confirmed', scheduled_slot = s WHERE id = i.id;
    IF a.status = 'shortlisted' THEN
      UPDATE app.applications SET status = 'interview_scheduled' WHERE id = a.id;
      INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by)
      VALUES (a.id, a.company_id, 'shortlisted', 'interview_scheduled', 'candidate', a.candidate_id);
    END IF;
    INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
    VALUES ('staff', i.created_by, i.company_id, 'email', 'interview_confirmed');
    INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
    VALUES ('candidate', a.candidate_id, i.company_id, 'interview.confirm', 'interview', i.id);
  ELSIF p_action = 'request_reschedule' THEN
    IF i.status <> 'proposed' THEN RAISE EXCEPTION 'interview_not_open'; END IF;
    UPDATE app.interviews SET status = 'reschedule_requested' WHERE id = i.id;
    INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
    VALUES ('staff', i.created_by, i.company_id, 'email', 'interview_reschedule_requested');
    INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
    VALUES ('candidate', a.candidate_id, i.company_id, 'interview.reschedule_request', 'interview', i.id, nullif(btrim(p_text), ''));
  ELSIF p_action = 'cancel' THEN
    IF i.status = 'confirmed' THEN
      PERFORM app.interview_apologize(p_token_hash, p_text);                 -- the free apology of migration 012, with its cutoff
    ELSIF i.status IN ('proposed', 'reschedule_requested') THEN
      UPDATE app.interviews SET status = 'cancelled_by_candidate', apology_at = now(), apology_reason = nullif(btrim(p_text), '')
       WHERE id = i.id;
      INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
      VALUES ('staff', i.created_by, i.company_id, 'email', 'interview_declined_by_candidate');
      INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
      VALUES ('candidate', a.candidate_id, i.company_id, 'interview.decline', 'interview', i.id);
    ELSE
      RAISE EXCEPTION 'interview_not_open';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid_action';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 4. Attendance with the absence SMS (I12-I13): the no-show record and its notification come from migration 012; this returns the
--    phone of that notification to the API, once, so the reply link can be sent.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.mark_attendance(p_interview uuid, p_attended boolean, p_reply_token_hash bytea DEFAULT NULL)
RETURNS TABLE (notification_id uuid, phone_e164 text, response_due_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE x app.interview_absences;
BEGIN
  IF p_reply_token_hash IS NOT NULL AND length(p_reply_token_hash) <> 32 THEN RAISE EXCEPTION 'invalid_token'; END IF;
  PERFORM app.mark_interview_attendance(p_interview, p_attended, p_reply_token_hash);
  IF p_attended THEN RETURN; END IF;
  SELECT * INTO x FROM app.interview_absences WHERE interview_id = p_interview;
  RETURN QUERY
  SELECT n.id, c.phone_e164, x.response_due_at
    FROM app.notifications n JOIN app.candidates c ON c.id = n.recipient_id
   WHERE n.recipient_kind = 'candidate' AND n.recipient_id = x.candidate_id AND n.company_id = x.company_id
     AND n.template = 'absence_reply_request' AND n.status = 'queued' AND c.anonymized_at IS NULL
   ORDER BY n.created_at DESC LIMIT 1;
END $$;

-- What the absence link shows (I14). NULL when unknown.
CREATE FUNCTION app.absence_for_link(p_token_hash bytea) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT jsonb_build_object(
           'job_title', j.title,
           'company_name', c.name,
           'interview_start', lower(i.scheduled_slot),
           'response_due_at', x.response_due_at,
           'answered', x.responded_at IS NOT NULL,
           'open', x.responded_at IS NULL AND x.closed_at IS NULL AND now() <= x.response_due_at)
    FROM app.interview_absences x JOIN app.interviews i ON i.id = x.interview_id
    JOIN app.applications a ON a.id = x.application_id JOIN app.jobs j ON j.id = a.job_id JOIN app.companies c ON c.id = x.company_id
   WHERE x.reply_token_hash = p_token_hash
$$;

-- ---------------------------------------------------------------------
-- 5. The SMS result of a notification the company's own request created (I15). Nothing else may touch a notification.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.record_sms_result(p_notification uuid, p_sent boolean, p_provider text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_company() IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  UPDATE app.notifications
     SET status = CASE WHEN p_sent THEN 'sent'::notify_status ELSE 'failed'::notify_status END,
         sent_at = CASE WHEN p_sent THEN now() END, provider = left(p_provider, 40)
   WHERE id = p_notification AND company_id = app.current_company() AND status = 'queued' AND channel = 'sms'
     AND created_at > now() - interval '10 minutes';
END $$;

-- ---------------------------------------------------------------------
-- 6. The company cancels an open interview (I16): needed to answer a request for another time, or when the SMS did not arrive.
--    Then it may propose again. Returns the candidate's phone only when the candidate had confirmed, so they can be told by SMS.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.cancel_interview(p_interview uuid, p_reason text DEFAULT NULL)
RETURNS TABLE (notification_id uuid, phone_e164 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE i app.interviews; cand uuid; nid uuid;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_reason IS NOT NULL AND length(p_reason) > 500 THEN RAISE EXCEPTION 'reason_too_long'; END IF;
  SELECT * INTO i FROM app.interviews WHERE id = p_interview AND company_id = app.current_company() FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'interview_not_found'; END IF;
  IF i.status NOT IN ('proposed','reschedule_requested','confirmed') THEN RAISE EXCEPTION 'interview_not_open'; END IF;
  SELECT candidate_id INTO cand FROM app.applications WHERE id = i.application_id;
  UPDATE app.interviews SET status = 'cancelled_by_company' WHERE id = i.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('staff', app.current_user_id(), i.company_id, 'interview.cancel', 'interview', i.id, nullif(btrim(p_reason), ''));
  IF i.status = 'confirmed' THEN
    INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
    VALUES ('candidate', cand, i.company_id, 'sms', 'interview_cancelled_by_company') RETURNING id INTO nid;
    RETURN QUERY SELECT nid, c.phone_e164 FROM app.candidates c WHERE c.id = cand AND c.anonymized_at IS NULL;
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION app.propose_interview(uuid, tstzrange[], text, timestamptz, bytea), app.interview_for_link(bytea),
  app.interview_link_act(bytea, text, int, text), app.mark_attendance(uuid, boolean, bytea), app.absence_for_link(bytea),
  app.record_sms_result(uuid, boolean, text), app.cancel_interview(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.propose_interview(uuid, tstzrange[], text, timestamptz, bytea), app.interview_for_link(bytea),
  app.interview_link_act(bytea, text, int, text), app.mark_attendance(uuid, boolean, bytea), app.absence_for_link(bytea),
  app.record_sms_result(uuid, boolean, text), app.cancel_interview(uuid, text) TO app_user;
