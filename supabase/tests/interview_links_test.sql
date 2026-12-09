-- =====================================================================
-- Phase 3, migration 021: interviews by SMS link (docs/phase-3/BATCH-4-INTERVIEWS.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/interview_links_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * only owner or recruiter proposes, only to a shortlisted applicant of their company, one open interview at a time
--   * slots: 1 to 6, in the future, at most 4 hours, no repeats; a deadline before the first slot
--   * the link shows the interview with no personal data; unknown or expired links show nothing
--   * picking a slot confirms and moves the application to interview_scheduled; asking for another time; declining;
--     after confirming, "cancel" is the 012 apology with its cutoff
--   * no-show returns the phone for the reply SMS once; the SMS result is recorded only on the company's own notification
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
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text) TO app_user;
CREATE OR REPLACE FUNCTION app.th(p text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT digest(p, 'sha256') $$;
GRANT EXECUTE ON FUNCTION app.th(text) TO app_user;
-- slot n hours from now, 1 hour long
CREATE OR REPLACE FUNCTION app.slot(h int) RETURNS tstzrange LANGUAGE sql STABLE AS $$
  SELECT tstzrange(date_trunc('minute', now()) + make_interval(hours => h), date_trunc('minute', now()) + make_interval(hours => h + 1)) $$;
GRANT EXECUTE ON FUNCTION app.slot(int) TO app_user;

-- ---------- seed (as owner) ----------
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
UPDATE company_subscriptions SET plan_code = 'pro';
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Manager A','ma@a.test','dept_manager'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','il-a1','social_media','Social media specialist','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Mona Ali','+201800000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Omar Said','+201800000002',now()),
 ('c0000000-0000-0000-0000-000000000003','Sara Adel','+201800000003',now());
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version)
SELECT id, 'application_processing', 'v1' FROM candidates;
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','shortlisted','direct',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','shortlisted','direct',now());

SET ROLE tester;

-- ---------- who may propose ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(48)], 'Office', NULL, app.th('t1'))$$,
  'application_not_found', 'IL1 another company cannot propose (not found)');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(48)], 'Office', NULL, app.th('t1'))$$,
  'forbidden', 'IL2 a department manager does not propose');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000002', ARRAY[app.slot(48)], 'Office', NULL, app.th('t1'))$$,
  'interview_needs_shortlist', 'IL3 only a shortlisted applicant is invited');
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(-1)], 'Office', NULL, app.th('t1'))$$,
  'invalid_slots', 'IL4 a slot in the past is refused');
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[tstzrange(now() + interval '1 day', now() + interval '1 day 5 hours')], 'Office', NULL, app.th('t1'))$$,
  'invalid_slots', 'IL4b a slot over 4 hours is refused');
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(24), app.slot(24)], 'Office', NULL, app.th('t1'))$$,
  'invalid_slots', 'IL4c a repeated slot is refused');
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(24),app.slot(25),app.slot(26),app.slot(27),app.slot(28),app.slot(29),app.slot(30)], 'Office', NULL, app.th('t1'))$$,
  'invalid_slots', 'IL4d more than 6 slots are refused');
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(24)], 'Office', now() + interval '30 hours', app.th('t1'))$$,
  'invalid_confirm_deadline', 'IL5 the answer deadline must come before the first slot');
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(24)], '  ', NULL, app.th('t1'))$$,
  'invalid_location', 'IL5b a place is required');
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(24), app.slot(48)], 'Office, Nasr City', now() + interval '20 hours', app.th('token-one'));
  IF r.phone_e164 <> '+201800000001' OR r.interview_id IS NULL OR r.notification_id IS NULL OR r.link_expires_at < now() + interval '49 hours' THEN
    RAISE EXCEPTION 'IL6 FAIL %', r; END IF;
  RAISE NOTICE 'PASS IL6 a proposal returns the interview, the SMS notification and the phone (to the API only); the link lives until a day after the last slot';
  PERFORM app.record_sms_result(r.notification_id, true, 'console');
  IF (SELECT status::text FROM app.notifications WHERE id = r.notification_id) IS DISTINCT FROM NULL THEN NULL; END IF;
  SELECT * INTO r FROM app.propose_interview('a4000000-0000-0000-0000-000000000003', ARRAY[app.slot(30)], 'Office', NULL, app.th('token-three'));
  RAISE NOTICE 'PASS IL6b a second applicant gets their own interview';
END $$;
SELECT app.expect_error($$SELECT * FROM app.propose_interview('a4000000-0000-0000-0000-000000000001', ARRAY[app.slot(72)], 'Office', NULL, app.th('t9'))$$,
  'interview_already_active', 'IL7 one open interview per application');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  PERFORM app.record_sms_result(n.id, false) FROM app.notifications n;   -- B cannot see A's notifications at all
  RAISE NOTICE 'PASS IL8 another company cannot record a result on A''s notification';
END $$;
COMMIT;

-- ---------- the candidate's link (no login) ----------
BEGIN;
DO $$ DECLARE f jsonb; BEGIN
  f := app.interview_for_link(app.th('token-one'));
  IF f->>'job_title' <> 'Social media specialist' OR f->>'status' <> 'proposed' OR jsonb_array_length(f->'slots') <> 2 OR f->'scheduled' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'IL9 FAIL %', f; END IF;
  IF f::text ~ '(\+2018|Mona|c0000000)' THEN RAISE EXCEPTION 'IL9 FAIL personal data %', f; END IF;
  RAISE NOTICE 'PASS IL9 the link shows the job, company, place and slots, and no personal data';
  IF app.interview_for_link(app.th('nope')) IS NOT NULL THEN RAISE EXCEPTION 'IL10 FAIL'; END IF;
  RAISE NOTICE 'PASS IL10 an unknown link shows nothing';
END $$;
SELECT app.expect_error($$SELECT app.interview_link_act(app.th('token-one'), 'choose_slot', 5)$$, 'invalid_slot', 'IL11 a slot that was not offered is refused');
SELECT app.expect_error($$SELECT app.interview_link_act(app.th('token-one'), 'confirm')$$, 'invalid_slot', 'IL11b with two slots the candidate must pick one');
SELECT app.expect_error($$SELECT app.interview_link_act(app.th('token-one'), 'dance')$$, 'invalid_action', 'IL11c unknown action');
SELECT app.expect_error($$SELECT app.interview_link_act(app.th('nope'), 'confirm')$$, 'link_invalid', 'IL11d an unknown link acts on nothing');
SELECT app.interview_link_act(app.th('token-one'), 'request_reschedule', NULL, 'Evenings are better');
DO $$ BEGIN
  IF app.interview_for_link(app.th('token-one'))->>'status' <> 'reschedule_requested' THEN RAISE EXCEPTION 'IL12 FAIL'; END IF;
  RAISE NOTICE 'PASS IL12 the candidate asks for another time';
END $$;
SELECT app.interview_link_act(app.th('token-one'), 'choose_slot', 1);
DO $$ DECLARE f jsonb := app.interview_for_link(app.th('token-one')); BEGIN
  IF f->>'status' <> 'confirmed' OR f->'scheduled'->>'start' IS NULL OR NOT (f->>'can_apologize')::boolean THEN RAISE EXCEPTION 'IL13 FAIL %', f; END IF;
  RAISE NOTICE 'PASS IL13 picking a slot confirms the interview (still possible after asking for another time)';
END $$;
SELECT app.expect_error($$SELECT app.interview_link_act(app.th('token-one'), 'choose_slot', 0)$$, 'interview_not_open', 'IL14 a confirmed interview is not re-picked');
SELECT app.interview_link_act(app.th('token-three'), 'cancel', NULL, 'Found another job');
DO $$ BEGIN
  IF app.interview_for_link(app.th('token-three'))->>'status' <> 'cancelled_by_candidate' THEN RAISE EXCEPTION 'IL15 FAIL'; END IF;
  RAISE NOTICE 'PASS IL15 the candidate declines an invitation';
END $$;
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM applications WHERE id = 'a4000000-0000-0000-0000-000000000001') <> 'interview_scheduled'
     OR (SELECT count(*) FROM application_status_history WHERE application_id = 'a4000000-0000-0000-0000-000000000001' AND to_status = 'interview_scheduled') <> 1 THEN
    RAISE EXCEPTION 'IL16 FAIL'; END IF;
  RAISE NOTICE 'PASS IL16 confirming moves the application to interview_scheduled, with history';
  IF (SELECT status FROM applications WHERE id = 'a4000000-0000-0000-0000-000000000003') <> 'shortlisted' THEN RAISE EXCEPTION 'IL17 FAIL'; END IF;
  RAISE NOTICE 'PASS IL17 declining leaves the application where it was';
  IF (SELECT status::text FROM notifications WHERE template = 'interview_invitation' AND recipient_id = 'c0000000-0000-0000-0000-000000000001') <> 'sent' THEN
    RAISE EXCEPTION 'IL18 FAIL'; END IF;
  IF (SELECT status::text FROM notifications WHERE template = 'interview_invitation' AND recipient_id = 'c0000000-0000-0000-0000-000000000003') <> 'queued' THEN
    RAISE EXCEPTION 'IL18 FAIL B touched A'; END IF;
  RAISE NOTICE 'PASS IL18 the SMS result is recorded on the company''s own notification only';
  IF (SELECT count(*) FROM audit_log WHERE action IN ('interview.propose','interview.confirm','interview.reschedule_request','interview.decline')) <> 5 THEN
    RAISE EXCEPTION 'IL19 FAIL %', (SELECT count(*) FROM audit_log WHERE action LIKE 'interview.%'); END IF;
  RAISE NOTICE 'PASS IL19 every proposal and every candidate action is audited';
END $$;
-- the interview starts in 1 hour: inside the 2-hour cutoff
UPDATE interviews SET scheduled_slot = app.slot(1) WHERE application_id = 'a4000000-0000-0000-0000-000000000001';
SET ROLE tester;
SELECT app.expect_error($$SELECT app.interview_link_act(app.th('token-one'), 'cancel')$$, 'apology_window_closed', 'IL20 after the cutoff the candidate cannot apologise by link');
RESET ROLE;
-- the interview started an hour ago
UPDATE interviews SET scheduled_slot = tstzrange(now() - interval '1 hour', now()) WHERE application_id = 'a4000000-0000-0000-0000-000000000001';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.mark_attendance((SELECT id FROM app.interviews WHERE application_id = 'a4000000-0000-0000-0000-000000000001'), false, 'short')$$,
  'invalid_token', 'IL21 the reply token hash must be a SHA-256');
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.mark_attendance((SELECT id FROM app.interviews WHERE application_id = 'a4000000-0000-0000-0000-000000000001'), false, app.th('reply-one'));
  IF r.phone_e164 <> '+201800000001' OR r.notification_id IS NULL OR r.response_due_at < now() + interval '47 hours' THEN RAISE EXCEPTION 'IL22 FAIL %', r; END IF;
  RAISE NOTICE 'PASS IL22 a no-show returns the phone and the deadline for the reply SMS';
END $$;
COMMIT;
DO $$ DECLARE f jsonb := app.absence_for_link(app.th('reply-one')); BEGIN
  IF f->>'job_title' <> 'Social media specialist' OR (f->>'answered')::boolean OR NOT (f->>'open')::boolean THEN RAISE EXCEPTION 'IL23 FAIL %', f; END IF;
  IF app.absence_for_link(app.th('nope')) IS NOT NULL THEN RAISE EXCEPTION 'IL23 FAIL unknown'; END IF;
  RAISE NOTICE 'PASS IL23 the absence link shows the interview and that an answer is open';
  PERFORM app.respond_to_absence(app.th('reply-one'), 'emergency', 'Family emergency');
  IF NOT (app.absence_for_link(app.th('reply-one'))->>'answered')::boolean THEN RAISE EXCEPTION 'IL24 FAIL'; END IF;
  RAISE NOTICE 'PASS IL24 the candidate answers once through the link';
END $$;
RESET ROLE;

-- ---------- the company cancels (I16) ----------
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.propose_interview('a4000000-0000-0000-0000-000000000003', ARRAY[app.slot(48)], 'Office', NULL, app.th('token-four'));
  IF r.interview_id IS NULL THEN RAISE EXCEPTION 'IL25 FAIL'; END IF;
  RAISE NOTICE 'PASS IL25 after the candidate declined, the company may invite again';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.cancel_interview((SELECT id FROM app.interviews WHERE link_token_hash = app.th('token-four')))$$,
  'interview_not_found', 'IL26 another company cannot cancel');
COMMIT;
RESET ROLE;
CREATE TEMP TABLE il_ids AS SELECT id FROM interviews WHERE link_token_hash = app.th('token-four');
GRANT SELECT ON il_ids TO tester;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM app.cancel_interview((SELECT id FROM il_ids));
  IF n <> 0 OR app.interview_for_link(app.th('token-four'))->>'status' <> 'cancelled_by_company' THEN RAISE EXCEPTION 'IL27 FAIL %', n; END IF;
  RAISE NOTICE 'PASS IL27 cancelling an unconfirmed invitation needs no SMS; the link then shows it cancelled';
END $$;
SELECT app.expect_error($$SELECT * FROM app.cancel_interview((SELECT id FROM il_ids))$$, 'interview_not_open', 'IL28 a cancelled interview is not cancelled twice');
DO $$ DECLARE r record; BEGIN
  PERFORM app.propose_interview('a4000000-0000-0000-0000-000000000003', ARRAY[app.slot(48)], 'Office', NULL, app.th('token-five'));
  PERFORM app.interview_link_act(app.th('token-five'), 'confirm');
  SELECT * INTO r FROM app.cancel_interview((SELECT id FROM app.interviews WHERE link_token_hash = app.th('token-five')), 'Manager travelling');
  IF r.phone_e164 IS NULL OR r.notification_id IS NULL THEN RAISE EXCEPTION 'IL29 FAIL %', r; END IF;
  RAISE NOTICE 'PASS IL29 cancelling a confirmed interview returns the phone for the SMS';
END $$;
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM audit_log WHERE action = 'interview.cancel') <> 2 THEN RAISE EXCEPTION 'IL30 FAIL'; END IF;
  RAISE NOTICE 'PASS IL30 each company cancellation is audited';
END $$;
