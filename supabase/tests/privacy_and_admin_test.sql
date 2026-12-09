-- =====================================================================
-- Phase 3, migration 026: privacy requests, appeals, admin actions and settings (docs/phase-3/BATCH-10-PRIVACY-AND-ADMIN.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/privacy_and_admin_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * a candidate opens an appeal on their own data or application; it is due in 5 working days (Friday and Saturday off)
--   * the company answers disputes about its own applications; an admin answers any appeal; a closed appeal stays closed
--   * a candidate exports all their data, and asks for deletion once; only a senior admin carries it out; deletion anonymises,
--     withdraws open applications and tells the companies
--   * admin actions take a reason, are logged, and can be undone once by a senior admin; suspending a company needs a second admin
--   * only a senior admin changes settings, within limits, and every change is audited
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
INSERT INTO admin_users(id,full_name,email,role) VALUES
 ('ad000000-0000-0000-0000-000000000001','Admin','admin@p.test','admin'),
 ('ad000000-0000-0000-0000-000000000002','Senior','senior@p.test','senior_admin'),
 ('ad000000-0000-0000-0000-000000000003','Senior 2','senior2@p.test','senior_admin');
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','pa-1','sales','A1','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','pb-1','sales','B1','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'b1000000-0000-0000-0000-000000000001');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at,email,city) VALUES
 ('c0000000-0000-0000-0000-000000000001','Mona Ali','+201800000001',now(),'mona@x.test','Cairo'),
 ('c0000000-0000-0000-0000-000000000002','Omar','+201800000002',now(),NULL,NULL);
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version) SELECT id, 'application_processing', 'v1' FROM candidates;
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','under_review','direct',now()),
 ('b4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now());
INSERT INTO profile_facts(id,candidate_id,fact_type,value,source,status) VALUES
 ('f0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','skill','{"name":"Excel"}','cv','extracted'),
 ('f0000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','skill','{"name":"Word"}','cv','extracted');

-- ---------- working days ----------
DO $$ BEGIN
  -- Thursday 10 Dec 2026 + 5 working days (Fri and Sat off) = Thursday 17 Dec
  IF app.add_working_days('2026-12-10 10:00+02', 5) <> '2026-12-17 10:00+02'::timestamptz THEN RAISE EXCEPTION 'R1 FAIL %', app.add_working_days('2026-12-10 10:00+02', 5); END IF;
  IF app.add_working_days('2026-12-11 10:00+02', 1) <> '2026-12-13 10:00+02'::timestamptz THEN RAISE EXCEPTION 'R1 FAIL friday'; END IF;
  RAISE NOTICE 'PASS R1 working days skip Friday and Saturday';
END $$;

-- ---------- appeals ----------
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.create_appeal('result_dispute', 'a4000000-0000-0000-0000-000000000002', NULL, 'This is not my application at all', NULL)$$, 'application_not_found', 'R2 not on another candidate''s application');
SELECT app.expect_error($$SELECT app.create_appeal('data_correction', NULL, 'f0000000-0000-0000-0000-000000000002', 'Wrong skill listed here', NULL)$$, 'fact_not_found', 'R2b not on another candidate''s fact');
SELECT app.expect_error($$SELECT app.create_appeal('transcription_error', NULL, NULL, 'The transcript is wrong', NULL)$$, 'appeal_kind_not_available', 'R2c voice appeals wait for the voice interview');
SELECT app.expect_error($$SELECT app.create_appeal('result_dispute', 'a4000000-0000-0000-0000-000000000001', NULL, 'short', NULL)$$, 'appeal_body_invalid', 'R2d a reason of 10 characters at least');
DO $$ DECLARE a1 uuid; a2 uuid; BEGIN
  a1 := app.create_appeal('result_dispute', 'a4000000-0000-0000-0000-000000000001', NULL, 'Please look at my experience again', NULL);
  a2 := app.create_appeal('data_correction', NULL, 'f0000000-0000-0000-0000-000000000001', 'It is advanced Excel, see my CV', '{"name":"Excel (advanced)"}');
  IF (SELECT company_id FROM app.appeals WHERE id = a1) <> 'a0000000-0000-0000-0000-000000000001' THEN RAISE EXCEPTION 'R3 FAIL company'; END IF;
  IF (SELECT due_at FROM app.appeals WHERE id = a1) <> app.add_working_days((SELECT created_at FROM app.appeals WHERE id = a1), 5) THEN RAISE EXCEPTION 'R3 FAIL due'; END IF;
  RAISE NOTICE 'PASS R3 a candidate opens appeals on their own application and fact, due in 5 working days';
END $$;
SELECT app.expect_error($$SELECT app.create_appeal('result_dispute', 'a4000000-0000-0000-0000-000000000001', NULL, 'Again the same dispute', NULL)$$, 'appeal_already_open', 'R4 one open appeal of a kind at a time');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.resolve_appeal((SELECT id FROM app.appeals WHERE kind = 'result_dispute' LIMIT 1), 'accepted', 'We had a look again', NULL)$$, 'appeal_not_found', 'R5 another company cannot answer it');
COMMIT;
RESET ROLE;
CREATE TEMP TABLE ids AS SELECT kind::text AS kind, id FROM app.appeals;
GRANT SELECT ON ids TO tester;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.resolve_appeal((SELECT id FROM ids WHERE kind = 'data_correction'), 'accepted', 'Looks right to us', NULL)$$, 'appeal_not_found', 'R6 a company does not answer a data correction (the platform does)');
SELECT app.expect_error($$SELECT app.resolve_appeal((SELECT id FROM ids WHERE kind = 'result_dispute'), 'rejected', 'no', NULL)$$, 'resolution_too_short', 'R6b an answer of 10 characters at least');
DO $$ BEGIN
  PERFORM app.resolve_appeal((SELECT id FROM ids WHERE kind = 'result_dispute'), 'accepted', 'We moved you back to review', NULL);
  IF (SELECT status FROM app.appeals WHERE id = (SELECT id FROM ids WHERE kind = 'result_dispute')) <> 'accepted' THEN RAISE EXCEPTION 'R7 FAIL'; END IF;
  RAISE NOTICE 'PASS R7 the company answers a dispute about its own application';
END $$;
SELECT app.expect_error($$SELECT app.resolve_appeal((SELECT id FROM ids WHERE kind = 'result_dispute'), 'rejected', 'Changed our mind now', NULL)$$, 'appeal_closed', 'R8 a closed appeal stays closed');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  PERFORM app.resolve_appeal((SELECT id FROM ids WHERE kind = 'data_correction'), 'accepted', 'Checked against the CV', NULL);
  IF (SELECT value->>'name' FROM app.profile_facts WHERE id = 'f0000000-0000-0000-0000-000000000001') <> 'Excel (advanced)'
     OR (SELECT status FROM app.profile_facts WHERE id = 'f0000000-0000-0000-0000-000000000001') <> 'candidate_corrected' THEN RAISE EXCEPTION 'R9 FAIL'; END IF;
  IF (SELECT count(*) FROM app.audit_log WHERE action = 'appeal.resolve') <> 2 THEN RAISE EXCEPTION 'R9 FAIL audit'; END IF;
  RAISE NOTICE 'PASS R9 an admin accepts a correction and the fact takes the proposed value; every answer is audited';
END $$;
COMMIT;

-- ---------- data export ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE x jsonb; BEGIN
  x := app.my_data_export();
  IF x->'profile'->>'phone_e164' <> '+201800000001' OR jsonb_array_length(x->'applications') <> 2 OR jsonb_array_length(x->'facts') <> 1
     OR jsonb_array_length(x->'appeals') <> 2 OR jsonb_array_length(x->'consents') < 1 THEN RAISE EXCEPTION 'R10 FAIL %', x; END IF;
  IF x::text LIKE '%+201800000002%' OR x::text LIKE '%Word%' THEN RAISE EXCEPTION 'R10 FAIL another candidate leaked'; END IF;
  RAISE NOTICE 'PASS R10 the export holds all of the candidate''s data and nobody else''s';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.my_data_export()$$, 'forbidden', 'R11 only a candidate exports');
COMMIT;

-- ---------- deletion ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE r1 uuid; r2 uuid; BEGIN
  r1 := app.request_deletion();
  r2 := app.request_deletion();
  IF r1 <> r2 OR (SELECT due_at::date FROM app.deletion_requests WHERE id = r1) <> (now() + interval '30 days')::date THEN RAISE EXCEPTION 'R12 FAIL'; END IF;
  RAISE NOTICE 'PASS R12 one deletion request, due in 30 days';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.execute_deletion((SELECT id FROM app.deletion_requests LIMIT 1))$$, 'senior_admin_required', 'R13 a plain admin does not delete');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000002';
DO $$ DECLARE r jsonb; BEGIN
  r := app.execute_deletion((SELECT id FROM app.deletion_requests LIMIT 1));
  IF (r->>'companies_notified')::int <> 2 THEN RAISE EXCEPTION 'R14 FAIL %', r; END IF;
  RAISE NOTICE 'PASS R14 a senior admin carries out the deletion and both companies are told';
END $$;
SELECT app.expect_error($$SELECT app.execute_deletion((SELECT id FROM app.deletion_requests LIMIT 1))$$, 'deletion_not_open', 'R15 once');
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.candidates WHERE id = 'c0000000-0000-0000-0000-000000000001'
              AND (full_name <> 'Deleted' OR email IS NOT NULL OR city IS NOT NULL OR anonymized_at IS NULL OR phone_e164 = '+201800000001')) THEN
    RAISE EXCEPTION 'R16 FAIL anonymised'; END IF;
  IF EXISTS (SELECT 1 FROM app.profile_facts WHERE candidate_id = 'c0000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'R16 FAIL facts'; END IF;
  IF EXISTS (SELECT 1 FROM app.applications WHERE candidate_id = 'c0000000-0000-0000-0000-000000000001' AND status <> 'withdrawn') THEN RAISE EXCEPTION 'R16 FAIL applications'; END IF;
  IF (SELECT status FROM app.deletion_requests LIMIT 1) <> 'done' THEN RAISE EXCEPTION 'R16 FAIL request'; END IF;
  IF (SELECT count(*) FROM app.notifications WHERE template = 'candidate_deleted') <> 2 THEN RAISE EXCEPTION 'R16 FAIL notifications'; END IF;
  RAISE NOTICE 'PASS R16 the candidate is anonymised, facts gone, open applications withdrawn, companies notified';
END $$;

-- ---------- admin actions ----------
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.perform_admin_action('hide_job', 'job', 'a2000000-0000-0000-0000-000000000001', '', NULL, NULL)$$, 'reason_required', 'R17 an action needs a reason');
SELECT app.expect_error($$SELECT app.perform_admin_action('hide_job', 'company', 'a2000000-0000-0000-0000-000000000001', 'fake_job', NULL, NULL)$$, 'invalid_target', 'R17b the action and the target must match');
DO $$ DECLARE a uuid; BEGIN
  a := app.perform_admin_action('hide_job', 'job', 'a2000000-0000-0000-0000-000000000001', 'fake_job', 'Reported twice', NULL);
  IF (SELECT status FROM app.jobs WHERE id = 'a2000000-0000-0000-0000-000000000001') <> 'hidden' THEN RAISE EXCEPTION 'R18 FAIL'; END IF;
  a := app.perform_admin_action('disable_account', 'staff_user', 'b1000000-0000-0000-0000-000000000001', 'abuse', NULL, NULL);
  IF (SELECT status FROM app.staff_users WHERE id = 'b1000000-0000-0000-0000-000000000001') <> 'disabled' THEN RAISE EXCEPTION 'R18 FAIL staff'; END IF;
  RAISE NOTICE 'PASS R18 an admin hides a job and disables an account, with a reason';
END $$;
SELECT app.expect_error($$SELECT app.perform_admin_action('hide_job', 'job', 'a2000000-0000-0000-0000-000000000001', 'fake_job', NULL, NULL)$$, 'action_not_applicable', 'R19 hiding a hidden job does nothing (refused)');
SELECT app.expect_error($$SELECT app.perform_admin_action('suspend_company', 'company', 'b0000000-0000-0000-0000-000000000002', 'fraud', NULL, NULL)$$, 'second_admin_required', 'R20 suspending a company needs a second admin');
SELECT app.expect_error($$SELECT app.approve_admin_action('suspend_company', 'company', 'b0000000-0000-0000-0000-000000000002', repeat('c', 64))$$, 'senior_admin_required', 'R20b only a senior admin approves');
SELECT app.expect_error($$SELECT app.revert_admin_action((SELECT id FROM app.admin_actions WHERE action = 'hide_job'))$$, 'senior_admin_required', 'R21 only a senior admin undoes');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000002';
SELECT app.approve_admin_action('suspend_company', 'company', 'b0000000-0000-0000-0000-000000000002', repeat('c', 64));
SELECT app.expect_error($$SELECT app.perform_admin_action('suspend_company', 'company', 'b0000000-0000-0000-0000-000000000002', 'fraud', NULL, repeat('c', 64))$$, 'second_admin_required', 'R22 the approver cannot also act');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ DECLARE a uuid; BEGIN
  a := app.perform_admin_action('suspend_company', 'company', 'b0000000-0000-0000-0000-000000000002', 'fraud', NULL, repeat('c', 64));
  IF (SELECT status FROM app.companies WHERE id = 'b0000000-0000-0000-0000-000000000002') <> 'suspended'
     OR (SELECT approved_by FROM app.admin_actions WHERE id = a) <> 'ad000000-0000-0000-0000-000000000002' THEN RAISE EXCEPTION 'R23 FAIL'; END IF;
  RAISE NOTICE 'PASS R23 with a second admin''s approval the company is suspended';
END $$;
SELECT app.expect_error($$SELECT app.perform_admin_action('suspend_company', 'company', 'a0000000-0000-0000-0000-000000000001', 'fraud', NULL, repeat('c', 64))$$, 'second_admin_required', 'R23b an approval works once, for its own action and target');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000003';
DO $$ BEGIN
  PERFORM app.revert_admin_action((SELECT id FROM app.admin_actions WHERE action = 'hide_job'));
  IF (SELECT status FROM app.jobs WHERE id = 'a2000000-0000-0000-0000-000000000001') <> 'published' THEN RAISE EXCEPTION 'R24 FAIL'; END IF;
  RAISE NOTICE 'PASS R24 a senior admin undoes an action';
END $$;
SELECT app.expect_error($$SELECT app.revert_admin_action((SELECT id FROM app.admin_actions WHERE action = 'hide_job'))$$, 'already_reverted', 'R25 once');
COMMIT;

-- ---------- settings ----------
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.update_settings('{"coverage_threshold_pct": 50}')$$, 'senior_admin_required', 'R26 a plain admin reads settings but does not change them');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.update_settings('{"nope": 1}')$$, 'unknown_setting', 'R27 unknown keys are refused');
SELECT app.expect_error($$SELECT app.update_settings('{"coverage_threshold_pct": 150}')$$, 'setting_out_of_range', 'R27b out of range is refused');
SELECT app.expect_error($$SELECT app.update_settings('{"coverage_threshold_pct": "50"}')$$, 'setting_out_of_range', 'R27c a number must be a number');
DO $$ BEGIN
  PERFORM app.update_settings('{"coverage_threshold_pct": 55, "default_shortlist_size": 7}');
  IF app.setting_int('coverage_threshold_pct', 0) <> 55 OR app.setting_int('default_shortlist_size', 0) <> 7 THEN RAISE EXCEPTION 'R28 FAIL'; END IF;
  IF (SELECT count(*) FROM app.audit_log WHERE action = 'setting.update') <> 2 THEN RAISE EXCEPTION 'R28 FAIL audit'; END IF;
  RAISE NOTICE 'PASS R28 a senior admin changes settings; each change is audited with before and after';
END $$;
SELECT app.expect_error($$UPDATE app.platform_settings SET value = '1' WHERE key = 'coverage_threshold_pct'$$, 'permission denied', 'R29 nobody writes settings directly');
COMMIT;
RESET ROLE;
