-- =====================================================================
-- Phase 2, migration 011: salary exception (owner decision C8).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/salary_exception_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test (DEVELOPER-HANDOFF section 4, C8):
--   * The salary is mandatory when a job is published.
--   * "Set at the interview" (no salary) is an exception that an admin approves. The company asks for it, the job waits in a new
--     state (salary_exception_pending) in the admin review queue, and only an admin's approval publishes it.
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
INSERT INTO admin_users(id,full_name,email,status) VALUES
 ('ad000000-0000-0000-0000-000000000001','Admin One','admin1@x.test','active'),
 ('ad000000-0000-0000-0000-000000000002','Admin Off','admin2@x.test','disabled');

-- Three drafts of company A: one with a salary, two "set at the interview"
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,show_salary,status,created_by)
VALUES ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','se-1','social_media','With salary','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net',true,'draft','a1000000-0000-0000-0000-000000000001');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,salary_at_interview,status,created_by)
VALUES ('a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','se-2','social_media','At interview 1','...','Cairo','full_time','onsite','{0,1,2,3,4}',NULL,NULL,'net',true,'draft','a1000000-0000-0000-0000-000000000001'),
       ('a2000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','se-3','social_media','At interview 2','...','Cairo','full_time','onsite','{0,1,2,3,4}',NULL,NULL,'net',true,'draft','a1000000-0000-0000-0000-000000000001');

-- ============ Part SAL: the salary is mandatory ============
SELECT app.expect_error($$INSERT INTO jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001','se-x','social_media','No salary','...','Cairo','full_time','onsite','{0}',NULL,NULL,'net','draft','a1000000-0000-0000-0000-000000000001')$$,
  'violates check constraint', 'SAL1 a job without a salary and without the exception flag is refused');
SELECT app.expect_error($$UPDATE jobs SET show_salary = true WHERE id='a2000000-0000-0000-0000-000000000002'$$,
  'violates check constraint', 'SAL2 a job whose salary is set at the interview cannot be marked to show a salary');

SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$UPDATE app.jobs SET status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000001'$$,
  'job_review_required', 'SAL3 the company does not publish by itself (migration 018: only an admin review publishes)');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
UPDATE app.jobs SET status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 'published' THEN RAISE EXCEPTION 'SAL3b FAIL'; END IF;
  RAISE NOTICE 'PASS SAL3b a job with a salary is published by the admin as before';
END $$;
SELECT app.expect_error($$UPDATE app.jobs SET status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000002'$$,
  'salary_exception_required', 'SAL4 a job with the salary set at the interview cannot be published without approval, not even by an admin');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$UPDATE app.jobs SET salary_min=NULL, salary_max=NULL, salary_at_interview=true, show_salary=false WHERE id='a2000000-0000-0000-0000-000000000001'$$,
  'salary_exception_required', 'SAL5 a published job cannot drop its salary without approval');
SELECT app.expect_error($$UPDATE app.jobs SET status='salary_exception_pending' WHERE id='a2000000-0000-0000-0000-000000000002'$$,
  'salary_exception_via_request', 'SAL6 the company cannot put a job in the review state by editing it');
COMMIT;

-- ============ Part REQ: the company asks for the exception ============
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000002','The salary depends on experience')$$,
  'forbidden', 'REQ1 a department manager cannot ask for the exception');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000001','The salary depends on experience')$$,
  'salary_exception_not_needed', 'REQ2 a job that shows a salary does not need the exception');
SELECT app.expect_error($$SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000002','short')$$,
  'reason_too_short', 'REQ3 the company must give a reason');
SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000002','The salary depends on experience');
SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000003','Commission-heavy role, agreed per person');
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000002') <> 'salary_exception_pending' THEN RAISE EXCEPTION 'REQ4 FAIL job not pending'; END IF;
  IF (SELECT count(*) FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000002' AND status='pending') <> 1 THEN RAISE EXCEPTION 'REQ4 FAIL no pending request'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action='salary_exception.request' AND entity_id='a2000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'REQ4 FAIL not audited'; END IF;
  RAISE NOTICE 'PASS REQ4 the request puts the job in the review state, records the request and audits it';
END $$;
SELECT app.expect_error($$SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000002','The salary depends on experience')$$,
  'salary_exception_already_requested', 'REQ5 the same job cannot be sent twice');
SELECT app.expect_error($$UPDATE app.jobs SET status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000002'$$,
  'salary_exception_pending_review', 'REQ6 the company cannot take a job out of review by itself');
SELECT app.expect_error($$INSERT INTO app.salary_exception_requests(job_id,company_id,requested_by,reason) VALUES ('a2000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000002','direct insert attempt')$$,
  'permission denied', 'REQ7 the company cannot write requests directly');
SELECT app.expect_error($$UPDATE app.salary_exception_requests SET status='approved'$$,
  'permission denied', 'REQ8 the company cannot approve its own request');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.public_job_list() WHERE id='a2000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'REQ9 FAIL pending job is public'; END IF;
  RAISE NOTICE 'PASS REQ9 a job waiting for the exception is not in the public list';
END $$;
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT id FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000002'),'approved','Looks fine to the company')$$,
  'forbidden', 'REQ10 the company cannot decide the exception');
COMMIT;

-- company B: sees nothing, can do nothing
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.salary_exception_requests) THEN RAISE EXCEPTION 'REQ11 FAIL company B sees company A requests'; END IF;
  RAISE NOTICE 'PASS REQ11 another company does not see the requests';
END $$;
SELECT app.expect_error($$SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000003','The salary depends on experience')$$,
  'job_not_found', 'REQ12 another company cannot ask for an exception on a job that is not its own');
COMMIT;

-- ============ Part ADM: the admin decides ============
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT id FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000002'),'approved','Reviewed and accepted')$$,
  'forbidden', 'ADM1 a disabled admin cannot decide');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.salary_exception_requests WHERE status='pending') <> 2 THEN RAISE EXCEPTION 'ADM2 FAIL admin queue'; END IF;
  RAISE NOTICE 'PASS ADM2 the admin sees the pending requests (review queue)';
END $$;
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT id FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000003'),'rejected','no')$$,
  'resolution_too_short', 'ADM3 a rejection needs a written reason');
SELECT app.decide_salary_exception((SELECT id FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000002'),'approved','Reviewed and accepted');
SELECT app.decide_salary_exception((SELECT id FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000003'),'rejected','A salary range is expected for this role');
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000002') <> 'published' THEN RAISE EXCEPTION 'ADM4 FAIL approved job not published'; END IF;
  IF (SELECT published_at FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000002') IS NULL THEN RAISE EXCEPTION 'ADM4 FAIL published_at'; END IF;
  IF (SELECT decided_by FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000002') <> 'ad000000-0000-0000-0000-000000000001' THEN RAISE EXCEPTION 'ADM4 FAIL decided_by'; END IF;
  RAISE NOTICE 'PASS ADM4 approval publishes the job and records the admin';
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000003') <> 'draft' THEN RAISE EXCEPTION 'ADM5 FAIL rejected job not back to draft'; END IF;
  IF (SELECT status FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000003') <> 'rejected' THEN RAISE EXCEPTION 'ADM5 FAIL request status'; END IF;
  RAISE NOTICE 'PASS ADM5 rejection returns the job to draft';
  IF (SELECT count(*) FROM app.audit_log WHERE action='salary_exception.decision') <> 2 THEN RAISE EXCEPTION 'ADM6 FAIL decisions not audited'; END IF;
  RAISE NOTICE 'PASS ADM6 both decisions are audited';
END $$;
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT id FROM app.salary_exception_requests WHERE job_id='a2000000-0000-0000-0000-000000000002'),'rejected','Changed my mind about it')$$,
  'already_decided', 'ADM7 a decision is final');
COMMIT;

-- after approval and rejection (pausing and publishing are the admin's since migration 018)
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.public_job_list() WHERE id='a2000000-0000-0000-0000-000000000002' AND salary_min IS NULL) THEN RAISE EXCEPTION 'ADM8 FAIL approved job not public'; END IF;
  RAISE NOTICE 'PASS ADM8 the approved job is public, with no salary shown';
  UPDATE app.jobs SET status='paused' WHERE id='a2000000-0000-0000-0000-000000000002';
  UPDATE app.jobs SET status='published' WHERE id='a2000000-0000-0000-0000-000000000002';
  RAISE NOTICE 'PASS ADM9 the approval stays with the job: pausing and publishing again needs no new request';
END $$;
SELECT app.expect_error($$UPDATE app.jobs SET status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000003'$$,
  'salary_exception_required', 'ADM10 a rejected job still cannot be published without a salary');
UPDATE app.jobs SET salary_min=7000, salary_max=9000, salary_at_interview=false, status='published', published_at=now() WHERE id='a2000000-0000-0000-0000-000000000003';
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000003') <> 'published' THEN RAISE EXCEPTION 'ADM11 FAIL'; END IF;
  RAISE NOTICE 'PASS ADM11 after a rejection a salary is added and the job publishes normally';
END $$;
COMMIT;
RESET ROLE;
