-- =====================================================================
-- Phase 3, migration 019: applying to a job, alone or in a multi-apply (docs/phase-3/BATCH-2-APPLY.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/apply_flow_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * the apply form shows the job's questions, its uncertain requirements and the versions in force, never a score (A2, C1)
--   * each item's answers are checked against that job only; a bad item fails alone and keeps nothing (A5, MA-3)
--   * an uncertain requirement is a required yes/no confirmation, and "no" never blocks applying (A6, C6)
--   * idempotency, duplicates and the weekly quota of 013 still hold through the new function (A10-A12)
--   * the candidate withdraws their own open application; withdrawing the processing consent withdraws them all (A4, A15)
--   * each company sees only its own answers; candidates see only their own (A16)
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
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
UPDATE company_subscriptions SET plan_code = 'pro';
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
-- A1: questions and requirements; A9: closed; B1..B6: no questions
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','af-a1','social_media','A1','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000009','a0000000-0000-0000-0000-000000000001','af-a9','social_media','A9','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','closed',now(),'a1000000-0000-0000-0000-000000000001');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
SELECT ('b2000000-0000-0000-0000-00000000000' || n)::uuid, 'b0000000-0000-0000-0000-000000000002', 'af-b' || n, 'social_media', 'B' || n, '...', 'Cairo',
       'full_time', 'onsite', '{0,1,2,3,4}', 8000, 12000, 'net', 'published', now(), 'b1000000-0000-0000-0000-000000000001'
FROM generate_series(1, 6) n;
INSERT INTO screening_questions(id,job_id,company_id,stage,qtype,prompt,options,required,position) VALUES
 ('a3000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','application','yes_no','Can you start now?',NULL,true,0),
 ('a3000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','application','choice','Shift?','["morning","evening"]',true,1),
 ('a3000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','application','text','Anything else?',NULL,false,2),
 ('a3000000-0000-0000-0000-000000000004','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','voice_interview','voice','Tell us',NULL,true,0),
 ('b3000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','application','yes_no','B question',NULL,false,0);
INSERT INTO job_requirements(id,job_id,company_id,kind,text,is_uncertain,position) VALUES
 ('a5000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','must','Has a driving licence',true,0),
 ('a5000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','must','Two years of social media',false,1);
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص الموافقة', now() - interval '1 day');
INSERT INTO privacy_policy_versions(version,url,published_at) VALUES ('p1','https://example.test/privacy', now() - interval '1 day');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Cand 1','+201600000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Cand 2','+201600000002',now()),
 ('c0000000-0000-0000-0000-000000000003','Cand 3','+201600000003',now());
INSERT INTO consents(candidate_id,purpose,text_version) VALUES
 ('c0000000-0000-0000-0000-000000000001','application_processing','v1'),
 ('c0000000-0000-0000-0000-000000000003','application_processing','v1');

SET ROLE tester;

-- ---------- candidate 1: the form and the answers ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE f jsonb; BEGIN
  f := app.apply_form('a2000000-0000-0000-0000-000000000001');
  IF jsonb_array_length(f->'questions') <> 3 OR f->'questions'->0->>'id' <> 'a3000000-0000-0000-0000-000000000001'
     OR f->'questions'->1->'options' <> '["morning","evening"]'::jsonb THEN RAISE EXCEPTION 'AF1 FAIL questions %', f->'questions'; END IF;
  IF jsonb_array_length(f->'confirm_requirements') <> 1 OR f->'confirm_requirements'->0->>'id' <> 'a5000000-0000-0000-0000-000000000001' THEN
    RAISE EXCEPTION 'AF1 FAIL requirements %', f->'confirm_requirements'; END IF;
  IF f->'consent'->>'text_version' <> 'v1' OR f->'consent'->>'policy_version' <> 'p1' OR (f->'consent'->>'has_active_consent')::boolean IS NOT TRUE
     OR (f->>'already_applied')::boolean OR (f->'quota'->>'weekly_limit')::int <> 5 THEN RAISE EXCEPTION 'AF1 FAIL consent/quota %', f; END IF;
  IF f::text ~* '(score|percent|match)' THEN RAISE EXCEPTION 'AF1 FAIL a score leaked %', f; END IF;
  RAISE NOTICE 'PASS AF1 the apply form lists the application questions in order, the uncertain requirements, the versions in force and the quota, and no score';
END $$;
SELECT app.expect_error($$SELECT app.apply_form('a2000000-0000-0000-0000-000000000009')$$, 'job_not_open', 'AF2 a closed job has no apply form');
SELECT app.expect_error($$SELECT app.apply_form('a2000000-0000-0000-0000-0000000000ff')$$, 'job_not_found', 'AF2b an unknown job answers not found');

DO $$ DECLARE r record; BEGIN
  -- the required choice question and the uncertain requirement are missing
  SELECT * INTO r FROM app.apply_to_job('af-key-0001', app.h('1a'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1',
    '[{"question_id":"a3000000-0000-0000-0000-000000000001","answer":true}]');
  IF r.outcome <> 'rejected' OR r.reason <> 'answers_missing'
     OR r.problem_ids <> ARRAY['a3000000-0000-0000-0000-000000000002','a5000000-0000-0000-0000-000000000001']::uuid[] THEN RAISE EXCEPTION 'AF3 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF3 a missing required answer or confirmation fails the item with the missing ids';

  SELECT * INTO r FROM app.apply_to_job('af-key-0002', app.h('2'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1',
    '[{"question_id":"a3000000-0000-0000-0000-000000000001","answer":true},{"question_id":"a3000000-0000-0000-0000-000000000002","answer":"morning"},
      {"question_id":"b3000000-0000-0000-0000-000000000001","answer":true}]', '[{"requirement_id":"a5000000-0000-0000-0000-000000000001","answer":true}]');
  IF r.outcome <> 'rejected' OR r.reason <> 'answers_invalid' OR r.problem_ids <> ARRAY['b3000000-0000-0000-0000-000000000001']::uuid[] THEN RAISE EXCEPTION 'AF4 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF4 an answer to another job''s question fails the item (answers are per job)';

  SELECT * INTO r FROM app.apply_to_job('af-key-0003', app.h('3'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1',
    '[{"question_id":"a3000000-0000-0000-0000-000000000001","answer":"yes"},{"question_id":"a3000000-0000-0000-0000-000000000002","answer":"night"},
      {"question_id":"a3000000-0000-0000-0000-000000000003","answer":"   "}]', '[{"requirement_id":"a5000000-0000-0000-0000-000000000002","answer":true}]');
  IF r.outcome <> 'rejected' OR r.reason <> 'answers_invalid' OR cardinality(r.problem_ids) <> 4 THEN RAISE EXCEPTION 'AF5 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF5 wrong answer types, a choice outside the options, empty text and a confirmation of a checked requirement are refused';

  SELECT * INTO r FROM app.apply_to_job('af-key-0004', app.h('4'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1',
    '[{"question_id":"a3000000-0000-0000-0000-000000000001","answer":true},{"question_id":"a3000000-0000-0000-0000-000000000001","answer":false},
      {"question_id":"a3000000-0000-0000-0000-000000000002","answer":"morning"}]', '[{"requirement_id":"a5000000-0000-0000-0000-000000000001","answer":true}]');
  IF r.outcome <> 'rejected' OR r.reason <> 'answers_invalid' THEN RAISE EXCEPTION 'AF5b FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF5b a repeated question is refused';

  IF EXISTS (SELECT 1 FROM app.applications) OR (SELECT used FROM app.my_application_quota()) <> 0 THEN RAISE EXCEPTION 'AF6 FAIL something was created or charged'; END IF;
  RAISE NOTICE 'PASS AF6 failed items create and charge nothing';

  -- the same key as AF3, fixed: the failed attempt kept nothing; "no" to the uncertain requirement does not block
  SELECT * INTO r FROM app.apply_to_job('af-key-0001', app.h('1b'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1',
    '[{"question_id":"a3000000-0000-0000-0000-000000000001","answer":true},{"question_id":"a3000000-0000-0000-0000-000000000002","answer":"evening"},
      {"question_id":"a3000000-0000-0000-0000-000000000003","answer":"Thanks"}]', '[{"requirement_id":"a5000000-0000-0000-0000-000000000001","answer":false}]',
    'cv', 'facebook_ad');
  IF r.outcome <> 'created' OR r.replayed THEN RAISE EXCEPTION 'AF7 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF7 a fixed item is sent with the key of its failed attempt, and "no" to an uncertain requirement never blocks';
  -- the answers themselves are read by company A in AF20 (application_answers is company-only since migration 001)
  IF (SELECT answer FROM app.application_requirement_answers WHERE application_id = r.application_id) IS NOT FALSE THEN RAISE EXCEPTION 'AF8 FAIL answers'; END IF;
  IF (SELECT application_source FROM app.applications WHERE id = r.application_id) <> 'facebook_ad'
     OR (SELECT status FROM app.applications WHERE id = r.application_id) <> 'submitted' THEN RAISE EXCEPTION 'AF8 FAIL source/status'; END IF;
  RAISE NOTICE 'PASS AF8 the sent application is submitted with its source and its confirmation (the candidate reads it back)';

  SELECT * INTO r FROM app.apply_to_job('af-key-0001', app.h('1b'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  IF r.outcome <> 'created' OR NOT r.replayed OR (SELECT count(*) FROM app.application_requirement_answers) <> 1 OR (SELECT used FROM app.my_application_quota()) <> 1 THEN
    RAISE EXCEPTION 'AF9 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF9 a replay returns the original result and creates and charges nothing';

  SELECT * INTO r FROM app.apply_to_job('af-key-0005', app.h('5'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  IF r.outcome <> 'duplicate' OR (SELECT used FROM app.my_application_quota()) <> 1 THEN RAISE EXCEPTION 'AF11 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF11 applying again to the same job is a duplicate, not charged (answers are not checked again)';

  SELECT * INTO r FROM app.apply_to_job('af-key-0006', app.h('6'), 'a2000000-0000-0000-0000-000000000009', 'v1', 'p1');
  IF r.outcome <> 'job_closed' THEN RAISE EXCEPTION 'AF12 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF12 a closed job gives job_closed';

  SELECT * INTO r FROM app.apply_to_job('af-key-0007', app.h('7'), 'b2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  IF r.outcome <> 'created' THEN RAISE EXCEPTION 'AF13 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF13 an optional question may be left out, and one candidate applies to several companies';
  IF NOT (app.apply_form('a2000000-0000-0000-0000-000000000001')->>'already_applied')::boolean THEN RAISE EXCEPTION 'AF13b FAIL'; END IF;
  RAISE NOTICE 'PASS AF13b the apply form says the candidate already applied';
  IF (SELECT count(*) FROM app.my_applications()) <> 2 OR (SELECT string_agg(title, ',' ORDER BY title) FROM app.my_applications()) <> 'A1,B1'
     OR EXISTS (SELECT 1 FROM app.my_applications() WHERE salary_min IS NOT NULL) THEN RAISE EXCEPTION 'AF30 FAIL'; END IF;
  RAISE NOTICE 'PASS AF30 my applications lists the candidate''s own, with the salary hidden when the ad hides it';
END $$;
SELECT app.expect_error($$SELECT * FROM app.apply_to_job('af-key-0001', app.h('other'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1')$$,
  'idempotency_key_reused', 'AF10 the same key with another item is refused');
SELECT app.expect_error($$INSERT INTO app.application_requirement_answers(application_id,company_id,requirement_id,answer)
  SELECT id, company_id, 'a5000000-0000-0000-0000-000000000001', true FROM app.applications LIMIT 1$$, 'permission denied',
  'AF14 nobody writes confirmations directly');
COMMIT;

-- ---------- candidate 2: no processing consent; sees nothing of candidate 1 ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000002';
DO $$ DECLARE r record; BEGIN
  IF (app.apply_form('b2000000-0000-0000-0000-000000000002')->'consent'->>'has_active_consent')::boolean THEN RAISE EXCEPTION 'AF15 FAIL form'; END IF;
  SELECT * INTO r FROM app.apply_to_job('af-key-0201', app.h('201'), 'b2000000-0000-0000-0000-000000000002', 'v1', 'p1');
  IF r.outcome <> 'rejected' OR r.reason <> 'consent_required' THEN RAISE EXCEPTION 'AF15 FAIL %', r; END IF;
  RAISE NOTICE 'PASS AF15 without the processing consent the item is rejected with consent_required';
  IF EXISTS (SELECT 1 FROM app.applications) OR EXISTS (SELECT 1 FROM app.application_answers) OR EXISTS (SELECT 1 FROM app.application_requirement_answers) THEN
    RAISE EXCEPTION 'AF16 FAIL candidate 2 sees candidate 1''s data'; END IF;
  IF EXISTS (SELECT 1 FROM app.my_applications()) THEN RAISE EXCEPTION 'AF16 FAIL my_applications leaks'; END IF;
  RAISE NOTICE 'PASS AF16 another candidate sees no applications, answers or confirmations';
END $$;
SELECT app.expect_error($$SELECT app.withdraw_my_application((SELECT id FROM app.applications LIMIT 1))$$, 'application_not_found',
  'AF17 another candidate''s application cannot be withdrawn (not found)');
COMMIT;

-- ---------- companies: each sees its own ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.applications) <> 1 OR EXISTS (SELECT 1 FROM app.application_answers) OR EXISTS (SELECT 1 FROM app.application_requirement_answers) THEN
    RAISE EXCEPTION 'AF18 FAIL company B sees company A''s data'; END IF;
  RAISE NOTICE 'PASS AF18 company B sees only its own application and none of company A''s answers or confirmations';
END $$;
SELECT app.expect_error($$SELECT app.apply_form('b2000000-0000-0000-0000-000000000001')$$, 'forbidden', 'AF19 staff cannot use the apply form');
SELECT app.expect_error($$SELECT * FROM app.apply_to_job('af-key-0301', app.h('301'), 'b2000000-0000-0000-0000-000000000001', 'v1', 'p1')$$, 'forbidden',
  'AF19b staff cannot apply');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.application_answers) <> 3
     OR (SELECT answer FROM app.application_answers WHERE question_id = 'a3000000-0000-0000-0000-000000000002') <> '"evening"'
     OR (SELECT count(*) FROM app.application_requirement_answers WHERE answer = false) <> 1 THEN
    RAISE EXCEPTION 'AF20 FAIL'; END IF;
  RAISE NOTICE 'PASS AF20 company A reads the answers and the "no" confirmation of its own applicant';
END $$;
COMMIT;

-- ---------- candidate 3: quota in a multi-apply, withdraw, consent withdrawal ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000003';
DO $$ DECLARE r record; n int; outcomes text := ''; BEGIN
  SELECT * INTO r FROM app.apply_to_job('af-key-0301', app.h('301'), 'b2000000-0000-0000-0000-000000000002', 'v1', 'p1');
  SELECT * INTO r FROM app.apply_to_job('af-key-0302', app.h('302'), 'b2000000-0000-0000-0000-000000000003', 'v1', 'p1');
  -- 3 left: a batch of 4 accepts the first 3 in order
  FOR n IN 4..6 LOOP
    SELECT * INTO r FROM app.apply_to_job('af-key-030' || n, app.h('30' || n), ('b2000000-0000-0000-0000-00000000000' || n)::uuid, 'v1', 'p1');
    outcomes := outcomes || r.outcome || ',';
  END LOOP;
  SELECT * INTO r FROM app.apply_to_job('af-key-0307', app.h('307'), 'b2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  outcomes := outcomes || r.outcome;
  IF outcomes <> 'created,created,created,quota_exceeded' OR (SELECT used FROM app.my_application_quota()) <> 5 THEN RAISE EXCEPTION 'AF21 FAIL %', outcomes; END IF;
  RAISE NOTICE 'PASS AF21 with 3 left, the first 3 items are created in order and the 4th gets quota_exceeded';

  IF app.withdraw_my_application((SELECT id FROM app.applications WHERE job_id = 'b2000000-0000-0000-0000-000000000002')) <> 'withdrawn' THEN RAISE EXCEPTION 'AF22 FAIL'; END IF;
  IF (SELECT status FROM app.applications WHERE job_id = 'b2000000-0000-0000-0000-000000000002') <> 'withdrawn' THEN RAISE EXCEPTION 'AF22 FAIL status'; END IF;
  RAISE NOTICE 'PASS AF22 the candidate withdraws their own application';
  IF (SELECT used FROM app.my_application_quota()) <> 5 THEN RAISE EXCEPTION 'AF23 FAIL refunded'; END IF;
  RAISE NOTICE 'PASS AF23 withdrawing gives no slot back';
END $$;
SELECT app.expect_error($$SELECT app.withdraw_my_application((SELECT id FROM app.applications WHERE job_id = 'b2000000-0000-0000-0000-000000000002'))$$,
  'application_not_withdrawable', 'AF24 a withdrawn application cannot be withdrawn again');
UPDATE app.consents SET withdrawn_at = now() WHERE candidate_id = 'c0000000-0000-0000-0000-000000000003' AND purpose = 'application_processing';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.applications WHERE status <> 'withdrawn') THEN
    RAISE EXCEPTION 'AF25 FAIL % open', (SELECT count(*) FROM app.applications WHERE status <> 'withdrawn'); END IF;
  RAISE NOTICE 'PASS AF25 withdrawing the processing consent withdraws every open application';
END $$;
SELECT app.expect_error($$UPDATE app.consents SET withdrawn_at = now() + interval '1 minute' WHERE candidate_id = 'c0000000-0000-0000-0000-000000000003'$$,
  'consent_withdrawal_is_final', 'AF26 a consent is withdrawn once');
COMMIT;
RESET ROLE;

-- ---------- as the owner: history and audit rows (closed to candidates by row-level security) ----------
DO $$ DECLARE a1 uuid := (SELECT id FROM app.applications WHERE candidate_id = 'c0000000-0000-0000-0000-000000000001' AND job_id = 'a2000000-0000-0000-0000-000000000001');
              b2 uuid := (SELECT id FROM app.applications WHERE candidate_id = 'c0000000-0000-0000-0000-000000000003' AND job_id = 'b2000000-0000-0000-0000-000000000002');
BEGIN
  IF (SELECT count(*) FROM app.application_status_history WHERE application_id = a1) <> 1
     OR (SELECT count(*) FROM app.audit_log WHERE entity_id = a1 AND action = 'application.submit') <> 1 THEN RAISE EXCEPTION 'AF27 FAIL'; END IF;
  RAISE NOTICE 'PASS AF27 a sent application has one status-history row and one audit row';
  IF (SELECT count(*) FROM app.application_status_history WHERE application_id = b2 AND to_status = 'withdrawn' AND changed_by_kind = 'candidate') <> 1
     OR (SELECT count(*) FROM app.audit_log WHERE entity_id = b2 AND action = 'application.withdraw') <> 1 THEN RAISE EXCEPTION 'AF28 FAIL'; END IF;
  RAISE NOTICE 'PASS AF28 a withdrawal writes one history row and one audit row';
  IF (SELECT count(*) FROM app.application_status_history WHERE reason_code = 'consent_withdrawn' AND from_status = 'submitted') <> 4 THEN
    RAISE EXCEPTION 'AF29 FAIL %', (SELECT count(*) FROM app.application_status_history WHERE reason_code = 'consent_withdrawn'); END IF;
  RAISE NOTICE 'PASS AF29 each application withdrawn with the consent has a history row with its previous status';
END $$;
