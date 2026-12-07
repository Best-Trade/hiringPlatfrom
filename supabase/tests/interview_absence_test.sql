-- =====================================================================
-- Phase 2, migration 012: interview apology and absence (owner decision C5; acceptance criteria AB-1 to AB-12).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/interview_absence_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * A candidate who confirmed an interview can apologise for free by the SMS link until 2 hours before it starts.
--   * The company marks "did not attend" only for a confirmed interview of its own, and only after it started.
--   * The candidate is told and answers within 48 hours (four choices of screen 17); after that the record closes unanswered.
--   * No quota penalty, ever. Absences are recorded for later review by an admin, and never shown to another company.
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

-- ---------- seed (as owner) ----------
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('a1000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Manager A','ma@a.test','dept_manager'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO admin_users(id,full_name,email) VALUES ('ad000000-0000-0000-0000-000000000001','Admin One','admin1@x.test');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('c0000000-0000-0000-0000-000000000001','Abs Cand','+201300000001',now());
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','ab-a','social_media','Job A','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','ab-b','social_media','Job B','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'b1000000-0000-0000-0000-000000000001');
INSERT INTO consent_texts(purpose,version,body_ar) VALUES ('application_processing','v1','نص الموافقة');
INSERT INTO consents(candidate_id,purpose,text_version) VALUES ('c0000000-0000-0000-0000-000000000001','application_processing','v1');
-- the candidate applied to both companies, so company B knows them too (AB-9 must still hide company A's marks)
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','shortlisted','search',now()),
 ('b4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','cv','submitted','search',now());

-- Interviews of company A. The slot start is relative to now(), which is fixed for a whole transaction.
CREATE TEMP TABLE slots AS SELECT now() AS t0;
INSERT INTO interviews(id,application_id,company_id,proposed_slots,scheduled_slot,status,link_token_hash,link_expires_at,created_by)
SELECT v.id::uuid, 'a4000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001',
       ARRAY[tstzrange(t0 + v.off, t0 + v.off + interval '1 hour')], tstzrange(t0 + v.off, t0 + v.off + interval '1 hour'),
       v.st::interview_status, digest(v.tok, 'sha256'), t0 + v.off + interval '1 day', 'a1000000-0000-0000-0000-000000000002'
FROM slots, (VALUES
  ('a5000000-0000-0000-0000-000000000001', interval '2 hours',               'confirmed', 'tok-1'),   -- apology exactly at the limit
  ('a5000000-0000-0000-0000-000000000002', interval '2 hours' - interval '1 second', 'confirmed', 'tok-2'),   -- one second too late
  ('a5000000-0000-0000-0000-000000000003', interval '-1 hour',               'confirmed', 'tok-3'),   -- started: no-show
  ('a5000000-0000-0000-0000-000000000004', interval '-1 hour',               'proposed',  'tok-4'),   -- never confirmed
  ('a5000000-0000-0000-0000-000000000005', interval '1 day',                 'confirmed', 'tok-5'),   -- not started yet
  ('a5000000-0000-0000-0000-000000000006', interval '-2 hours',              'confirmed', 'tok-6'),   -- attended
  ('a5000000-0000-0000-0000-000000000007', interval '-3 hours',              'confirmed', 'tok-7'),   -- second no-show, left unanswered
  ('a5000000-0000-0000-0000-000000000008', interval '3 hours',               'confirmed', 'tok-8')    -- link already expired
) AS v(id, off, st, tok);
UPDATE interviews SET link_expires_at = now() - interval '1 minute' WHERE id = 'a5000000-0000-0000-0000-000000000008';

-- ============ Part APO: the candidate's free apology (AB-1 to AB-3) ============
-- The boundary is exact only inside one transaction (now() is fixed there): the slots are moved as owner, then the anonymous
-- SMS link (no actor at all) apologises in the same transaction.
BEGIN;
UPDATE interviews SET scheduled_slot = tstzrange(now() + interval '2 hours', now() + interval '3 hours') WHERE id = 'a5000000-0000-0000-0000-000000000001';
UPDATE interviews SET scheduled_slot = tstzrange(now() + interval '2 hours' - interval '1 second', now() + interval '3 hours') WHERE id = 'a5000000-0000-0000-0000-000000000002';
SET LOCAL ROLE tester;
SELECT app.expect_error($$SELECT app.interview_apologize(digest('tok-2','sha256'), NULL)$$, 'apology_window_closed', 'APO1 an apology 1h59m59s before the interview is refused');
SELECT app.interview_apologize(digest('tok-1','sha256'), 'Family matter');
COMMIT;
DO $$ BEGIN
  IF (SELECT status FROM app.interviews WHERE id='a5000000-0000-0000-0000-000000000001') <> 'cancelled_by_candidate' THEN RAISE EXCEPTION 'APO2 FAIL status'; END IF;
  IF (SELECT apology_at FROM app.interviews WHERE id='a5000000-0000-0000-0000-000000000001') IS NULL THEN RAISE EXCEPTION 'APO2 FAIL apology time'; END IF;
  RAISE NOTICE 'PASS APO2 an apology exactly 2h00m00s before is accepted and cancels the interview';
  IF (SELECT status FROM app.applications WHERE id='a4000000-0000-0000-0000-000000000001') <> 'shortlisted' THEN RAISE EXCEPTION 'APO3 FAIL stage changed'; END IF;
  RAISE NOTICE 'PASS APO3 the apology does not change the application stage';
  IF NOT EXISTS (SELECT 1 FROM app.notifications WHERE recipient_kind='staff' AND recipient_id='a1000000-0000-0000-0000-000000000002'
                   AND template='interview_cancelled_by_candidate') THEN RAISE EXCEPTION 'APO4 FAIL company not told'; END IF;
  RAISE NOTICE 'PASS APO4 the company is told the candidate cancelled';
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action='interview.apology' AND entity_id='a5000000-0000-0000-0000-000000000001' AND actor_kind='candidate') THEN RAISE EXCEPTION 'APO5 FAIL audit'; END IF;
  RAISE NOTICE 'PASS APO5 the apology is audited in the candidate''s name';
  IF (SELECT count(*) FROM app.application_deliveries WHERE candidate_id='c0000000-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'APO6 FAIL quota touched'; END IF;
  RAISE NOTICE 'PASS APO6 the apology costs no quota';
END $$;
SET ROLE tester;
SELECT app.expect_error($$SELECT app.interview_apologize(digest('tok-1','sha256'), NULL)$$, 'interview_not_confirmed', 'APO7 apologising twice is refused');
SELECT app.expect_error($$SELECT app.interview_apologize(digest('nope','sha256'), NULL)$$, 'link_invalid', 'APO8 an unknown link is refused');
SELECT app.expect_error($$SELECT app.interview_apologize(digest('tok-8','sha256'), NULL)$$, 'link_invalid', 'APO9 an expired link is refused');
SELECT app.expect_error($$SELECT app.interview_apologize(digest('tok-4','sha256'), NULL)$$, 'interview_not_confirmed', 'APO10 an interview that was never confirmed cannot be apologised for');

-- ============ Part ATT: the company marks attendance (AB-5, AB-10) ============
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
INSERT INTO app.interviews(application_id,company_id,proposed_slots,link_token_hash,link_expires_at,created_by)
VALUES ('a4000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001',ARRAY[tstzrange(now()+interval '2 days', now()+interval '2 days 1 hour')],
        digest('tok-9','sha256'), now()+interval '3 days','a1000000-0000-0000-0000-000000000002');
DO $$ BEGIN RAISE NOTICE 'PASS ATT0 a recruiter can propose an interview (the subscription gate of migration 004 no longer breaks every insert)'; END $$;
SELECT app.expect_error($$INSERT INTO app.interviews(application_id,company_id,proposed_slots,status,scheduled_slot,link_token_hash,link_expires_at,created_by)
  VALUES ('a4000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001',ARRAY[tstzrange(now()-interval '2 hours', now()-interval '1 hour')],'no_show',
          tstzrange(now()-interval '2 hours', now()-interval '1 hour'),digest('tok-10','sha256'),now()+interval '1 day','a1000000-0000-0000-0000-000000000002')$$,
  'attendance_via_function', 'ATT0b the company cannot create an interview already marked no-show');
COMMIT;
RESET ROLE;
-- a lapsed company still cannot propose interviews (the rule the fix keeps)
UPDATE company_subscriptions SET current_period_end = now() - interval '20 days', current_period_start = now() - interval '50 days', status='active'
 WHERE company_id='b0000000-0000-0000-0000-000000000002';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.interviews(application_id,company_id,proposed_slots,link_token_hash,link_expires_at,created_by)
  VALUES ('b4000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002',ARRAY[tstzrange(now()+interval '2 days', now()+interval '2 days 1 hour')],
          digest('tok-11','sha256'),now()+interval '3 days','b1000000-0000-0000-0000-000000000001')$$,
  'subscription_inactive', 'ATT0c a company whose subscription lapsed still cannot propose an interview');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000003', false, digest('r-3','sha256'))$$, 'forbidden', 'ATT1 a department manager cannot mark attendance');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000003', false, digest('r-3','sha256'))$$, 'interview_not_found', 'ATT2 another company cannot mark the interview');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000004', false, digest('r-4','sha256'))$$, 'interview_not_confirmed', 'ATT3 no-show only for a confirmed interview');
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000001', false, digest('r-1','sha256'))$$, 'interview_not_confirmed', 'ATT4 no-show cannot be marked after the candidate apologised');
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000005', false, digest('r-5','sha256'))$$, 'interview_not_started', 'ATT5 attendance cannot be marked before the start');
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000003', false, NULL)$$, 'reply_token_required', 'ATT6 a no-show needs the reply link for the candidate');
SELECT app.expect_error($$UPDATE app.interviews SET status='no_show' WHERE id='a5000000-0000-0000-0000-000000000003'$$, 'attendance_via_function', 'ATT7 the company cannot set no-show by editing the interview');
SELECT app.expect_error($$UPDATE app.interviews SET status='cancelled_by_candidate' WHERE id='a5000000-0000-0000-0000-000000000005'$$, 'attendance_via_function', 'ATT8 the company cannot pretend the candidate cancelled');
SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000006', true, NULL);
SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000003', false, digest('r-3','sha256'));
SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000007', false, digest('r-7','sha256'));
DO $$ BEGIN
  IF (SELECT status FROM app.interviews WHERE id='a5000000-0000-0000-0000-000000000006') <> 'attended' THEN RAISE EXCEPTION 'ATT9 FAIL'; END IF;
  IF EXISTS (SELECT 1 FROM app.interview_absences WHERE interview_id='a5000000-0000-0000-0000-000000000006') THEN RAISE EXCEPTION 'ATT9 FAIL absence for attended'; END IF;
  RAISE NOTICE 'PASS ATT9 attended is recorded with no absence';
  IF (SELECT status FROM app.interviews WHERE id='a5000000-0000-0000-0000-000000000003') <> 'no_show' THEN RAISE EXCEPTION 'ATT10 FAIL status'; END IF;
  IF (SELECT response_due_at - marked_at FROM app.interview_absences WHERE interview_id='a5000000-0000-0000-0000-000000000003') <> interval '48 hours' THEN RAISE EXCEPTION 'ATT10 FAIL 48 hours'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.notifications WHERE recipient_kind='candidate' AND recipient_id='c0000000-0000-0000-0000-000000000001' AND template='absence_reply_request') THEN RAISE EXCEPTION 'ATT10 FAIL candidate not told'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action='interview.no_show' AND entity_id='a5000000-0000-0000-0000-000000000003') THEN RAISE EXCEPTION 'ATT10 FAIL audit'; END IF;
  RAISE NOTICE 'PASS ATT10 no-show is recorded, the candidate is told and has 48 hours, and it is audited';
END $$;
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000003', false, digest('r-3b','sha256'))$$, 'interview_not_confirmed', 'ATT11 a no-show cannot be marked twice');
SELECT app.expect_error($$INSERT INTO app.interview_absences(interview_id,company_id,application_id,candidate_id,marked_by,response_due_at,reply_token_hash)
  VALUES ('a5000000-0000-0000-0000-000000000005','a0000000-0000-0000-0000-000000000001','a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000002',now(),'\x00')$$,
  'permission denied', 'ATT12 the company cannot write absence records directly');
SELECT app.expect_error($$UPDATE app.interview_absences SET response='attended'$$, 'permission denied', 'ATT13 the company cannot write the candidate''s answer');
COMMIT;

-- ============ Part REP: the candidate answers within 48 hours (AB-6) ============
SELECT app.expect_error($$SELECT app.respond_to_absence(digest('r-3','sha256'), 'sleeping', NULL)$$, 'invalid_response', 'REP1 only the four answers of screen 17 are accepted');
SELECT app.respond_to_absence(digest('r-3','sha256'), 'company_changed', 'They moved it by phone');
SELECT app.expect_error($$SELECT app.respond_to_absence(digest('r-3','sha256'), 'attended', NULL)$$, 'already_answered', 'REP2 the answer is given once');
SELECT app.expect_error($$SELECT app.respond_to_absence(digest('r-x','sha256'), 'attended', NULL)$$, 'link_invalid', 'REP3 an unknown reply link is refused');
RESET ROLE;
UPDATE interview_absences SET marked_at = now() - interval '49 hours', response_due_at = now() - interval '1 hour' WHERE interview_id='a5000000-0000-0000-0000-000000000007';
SET ROLE tester;
SELECT app.expect_error($$SELECT app.respond_to_absence(digest('r-7','sha256'), 'emergency', NULL)$$, 'response_window_closed', 'REP4 after 48 hours the answer is refused');
RESET ROLE;
DO $$ BEGIN
  IF app.close_expired_absences() <> 1 THEN RAISE EXCEPTION 'REP5 FAIL expected one record closed'; END IF;
  IF (SELECT closed_at FROM interview_absences WHERE interview_id='a5000000-0000-0000-0000-000000000007') IS NULL THEN RAISE EXCEPTION 'REP5 FAIL not closed'; END IF;
  IF app.close_expired_absences() <> 0 THEN RAISE EXCEPTION 'REP5 FAIL closed twice'; END IF;
  RAISE NOTICE 'PASS REP5 the scheduled job closes unanswered records once';
  IF (SELECT response FROM interview_absences WHERE interview_id='a5000000-0000-0000-0000-000000000003') <> 'company_changed' THEN RAISE EXCEPTION 'REP6 FAIL'; END IF;
  RAISE NOTICE 'PASS REP6 the answer is stored';
  IF NOT has_function_privilege('app_jobs', 'app.close_expired_absences()', 'EXECUTE') OR has_function_privilege('app_user', 'app.close_expired_absences()', 'EXECUTE') THEN
    RAISE EXCEPTION 'REP7 FAIL grants'; END IF;
  RAISE NOTICE 'PASS REP7 only the scheduled-jobs role closes records';
END $$;

-- ============ Part VIS: no quota penalty, the record is for review, and other companies see nothing (AB-7 to AB-9) ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE q record; BEGIN
  SELECT * INTO q FROM app.my_application_quota();
  IF q.used <> 2 OR q.weekly_limit <> 5 THEN RAISE EXCEPTION 'VIS1 FAIL quota changed: % of %', q.used, q.weekly_limit; END IF;
  RAISE NOTICE 'PASS VIS1 two absences change nothing in the weekly quota';
  IF (SELECT count(*) FROM app.interview_absences) <> 2 THEN RAISE EXCEPTION 'VIS2 FAIL candidate does not see own records'; END IF;
  RAISE NOTICE 'PASS VIS2 the candidate sees their own absence records';
END $$;
SELECT app.expect_error($$SELECT reply_token_hash FROM app.interview_absences$$, 'permission denied', 'VIS3 nobody reads the reply link hash');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.interview_absences) THEN RAISE EXCEPTION 'VIS4 FAIL company B sees company A absences'; END IF;
  IF EXISTS (SELECT 1 FROM app.interviews) THEN RAISE EXCEPTION 'VIS4 FAIL company B sees company A interviews'; END IF;
  IF EXISTS (SELECT 1 FROM app.audit_log WHERE action LIKE 'interview.%') THEN RAISE EXCEPTION 'VIS4 FAIL company B sees the audit'; END IF;
  RAISE NOTICE 'PASS VIS4 a company that also has the candidate sees nothing of another company''s absence marks';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ DECLARE s record; BEGIN
  SELECT * INTO s FROM app.admin_candidate_absences('c0000000-0000-0000-0000-000000000001');
  IF s.absences <> 2 OR s.unanswered <> 1 OR s.apologies <> 1 THEN RAISE EXCEPTION 'VIS5 FAIL summary %', s; END IF;
  RAISE NOTICE 'PASS VIS5 the admin sees the absence count, unanswered count and apologies for review';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.admin_candidate_absences('c0000000-0000-0000-0000-000000000001')$$, 'forbidden', 'VIS6 a company cannot read the review summary');
COMMIT;
RESET ROLE;
