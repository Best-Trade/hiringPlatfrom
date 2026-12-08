-- =====================================================================
-- Phase 3, migration 018: a job is published only by an admin's review; closing a job answers its open applications.
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/job_review_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test (OpenAPI: submitJobForReview, reviewJob, closeJob; DEVELOPER-HANDOFF section 13):
--   * The company writes drafts and sends them to review; it never publishes, hides or reopens a job by itself.
--   * An active admin publishes a job in review, or returns it to the company with a reason the company can read.
--   * Closing a job (owner or recruiter) answers every application nobody has decided on yet with job_closed.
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
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified'),
 ('c0000000-0000-0000-0000-000000000003','Company C','pending_verification','not_submitted');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('a1000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Manager A','ma@a.test','dept_manager'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner'),
 ('c1000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000003','Owner C','oc@c.test','company_owner');
INSERT INTO admin_users(id,full_name,email,status) VALUES
 ('ad000000-0000-0000-0000-000000000001','Admin One','admin1@x.test','active'),
 ('ad000000-0000-0000-0000-000000000002','Admin Off','admin2@x.test','disabled');

INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','rv-1','social_media','Draft','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','draft',NULL,'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','rv-2','social_media','Published 2','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','rv-3','social_media','In review','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','pending_review',NULL,'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','rv-4','social_media','Published 4','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000005','a0000000-0000-0000-0000-000000000001','rv-5','social_media','Published 5','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000006','a0000000-0000-0000-0000-000000000001','rv-6','social_media','Closed 6','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','closed',now(),'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000007','a0000000-0000-0000-0000-000000000001','rv-7','social_media','In review 7','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','pending_review',NULL,'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000008','a0000000-0000-0000-0000-000000000001','rv-8','social_media','Draft 8','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','draft',NULL,'a1000000-0000-0000-0000-000000000001'),
 ('b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','rv-b1','social_media','B published','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'b1000000-0000-0000-0000-000000000001'),
 ('c2000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000003','rv-c1','social_media','C in review','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','pending_review',NULL,'c1000000-0000-0000-0000-000000000001');

INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000011','Cand 1','+201400000011',now()),
 ('c0000000-0000-0000-0000-000000000012','Cand 2','+201400000012',now()),
 ('c0000000-0000-0000-0000-000000000013','Cand 3','+201400000013',now()),
 ('c0000000-0000-0000-0000-000000000014','Cand 4','+201400000014',now()),
 ('c0000000-0000-0000-0000-000000000015','Cand 5','+201400000015',now());
INSERT INTO consent_texts(purpose,version,body_ar) VALUES ('application_processing','v1','نص الموافقة');
INSERT INTO consents(candidate_id,purpose,text_version) SELECT id,'application_processing','v1' FROM candidates;
-- Job 4 (company A) has five applications in five states; job B1 has one.
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000011','a2000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','cv','submitted','search',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000012','a2000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','cv','under_review','search',now()),
 ('a4000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000013','a2000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','cv','shortlisted','search',now()),
 ('a4000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-000000000014','a2000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','cv','withdrawn','search',now()),
 ('a4000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-000000000015','a2000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','cv','voice_requested','search',now()),
 ('b4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000011','b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','cv','submitted','search',now());

SET ROLE tester;

-- ============ Part RV: the company cannot publish ============
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001','rv-x','social_media','X','...','Cairo','full_time','onsite','{0}',8000,9000,'net','published',now(),'a1000000-0000-0000-0000-000000000002')$$,
  'job_review_required', 'RV1 the company cannot create a job already published');
SELECT app.expect_error($$INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001','rv-y','social_media','Y','...','Cairo','full_time','onsite','{0}',8000,9000,'net','pending_review','a1000000-0000-0000-0000-000000000002')$$,
  'job_status_change_not_allowed', 'RV2 a new job starts as a draft, whatever the company asks for');
SELECT app.expect_error($$UPDATE app.jobs SET status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000001'$$,
  'job_review_required', 'RV3 the company cannot publish a draft');
SELECT app.expect_error($$UPDATE app.jobs SET status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000003'$$,
  'job_review_required', 'RV4 the company cannot approve its own job in review');
SELECT app.expect_error($$UPDATE app.jobs SET status='hidden' WHERE id='a2000000-0000-0000-0000-000000000002'$$,
  'job_status_change_not_allowed', 'RV5 the company cannot hide a job');
SELECT app.expect_error($$UPDATE app.jobs SET status='paused' WHERE id='a2000000-0000-0000-0000-000000000002'$$,
  'job_status_change_not_allowed', 'RV6 the company cannot pause a job');
SELECT app.expect_error($$UPDATE app.jobs SET status='draft' WHERE id='a2000000-0000-0000-0000-000000000006'$$,
  'job_status_change_not_allowed', 'RV7 a closed job stays closed');
UPDATE app.jobs SET status='pending_review' WHERE id='a2000000-0000-0000-0000-000000000001';
UPDATE app.jobs SET status='pending_review' WHERE id='a2000000-0000-0000-0000-000000000005';
UPDATE app.jobs SET title='Renamed' WHERE id='a2000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 'pending_review' THEN RAISE EXCEPTION 'RV8 FAIL draft not sent to review'; END IF;
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000005') <> 'pending_review' THEN RAISE EXCEPTION 'RV8 FAIL published job not returned to review'; END IF;
  IF (SELECT title FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000002') <> 'Renamed' THEN RAISE EXCEPTION 'RV8 FAIL edit lost'; END IF;
  RAISE NOTICE 'PASS RV8 the company sends a draft to review, takes a published job back to review, and edits fields as before';
END $$;
COMMIT;

-- ============ Part REV: the admin decides ============
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.review_job('a2000000-0000-0000-0000-000000000003','publish',NULL,NULL)$$,
  'forbidden', 'REV1 a company owner cannot review a job');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.review_job('a2000000-0000-0000-0000-000000000003','publish',NULL,NULL)$$,
  'forbidden', 'REV2 a disabled admin cannot review a job');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.review_job('a2000000-0000-0000-0000-000000000003','maybe',NULL,NULL)$$,
  'invalid_decision', 'REV3 the decision is publish or return_to_company');
SELECT app.expect_error($$SELECT app.review_job('a2000000-0000-0000-0000-000000000008','publish',NULL,NULL)$$,
  'job_not_pending_review', 'REV4 only a job in review can be decided');
SELECT app.expect_error($$SELECT app.review_job('a2000000-0000-0000-0000-000000000099','publish',NULL,NULL)$$,
  'job_not_found', 'REV5 an unknown job is not found');
SELECT app.expect_error($$SELECT app.review_job('c2000000-0000-0000-0000-000000000001','publish',NULL,NULL)$$,
  'company_not_verified', 'REV6 the usual publish rules still apply: an unverified company is not published');
SELECT app.expect_error($$SELECT app.review_job('a2000000-0000-0000-0000-000000000003','return_to_company',NULL,'please fix')$$,
  'reason_required', 'REV7 returning a job needs a reason code');
SELECT app.review_job('a2000000-0000-0000-0000-000000000003','publish',NULL,NULL);
SELECT app.review_job('a2000000-0000-0000-0000-000000000007','return_to_company','discriminatory_requirement','Remove the age limit from requirement 2');
DO $$ BEGIN
  IF (SELECT status::text FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000003') <> 'published' THEN RAISE EXCEPTION 'REV8 FAIL not published'; END IF;
  IF (SELECT published_at FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000003') IS NULL THEN RAISE EXCEPTION 'REV8 FAIL published_at empty'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.public_job_list() WHERE id='a2000000-0000-0000-0000-000000000003') THEN RAISE EXCEPTION 'REV8 FAIL not in the public list'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.job_reviews WHERE job_id='a2000000-0000-0000-0000-000000000003' AND decision='publish' AND decided_by='ad000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'REV8 FAIL no review row'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action='job.review' AND entity_id='a2000000-0000-0000-0000-000000000003' AND actor_kind='admin' AND reason='publish') THEN RAISE EXCEPTION 'REV8 FAIL not audited'; END IF;
  RAISE NOTICE 'PASS REV8 the admin publishes a job in review; it is public, recorded and audited';
  IF (SELECT status::text FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000007') <> 'draft' THEN RAISE EXCEPTION 'REV9 FAIL not returned'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.job_reviews WHERE job_id='a2000000-0000-0000-0000-000000000007' AND decision='return_to_company' AND reason_code='discriminatory_requirement' AND note LIKE 'Remove the age%') THEN RAISE EXCEPTION 'REV9 FAIL return not recorded'; END IF;
  RAISE NOTICE 'PASS REV9 the admin returns a job to the company with a reason code and a note';
END $$;
SELECT app.expect_error($$SELECT app.review_job('a2000000-0000-0000-0000-000000000003','publish',NULL,NULL)$$,
  'job_not_pending_review', 'REV10 a decided job cannot be decided again');
COMMIT;

-- the company reads the reason; another company and a direct write get nothing
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.job_reviews WHERE job_id='a2000000-0000-0000-0000-000000000007') <> 1 THEN RAISE EXCEPTION 'REV11 FAIL company cannot read its review'; END IF;
  RAISE NOTICE 'PASS REV11 the company reads the review of its own job';
END $$;
SELECT app.expect_error($$INSERT INTO app.job_reviews(job_id,company_id,decided_by,decision) VALUES ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','ad000000-0000-0000-0000-000000000001','publish')$$,
  'permission denied', 'REV12 the company cannot write a review');
SELECT app.expect_error($$UPDATE app.job_reviews SET decision='publish'$$, 'permission denied', 'REV13 a review cannot be changed');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.job_reviews) <> 0 THEN RAISE EXCEPTION 'REV14 FAIL another company sees reviews'; END IF;
  RAISE NOTICE 'PASS REV14 another company sees no review';
END $$;
COMMIT;

-- ============ Part CLS: closing a job ============
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT app.close_job('a2000000-0000-0000-0000-000000000004')$$, 'forbidden', 'CLS1 a department manager cannot close a job');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.close_job('a2000000-0000-0000-0000-000000000004')$$, 'job_not_found', 'CLS2 another company cannot close the job (it looks like it does not exist)');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.close_job('a2000000-0000-0000-0000-000000000006')$$, 'job_not_closable', 'CLS3 a closed job cannot be closed again');
DO $$ DECLARE n int; BEGIN
  n := app.close_job('a2000000-0000-0000-0000-000000000004');
  IF n <> 3 THEN RAISE EXCEPTION 'CLS4 FAIL expected 3 answered applications, got %', n; END IF;
  IF (SELECT status::text FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000004') <> 'closed' OR (SELECT closed_at FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000004') IS NULL
    THEN RAISE EXCEPTION 'CLS4 FAIL job not closed'; END IF;
  RAISE NOTICE 'PASS CLS4 closing sets the status and the time, and reports how many applications it answered';
  IF (SELECT array_agg(status::text ORDER BY id) FROM app.applications WHERE job_id='a2000000-0000-0000-0000-000000000004')
     IS DISTINCT FROM ARRAY['job_closed','job_closed','shortlisted','withdrawn','job_closed'] THEN RAISE EXCEPTION 'CLS5 FAIL statuses %', (SELECT array_agg(status::text ORDER BY id) FROM app.applications WHERE job_id='a2000000-0000-0000-0000-000000000004'); END IF;
  IF (SELECT count(*) FROM app.applications WHERE job_id='a2000000-0000-0000-0000-000000000004' AND status='job_closed' AND final_response_at IS NOT NULL) <> 3 THEN RAISE EXCEPTION 'CLS5 FAIL final_response_at'; END IF;
  RAISE NOTICE 'PASS CLS5 applications nobody had decided on get job_closed; shortlisted and withdrawn ones are left alone';
  IF (SELECT count(*) FROM app.application_status_history WHERE application_id::text LIKE 'a4000000%' AND to_status='job_closed' AND changed_by_kind='system') <> 3 THEN RAISE EXCEPTION 'CLS6 FAIL history'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action='job.close' AND entity_id='a2000000-0000-0000-0000-000000000004' AND actor_kind='staff' AND actor_id='a1000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'CLS6 FAIL not audited'; END IF;
  RAISE NOTICE 'PASS CLS6 each answer is written to the status history as a system change, and the close is audited';
END $$;
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status::text FROM app.applications WHERE id='b4000000-0000-0000-0000-000000000001') <> 'submitted' THEN RAISE EXCEPTION 'CLS7 FAIL another company application touched'; END IF;
  RAISE NOTICE 'PASS CLS7 applications of other jobs are untouched';
END $$;
