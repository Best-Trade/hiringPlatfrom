-- =====================================================================
-- Phase 3, migration 020: the company's side of applications (docs/phase-3/BATCH-3-APPLICANTS.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/company_applicants_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * only a person (owner or recruiter) moves an application, along the allowed moves; a rejection needs a reason from the list
--   * every move writes one history row and one audit row; final states never move here
--   * opening an application stamps the first view once and audits every view on the candidate
--   * company B never reads or moves company A's applications; a department manager only sees assigned jobs
--   * contact details open only from the shortlist on (migration 006), and every unlock is audited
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
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','ca-a1','social_media','A1','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','ca-a2','social_media','A2','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001');
INSERT INTO staff_job_access(staff_id,job_id,company_id) VALUES ('a1000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Mona Ali','+201700000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Omar Said','+201700000002',now());
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version) VALUES
 ('c0000000-0000-0000-0000-000000000001','application_processing','v1'), ('c0000000-0000-0000-0000-000000000002','application_processing','v1');
-- seeded as the owner (not a candidate submission, so the consent-version check of 014 does not apply)
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','cv','withdrawn','direct',now());

SET ROLE tester;

-- ---------- company B: nothing of A ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.applications) THEN RAISE EXCEPTION 'CA1 FAIL'; END IF;
  RAISE NOTICE 'PASS CA1 company B reads none of company A''s applications';
  IF (SELECT count(*) FROM app.rejection_reasons WHERE active) <> 7 THEN RAISE EXCEPTION 'CA2 FAIL'; END IF;
  RAISE NOTICE 'PASS CA2 every company reads the fixed rejection reasons';
END $$;
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000001','shortlisted')$$, 'application_not_found', 'CA3 company B cannot move A''s application (not found)');
SELECT app.expect_error($$SELECT app.record_application_view('a4000000-0000-0000-0000-000000000001')$$, 'application_not_found', 'CA3b ...or open it');
SELECT app.expect_error($$SELECT * FROM app.unlock_contact('a4000000-0000-0000-0000-000000000001')$$, 'application_not_found', 'CA3c ...or unlock its contact');
SELECT app.expect_error($$INSERT INTO app.rejection_reasons(code,label_ar) VALUES ('mine','x')$$, 'permission denied', 'CA4 nobody adds a rejection reason');
COMMIT;

-- ---------- department manager A: only the assigned job, never moves ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.applications) <> 1 THEN RAISE EXCEPTION 'CA5 FAIL %', (SELECT count(*) FROM app.applications); END IF;
  RAISE NOTICE 'PASS CA5 a department manager sees only the applications of the job assigned to them';
END $$;
SELECT app.expect_error($$SELECT app.record_application_view('a4000000-0000-0000-0000-000000000001')$$, 'application_not_found', 'CA6 a department manager cannot open an application of another job');
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000003','under_review')$$, 'forbidden', 'CA7 a department manager does not move applications');
COMMIT;

-- ---------- recruiter A: moves ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.record_application_view('a4000000-0000-0000-0000-000000000001');
SELECT app.record_application_view('a4000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF (SELECT first_viewed_at FROM app.applications WHERE id = 'a4000000-0000-0000-0000-000000000001') IS NULL THEN RAISE EXCEPTION 'CA8 FAIL'; END IF;
  IF (SELECT count(*) FROM app.audit_log WHERE action = 'candidate.view' AND entity_id = 'c0000000-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'CA8 FAIL audit'; END IF;
  RAISE NOTICE 'PASS CA8 opening an application stamps the first view and audits every view on the candidate';
END $$;
SELECT app.expect_error($$SELECT * FROM app.unlock_contact('a4000000-0000-0000-0000-000000000001')$$, 'contact_locked', 'CA9 contact stays locked before the shortlist');
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000001','rejected')$$, 'reason_required', 'CA10 a rejection needs a reason');
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000001','rejected','i_dont_like_them')$$, 'invalid_reason', 'CA11 the reason comes from the fixed list');
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000001','hired')$$, 'stage_change_not_allowed', 'CA12 hiring is not a stage move');
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000003','under_review')$$, 'stage_change_not_allowed', 'CA13 a withdrawn application never moves');
DO $$ BEGIN
  IF app.change_application_stage('a4000000-0000-0000-0000-000000000001','under_review') <> 'under_review'
     OR app.change_application_stage('a4000000-0000-0000-0000-000000000001','shortlisted', NULL, 'Strong portfolio') <> 'shortlisted'
     OR app.change_application_stage('a4000000-0000-0000-0000-000000000001','shortlisted') <> 'shortlisted' THEN RAISE EXCEPTION 'CA14 FAIL'; END IF;
  RAISE NOTICE 'PASS CA14 submitted -> under review -> shortlisted; the same move again changes nothing';
  IF app.change_application_stage('a4000000-0000-0000-0000-000000000002','rejected','stronger_candidates','We chose others') <> 'rejected' THEN RAISE EXCEPTION 'CA15 FAIL'; END IF;
  RAISE NOTICE 'PASS CA15 a rejection with a listed reason';
  IF (SELECT phone_e164 FROM app.unlock_contact('a4000000-0000-0000-0000-000000000001')) <> '+201700000001' THEN RAISE EXCEPTION 'CA16 FAIL'; END IF;
  RAISE NOTICE 'PASS CA16 contact opens once the candidate is shortlisted';
END $$;
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000002','shortlisted')$$, 'stage_change_not_allowed', 'CA17 a rejected application stays rejected');
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000001','under_review', NULL, repeat('x', 1001))$$, 'note_too_long', 'CA18 a note is at most 1000 characters');
COMMIT;

-- ---------- candidate: cannot move, cannot view as company ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.change_application_stage('a4000000-0000-0000-0000-000000000001','under_review')$$, 'forbidden', 'CA19 a candidate cannot move an application');
SELECT app.expect_error($$SELECT app.record_application_view('a4000000-0000-0000-0000-000000000001')$$, 'forbidden', 'CA19b ...or record a company view');
COMMIT;
RESET ROLE;

-- ---------- as the owner: history and audit ----------
DO $$ BEGIN
  IF (SELECT count(*) FROM app.application_status_history WHERE application_id = 'a4000000-0000-0000-0000-000000000001' AND changed_by_kind = 'staff') <> 2 THEN
    RAISE EXCEPTION 'CA20 FAIL history'; END IF;
  IF (SELECT note FROM app.application_status_history WHERE application_id = 'a4000000-0000-0000-0000-000000000001' AND to_status = 'shortlisted') <> 'Strong portfolio' THEN
    RAISE EXCEPTION 'CA20 FAIL note'; END IF;
  IF (SELECT count(*) FROM app.audit_log WHERE action = 'application.stage') <> 3 THEN RAISE EXCEPTION 'CA20 FAIL audit'; END IF;
  RAISE NOTICE 'PASS CA20 every move writes one history row (with the note) and one audit row; a repeated move writes none';
  IF (SELECT reason_code FROM app.application_status_history WHERE application_id = 'a4000000-0000-0000-0000-000000000002' AND to_status = 'rejected') <> 'stronger_candidates'
     OR (SELECT changed_by FROM app.application_status_history WHERE application_id = 'a4000000-0000-0000-0000-000000000002' AND to_status = 'rejected') <> 'a1000000-0000-0000-0000-000000000002' THEN
    RAISE EXCEPTION 'CA21 FAIL'; END IF;
  RAISE NOTICE 'PASS CA21 a rejection records the person and the reason';
  IF (SELECT count(*) FROM app.audit_log WHERE action = 'contact.unlock' AND entity_id = 'c0000000-0000-0000-0000-000000000001') <> 1 THEN RAISE EXCEPTION 'CA22 FAIL'; END IF;
  RAISE NOTICE 'PASS CA22 the contact unlock is audited on the candidate';
END $$;
