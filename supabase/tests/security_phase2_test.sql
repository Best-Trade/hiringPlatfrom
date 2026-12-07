-- =====================================================================
-- Phase 2 security suite (item 7): tenant isolation, permissions, consents, and the audit log cannot be changed.
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/security_phase2_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS. A failure here is critical: stop and report.
--
-- Parts:
--   CAT  catalog rules that hold for every object, so a new table or function cannot slip past them
--   ISO  company A and company B never see or touch each other's Phase 2 data (migrations 011 to 016)
--   PRM  who may call what: roles inside a company, admins, candidates, the cron role
--   CON  the consent record on an application
--   AUD  the audit log is append-only for every role and every actor, the table owner included (migration 017)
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
-- RLS hides rows without an error: the statement must touch exactly this many rows
CREATE OR REPLACE FUNCTION app.expect_rows(p_sql text, p_rows bigint, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> p_rows THEN RAISE EXCEPTION '% FAIL: % rows, expected %', p_label, n, p_rows; END IF;
  RAISE NOTICE 'PASS %', p_label;
END $$;
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text), app.expect_rows(text,bigint,text) TO app_user, app_jobs;

-- ============ Part CAT: catalog rules ============
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'app' AND p.prosecdef AND has_function_privilege('public', p.oid, 'EXECUTE');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'CAT1 FAIL PUBLIC may execute: %', bad; END IF;
  RAISE NOTICE 'PASS CAT1 no SECURITY DEFINER function is executable by PUBLIC';

  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'app' AND p.prosecdef
    AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'CAT2 FAIL no pinned search_path: %', bad; END IF;
  RAISE NOTICE 'PASS CAT2 every SECURITY DEFINER function pins its search_path';

  -- tables without row-level security must be read-only lists for every API role
  SELECT string_agg(c.relname || ':' || r || ':' || pr, ', ') INTO bad
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
       unnest(ARRAY['app_user', 'app_jobs']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) pr
  WHERE n.nspname = 'app' AND c.relkind = 'r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
    AND has_table_privilege(r, c.oid, pr);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'CAT3 FAIL writable table without forced RLS: %', bad; END IF;
  RAISE NOTICE 'PASS CAT3 every table without forced row-level security is read-only for the API and cron roles';

  SELECT string_agg(t || ':' || r || ':' || pr, ', ') INTO bad
  FROM unnest(ARRAY['app.staff_credentials', 'app.admin_credentials', 'app.staff_admin_refresh_tokens', 'app.application_idempotency',
                    'app.refresh_tokens', 'app.otp_challenges']) t,
       unnest(ARRAY['app_user', 'app_jobs']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) pr
  WHERE to_regclass(t) IS NOT NULL AND has_table_privilege(r, t, pr);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'CAT4 FAIL secret table reachable: %', bad; END IF;
  RAISE NOTICE 'PASS CAT4 password hashes, TOTP secrets, refresh tokens, OTP challenges and idempotency keys are closed to the API and cron roles';

  SELECT string_agg(c.attname, ', ') INTO bad FROM pg_attribute c
  WHERE c.attrelid = 'app.interview_absences'::regclass AND c.attnum > 0 AND NOT c.attisdropped
    AND c.attname LIKE '%token%' AND has_column_privilege('app_user', c.attrelid, c.attname, 'SELECT');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'CAT5 FAIL reply token readable: %', bad; END IF;
  RAISE NOTICE 'PASS CAT5 the absence reply token hash is not readable by the API role';

  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'app' AND p.prosecdef AND has_function_privilege('app_user', p.oid, 'EXECUTE')
    AND p.proname ~ '^(purge_|close_expired_|require_admin$|enforce_subscription_states$|escalate_overdue_reports$)';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'CAT6 FAIL API role may run cron or guard functions: %', bad; END IF;
  RAISE NOTICE 'PASS CAT6 the API role cannot run the cron jobs or call require_admin directly';

  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'app' AND p.prosecdef AND has_function_privilege('app_jobs', p.oid, 'EXECUTE')
    AND p.proname ~ '(login|refresh|decide_|request_|submit_|mark_|respond_)';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'CAT7 FAIL cron role may act as a user: %', bad; END IF;
  RAISE NOTICE 'PASS CAT7 the cron role cannot log in, refresh, submit, decide or mark anything';
END $$;

-- ---------- seed (as owner) ----------
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO admin_users(id,full_name,email,status) VALUES
 ('ad000000-0000-0000-0000-000000000001','Admin One','admin1@x.test','active'),
 ('ad000000-0000-0000-0000-000000000002','Admin Off','admin2@x.test','disabled');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Cand One','+201600000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Cand Two','+201600000002',now());
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','sec-a','social_media','Job A','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','sec-b','social_media','Job B','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'b1000000-0000-0000-0000-000000000001');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,salary_at_interview,status,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','sec-a2','social_media','At interview A','...','Cairo','full_time','onsite','{0,1,2,3,4}',NULL,NULL,'net',true,'draft','a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','sec-a3','social_media','At interview A2','...','Cairo','full_time','onsite','{0,1,2,3,4}',NULL,NULL,'net',true,'draft','a1000000-0000-0000-0000-000000000001'),
 ('b2000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000002','sec-b2','social_media','At interview B','...','Cairo','full_time','onsite','{0,1,2,3,4}',NULL,NULL,'net',true,'draft','b1000000-0000-0000-0000-000000000001');
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص الموافقة', now() - interval '10 days');
INSERT INTO privacy_policy_versions(version,published_at) VALUES ('p1', now() - interval '10 days');
INSERT INTO consents(candidate_id,purpose,text_version) VALUES
 ('c0000000-0000-0000-0000-000000000001','application_processing','v1'),
 ('c0000000-0000-0000-0000-000000000002','application_processing','v1');
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at,consent_text_version,privacy_policy_version,consent_accepted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','shortlisted','search',now(),'v1','p1',now()),
 ('b4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000002','b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','cv','shortlisted','search',now(),'v1','p1',now());
INSERT INTO interviews(id,application_id,company_id,proposed_slots,scheduled_slot,status,link_token_hash,link_expires_at,created_by) VALUES
 ('a5000000-0000-0000-0000-000000000001','a4000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001',
  ARRAY[tstzrange(now() - interval '2 hours', now() - interval '1 hour')], tstzrange(now() - interval '2 hours', now() - interval '1 hour'),
  'confirmed', digest('sec-tok-a', 'sha256'), now() + interval '1 day', 'a1000000-0000-0000-0000-000000000002'),
 ('a5000000-0000-0000-0000-000000000002','a4000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001',
  ARRAY[tstzrange(now() - interval '3 hours', now() - interval '2 hours')], tstzrange(now() - interval '3 hours', now() - interval '2 hours'),
  'confirmed', digest('sec-tok-a2', 'sha256'), now() + interval '1 day', 'a1000000-0000-0000-0000-000000000002'),
 ('b5000000-0000-0000-0000-000000000001','b4000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002',
  ARRAY[tstzrange(now() - interval '2 hours', now() - interval '1 hour')], tstzrange(now() - interval '2 hours', now() - interval '1 hour'),
  'confirmed', digest('sec-tok-b', 'sha256'), now() + interval '1 day', 'b1000000-0000-0000-0000-000000000001');

-- Company A's Phase 2 records, made through the real functions
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000002', 'The salary depends on experience');
SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000001', false, digest('sec-reply-a', 'sha256'));
COMMIT;
RESET ROLE;

-- ============ Part ISO: company B sees and touches nothing of company A ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.salary_exception_requests$$, 0, 'ISO1 company B sees none of company A''s salary exception requests');
SELECT app.expect_rows($$SELECT 1 FROM app.interview_absences$$, 0, 'ISO2 company B sees none of company A''s absence records');
SELECT app.expect_rows($$SELECT 1 FROM app.applications WHERE company_id = 'a0000000-0000-0000-0000-000000000001'$$, 0, 'ISO3 company B sees none of company A''s applications or their consent records');
SELECT app.expect_rows($$SELECT 1 FROM app.audit_log WHERE company_id = 'a0000000-0000-0000-0000-000000000001'$$, 0, 'ISO4 company B sees none of company A''s audit entries');
SELECT app.expect_rows($$SELECT 1 FROM app.interviews WHERE company_id = 'a0000000-0000-0000-0000-000000000001'$$, 0, 'ISO5 company B sees none of company A''s interviews');
SELECT app.expect_error($$SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000003', 'The salary depends on experience')$$,
  'job_not_found', 'ISO6 company B cannot ask for an exception on company A''s job (answered as not found)');
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000002', false, digest('x', 'sha256'))$$,
  'interview_not_found', 'ISO7 company B cannot mark attendance on company A''s interview (answered as not found)');
SELECT app.expect_error($$INSERT INTO app.salary_exception_requests(job_id, company_id, requested_by, reason)
  VALUES ('a2000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'forged request into A')$$,
  'permission denied', 'ISO8 company B cannot write a request into company A directly');
SELECT app.expect_rows($$UPDATE app.applications SET status = 'rejected' WHERE company_id = 'a0000000-0000-0000-0000-000000000001'$$, 0, 'ISO9 company B cannot change company A''s applications');
SELECT app.expect_rows($$UPDATE app.jobs SET title = 'hijacked' WHERE company_id = 'a0000000-0000-0000-0000-000000000001'$$, 0, 'ISO10 company B cannot change company A''s jobs');
COMMIT;

-- and company A, with its own context, sees its records (the hidden rows above are hidden, not missing)
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.salary_exception_requests$$, 1, 'ISO11 company A sees its own salary exception request');
SELECT app.expect_rows($$SELECT 1 FROM app.interview_absences$$, 1, 'ISO12 company A sees its own absence record');
SELECT app.expect_rows($$SELECT 1 FROM app.salary_exception_requests WHERE company_id = 'b0000000-0000-0000-0000-000000000002'$$, 0, 'ISO13 and none of company B''s');
COMMIT;

-- candidates: one candidate never sees another's applications, consents or idempotency outcomes
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$SELECT 1 FROM app.applications WHERE candidate_id = 'c0000000-0000-0000-0000-000000000001'$$, 0, 'ISO14 candidate 2 sees none of candidate 1''s applications');
SELECT app.expect_rows($$SELECT 1 FROM app.consents WHERE candidate_id = 'c0000000-0000-0000-0000-000000000001'$$, 0, 'ISO15 candidate 2 sees none of candidate 1''s consents');
SELECT app.expect_rows($$SELECT 1 FROM app.interview_absences$$, 0, 'ISO16 candidate 2 sees none of candidate 1''s absences');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.submit_application('shared-key-0001', encode(digest('one', 'sha256'), 'hex'), 'b2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  IF r.outcome <> 'created' THEN RAISE EXCEPTION 'ISO17 setup FAIL %', r.outcome; END IF;
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000002';
DO $$ DECLARE r record; BEGIN
  -- the same key from another candidate is that candidate's own key: no replay of candidate 1's answer, no error that leaks it
  SELECT * INTO r FROM app.submit_application('shared-key-0001', encode(digest('two', 'sha256'), 'hex'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  IF r.outcome <> 'created' OR r.replayed THEN RAISE EXCEPTION 'ISO17 FAIL outcome % replayed %', r.outcome, r.replayed; END IF;
  IF (SELECT candidate_id FROM app.applications WHERE id = r.application_id) <> 'c0000000-0000-0000-0000-000000000002' THEN RAISE EXCEPTION 'ISO17 FAIL owner'; END IF;
  RAISE NOTICE 'PASS ISO17 idempotency keys are per candidate: one candidate''s key never returns another''s application';
END $$;
COMMIT;
RESET ROLE;

-- ============ Part PRM: permissions ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT id FROM app.salary_exception_requests LIMIT 1), 'approved', 'approving my own company')$$,
  'forbidden', 'PRM1 company staff cannot decide a salary exception, even their own company''s');
SELECT app.expect_error($$UPDATE app.jobs SET status = 'published', published_at = now() WHERE id = 'a2000000-0000-0000-0000-000000000002'$$,
  'salary_exception', 'PRM2 company staff cannot publish a job waiting for the salary decision');
SELECT app.expect_error($$UPDATE app.interviews SET attendance_marked_at = now() WHERE id = 'a5000000-0000-0000-0000-000000000002'$$,
  'attendance_via_function', 'PRM3 attendance is written only through the function');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.mark_interview_attendance('a5000000-0000-0000-0000-000000000002', true, NULL)$$, 'forbidden', 'PRM4 a candidate cannot mark attendance');
SELECT app.expect_error($$SELECT app.request_salary_exception('a2000000-0000-0000-0000-000000000003', 'The salary depends on experience')$$, 'forbidden', 'PRM5 a candidate cannot ask for a salary exception');
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT gen_random_uuid()), 'approved', 'candidate pretending')$$, 'forbidden', 'PRM6 a candidate cannot decide a salary exception');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT gen_random_uuid()), 'approved', 'disabled admin trying')$$, 'forbidden', 'PRM7 a disabled admin is not an admin');
SELECT app.expect_rows($$SELECT 1 FROM app.salary_exception_requests$$, 0, 'PRM8 a disabled admin sees no company''s data');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad00dead-0000-0000-0000-000000000009';
SELECT app.expect_error($$SELECT app.decide_salary_exception((SELECT gen_random_uuid()), 'approved', 'made-up admin trying')$$, 'forbidden', 'PRM9 an admin id with no admin account is not an admin');
SELECT app.expect_rows($$SELECT 1 FROM app.audit_log$$, 0, 'PRM10 a made-up admin reads no audit entries');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.salary_exception_requests$$, 1, 'PRM11 an active admin sees the review queue');
SELECT app.expect_error($$SELECT * FROM app.admin_credentials$$, 'permission denied', 'PRM12 not even an admin reads password hashes or TOTP secrets through the API role');
SELECT app.expect_error($$SELECT * FROM app.staff_admin_refresh_tokens$$, 'permission denied', 'PRM13 nor the refresh tokens');
COMMIT;
BEGIN;
SELECT app.expect_error($$SELECT * FROM app.staff_credentials$$, 'permission denied', 'PRM14 without a context nothing of the credentials is readable');
SELECT app.expect_rows($$SELECT 1 FROM app.salary_exception_requests$$, 0, 'PRM15 without a context no Phase 2 rows are visible');
COMMIT;
RESET ROLE;

SET ROLE app_jobs;
SELECT app.expect_error($$SELECT * FROM app.salary_exception_requests$$, 'permission denied', 'PRM16 the cron role reads no company tables directly');
SELECT app.expect_error($$SELECT app.staff_login_lookup('oa@a.test')$$, 'permission denied', 'PRM17 the cron role cannot look up logins');
RESET ROLE;

-- ============ Part CON: the consent record ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN
    UPDATE app.applications SET consent_text_version = NULL, privacy_policy_version = NULL WHERE id = 'a4000000-0000-0000-0000-000000000001';
  EXCEPTION WHEN others THEN NULL; END;
  IF (SELECT consent_text_version FROM app.applications WHERE id = 'a4000000-0000-0000-0000-000000000001') IS DISTINCT FROM 'v1' THEN
    RAISE EXCEPTION 'CON1 FAIL the company changed the consent record'; END IF;
  RAISE NOTICE 'PASS CON1 the company cannot change or erase the consent record of an application';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.applications SET consent_accepted_at = now() - interval '1 year' WHERE id = 'a4000000-0000-0000-0000-000000000001'$$,
  'application_change_not_allowed', 'CON2 the candidate cannot rewrite when they accepted');
DO $$ DECLARE r record; BEGIN
  BEGIN
    SELECT * INTO r FROM app.submit_application('no-consent-0001', encode(digest('nc', 'sha256'), 'hex'), 'a2000000-0000-0000-0000-000000000001', NULL, NULL);
    IF r.outcome = 'created' THEN RAISE EXCEPTION 'CON3 FAIL applied without consent'; END IF;
  EXCEPTION WHEN others THEN
    IF SQLERRM LIKE 'CON3 FAIL%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS CON3 no application is submitted without the consent text and policy versions';
END $$;
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.applications WHERE status <> 'draft' AND submitted_at > now() - interval '1 minute'
             AND (consent_text_version IS NULL OR privacy_policy_version IS NULL)) THEN
    RAISE EXCEPTION 'CON4 FAIL a submitted application has no consent record'; END IF;
  RAISE NOTICE 'PASS CON4 every application submitted in this run carries its consent text and policy versions';
END $$;

-- ============ Part AUD: the audit log cannot be changed ============
-- by the API role, under every actor type and with no context
SET ROLE tester;
DO $$
DECLARE ctx text[]; stmt text; label text; i int := 0;
BEGIN
  FOREACH ctx SLICE 1 IN ARRAY ARRAY[
      ARRAY['', '', '', ''],
      ARRAY['candidate', '', 'c0000000-0000-0000-0000-000000000001', ''],
      ARRAY['staff', 'a0000000-0000-0000-0000-000000000001', '', 'a1000000-0000-0000-0000-000000000001'],
      ARRAY['admin', '', '', 'ad000000-0000-0000-0000-000000000001'],
      ARRAY['system', '', '', '']] LOOP
    PERFORM set_config('app.actor_kind', ctx[1], true), set_config('app.company_id', ctx[2], true),
            set_config('app.candidate_id', ctx[3], true), set_config('app.user_id', ctx[4], true);
    FOREACH stmt IN ARRAY ARRAY['UPDATE app.audit_log SET action = ''x''', 'DELETE FROM app.audit_log', 'TRUNCATE app.audit_log'] LOOP
      i := i + 1;
      label := format('AUD1.%s %s as %s', i, split_part(stmt, ' ', 1), coalesce(nullif(ctx[1], ''), 'no context'));
      PERFORM app.expect_error(stmt, 'permission denied', label);
    END LOOP;
  END LOOP;
END $$;
RESET ROLE;

-- by the cron role
SET ROLE app_jobs;
SELECT app.expect_error($$UPDATE app.audit_log SET action = 'x'$$, 'permission denied', 'AUD2a the cron role cannot update the audit log');
SELECT app.expect_error($$DELETE FROM app.audit_log$$, 'permission denied', 'AUD2b the cron role cannot delete from the audit log');
SELECT app.expect_error($$TRUNCATE app.audit_log$$, 'permission denied', 'AUD2c the cron role cannot truncate the audit log');
RESET ROLE;

-- no function, whoever owns it, changes or removes audit entries
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'app' AND p.proname NOT IN ('audit_log_append_only')
    AND p.prosrc ~* '(update\s+(only\s+)?(app\.)?audit_log|delete\s+from\s+(only\s+)?(app\.)?audit_log|truncate\s+(table\s+)?(only\s+)?(app\.)?audit_log)';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'AUD3 FAIL functions that change the audit log: %', bad; END IF;
  RAISE NOTICE 'PASS AUD3 no function in the app schema updates, deletes or truncates audit entries';
END $$;

-- and not even the table owner (a SECURITY DEFINER function runs as the owner): the guard trigger refuses it (migration 017)
SELECT app.expect_error($$UPDATE app.audit_log SET action = 'x'$$, 'audit_log_append_only', 'AUD4a the table owner cannot update an audit entry');
SELECT app.expect_error($$DELETE FROM app.audit_log$$, 'audit_log_append_only', 'AUD4b the table owner cannot delete an audit entry');
SELECT app.expect_error($$TRUNCATE app.audit_log$$, 'audit_log_append_only', 'AUD4c the table owner cannot truncate the audit log');
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM app.audit_log;
  INSERT INTO app.audit_log(actor_kind, action, entity_type) VALUES ('system', 'security.test', 'audit_log');
  IF (SELECT count(*) FROM app.audit_log) <> n + 1 THEN RAISE EXCEPTION 'AUD5 FAIL insert blocked'; END IF;
  IF n < 2 THEN RAISE EXCEPTION 'AUD5 FAIL the Phase 2 actions above were not audited (% rows)', n; END IF;
  RAISE NOTICE 'PASS AUD5 adding entries still works, and the Phase 2 actions above were audited (% entries)', n;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'app.audit_log'::regclass AND tgname = 'audit_log_no_truncate' AND tgenabled = 'A')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'app.audit_log'::regclass AND tgname = 'audit_log_no_change' AND tgenabled = 'A') THEN
    RAISE EXCEPTION 'AUD6 FAIL the guard triggers are missing or not always enabled'; END IF;
  RAISE NOTICE 'PASS AUD6 the guard triggers are enabled ALWAYS, so session_replication_role=replica does not skip them';
END $$;
