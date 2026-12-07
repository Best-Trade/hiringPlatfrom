-- =====================================================================
-- Phase 2, migration 014: consent text and privacy-policy version stored on every application (C9 / MA-2, v5 rules).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/consent_per_application_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * When a candidate sends an application, it records the version of the processing-consent text they accepted, the
--     privacy-policy version, and when. Both must be the versions in force; a missing or old version rejects that item alone.
--   * Once sent, the record cannot be changed by anyone through the application.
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
CREATE OR REPLACE FUNCTION app.h(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(digest(p, 'sha256'), 'hex') $$;
GRANT EXECUTE ON FUNCTION app.h(text) TO app_user;

-- ---------- seed (as owner) ----------
INSERT INTO companies(id,name,status,verification) VALUES ('a0000000-0000-0000-0000-000000000001','Company A','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('c0000000-0000-0000-0000-000000000001','Consent Cand','+201500000001',now());
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
SELECT ('a2000000-0000-0000-0000-00000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', 'cpa-' || n, 'social_media', 'Job ' || n, '...', 'Cairo',
       'full_time', 'onsite', '{0,1,2,3,4}', 8000, 12000, 'net', 'published', now(), 'a1000000-0000-0000-0000-000000000001'
FROM generate_series(1, 5) n;
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES
 ('application_processing','v1','النص القديم', now() - interval '30 days'),
 ('application_processing','v2','النص الحالي', now() - interval '1 day'),
 ('application_processing','v3','نص لسه ماتنشرش', now() + interval '10 days');
INSERT INTO privacy_policy_versions(version,published_at) VALUES ('p1', now() - interval '30 days'), ('p2', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version) VALUES ('c0000000-0000-0000-0000-000000000001','application_processing','v2');
-- a draft saved before choosing anything
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source) VALUES
 ('a4000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000005','a0000000-0000-0000-0000-000000000001','cv','draft','search');

SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF app.current_consent_version('application_processing') <> 'v2' THEN RAISE EXCEPTION 'CPA1 FAIL consent %', app.current_consent_version('application_processing'); END IF;
  IF app.current_privacy_policy_version() <> 'p2' THEN RAISE EXCEPTION 'CPA1 FAIL policy'; END IF;
  RAISE NOTICE 'PASS CPA1 the versions in force are the latest published ones (a future text is not in force yet)';
END $$;
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.submit_application('cpa-key-0001', app.h('1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p2');
  IF r.outcome <> 'rejected' OR r.reason <> 'consent_text_not_current' THEN RAISE EXCEPTION 'CPA2 FAIL %', r; END IF;
  RAISE NOTICE 'PASS CPA2 an old consent text rejects the item';
  SELECT * INTO r FROM app.submit_application('cpa-key-0002', app.h('2'), 'a2000000-0000-0000-0000-000000000001', 'v3', 'p2');
  IF r.outcome <> 'rejected' OR r.reason <> 'consent_text_not_current' THEN RAISE EXCEPTION 'CPA3 FAIL %', r; END IF;
  RAISE NOTICE 'PASS CPA3 a text not published yet rejects the item';
  SELECT * INTO r FROM app.submit_application('cpa-key-0003', app.h('3'), 'a2000000-0000-0000-0000-000000000001', 'v2', 'p1');
  IF r.outcome <> 'rejected' OR r.reason <> 'policy_version_not_current' THEN RAISE EXCEPTION 'CPA4 FAIL %', r; END IF;
  RAISE NOTICE 'PASS CPA4 an old privacy-policy version rejects the item';
  SELECT * INTO r FROM app.submit_application('cpa-key-0004', app.h('4'), 'a2000000-0000-0000-0000-000000000001', NULL, NULL);
  IF r.outcome <> 'rejected' OR r.reason <> 'consent_version_required' THEN RAISE EXCEPTION 'CPA5 FAIL %', r; END IF;
  RAISE NOTICE 'PASS CPA5 a missing version rejects the item';
  IF EXISTS (SELECT 1 FROM app.applications WHERE job_id = 'a2000000-0000-0000-0000-000000000001') OR (SELECT used FROM app.my_application_quota()) <> 0 THEN
    RAISE EXCEPTION 'CPA6 FAIL something was created or charged'; END IF;
  RAISE NOTICE 'PASS CPA6 rejected items create and charge nothing';
  SELECT * INTO r FROM app.submit_application('cpa-key-0005', app.h('5'), 'a2000000-0000-0000-0000-000000000001', 'v2', 'p2');
  IF r.outcome <> 'created' THEN RAISE EXCEPTION 'CPA7 FAIL %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.applications WHERE id = r.application_id AND consent_text_version = 'v2' AND privacy_policy_version = 'p2'
                   AND consent_accepted_at IS NOT NULL) THEN RAISE EXCEPTION 'CPA7 FAIL versions not stored'; END IF;
  RAISE NOTICE 'PASS CPA7 the sent application records the consent text, the policy version and the time';
  SELECT * INTO r FROM app.submit_application('cpa-key-0006', app.h('6'), 'a2000000-0000-0000-0000-000000000005', 'v2', 'p2');
  IF r.outcome <> 'created' OR r.application_id <> 'a4000000-0000-0000-0000-000000000005' THEN RAISE EXCEPTION 'CPA8 FAIL %', r; END IF;
  IF (SELECT consent_text_version FROM app.applications WHERE id = r.application_id) <> 'v2' THEN RAISE EXCEPTION 'CPA8 FAIL draft not stamped'; END IF;
  RAISE NOTICE 'PASS CPA8 sending a saved draft records the versions too';
END $$;
SELECT app.expect_error($$INSERT INTO app.applications(candidate_id,job_id,method,status,application_source,submitted_at)
  VALUES ('c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000002','cv','submitted','search',now())$$,
  'consent_version_required', 'CPA9 a direct submission without the versions is refused');
SELECT app.expect_error($$INSERT INTO app.applications(candidate_id,job_id,method,status,application_source,submitted_at,consent_text_version,privacy_policy_version)
  VALUES ('c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000002','cv','submitted','search',now(),'v1','p2')$$,
  'consent_text_not_current', 'CPA10 a direct submission with an old text is refused');
INSERT INTO app.applications(candidate_id,job_id,method,status,application_source,submitted_at,consent_text_version,privacy_policy_version)
VALUES ('c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000002','cv','submitted','search',now(),'v2','p2');
DO $$ BEGIN
  IF (SELECT consent_accepted_at FROM app.applications WHERE job_id='a2000000-0000-0000-0000-000000000002') IS NULL THEN RAISE EXCEPTION 'CPA11 FAIL time'; END IF;
  RAISE NOTICE 'PASS CPA11 a direct submission with the current versions is stamped with the time by the database';
END $$;
SELECT app.expect_error($$UPDATE app.applications SET consent_text_version = 'v1' WHERE job_id='a2000000-0000-0000-0000-000000000002'$$,
  'application_change_not_allowed', 'CPA12 the candidate cannot rewrite the record after sending');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.applications WHERE consent_text_version = 'v2' AND privacy_policy_version = 'p2') <> 3 THEN RAISE EXCEPTION 'CPA13 FAIL'; END IF;
  RAISE NOTICE 'PASS CPA13 the company sees which text and policy each applicant accepted';
END $$;
SELECT app.expect_error($$UPDATE app.applications SET privacy_policy_version = 'p1' WHERE job_id='a2000000-0000-0000-0000-000000000002'$$,
  'consent_record_immutable', 'CPA14 the company cannot rewrite the record');
SELECT app.expect_error($$UPDATE app.applications SET consent_accepted_at = now() - interval '1 year' WHERE job_id='a2000000-0000-0000-0000-000000000002'$$,
  'consent_record_immutable', 'CPA14b the company cannot change the time');
SELECT app.expect_error($$INSERT INTO app.privacy_policy_versions(version) VALUES ('p9')$$, 'permission denied', 'CPA15 nobody but the owner publishes a policy version');
COMMIT;
RESET ROLE;
