-- =====================================================================
-- Phase 2, migration 013: multi-apply idempotency (owner decision C9; acceptance criteria MA-4 to MA-10).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/application_idempotency_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * Every application in a multi-apply carries its own idempotency key, scoped to the candidate.
--   * The same key with the same payload returns the original result and creates nothing (no second charge).
--   * The same key with a different payload is refused (409 in the API).
--   * Final results (created, duplicate) are kept for the key. Failures (quota_exceeded, job_closed) are not, so the "send again"
--     button can retry the same item with the same key and succeed later without a duplicate or a second charge.
--   * Applying twice to the same job is a duplicate, not a second charge.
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

-- payload hashes as the server would compute them (hex SHA-256 of the canonical item)
CREATE OR REPLACE FUNCTION app.h(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(digest(p, 'sha256'), 'hex') $$;
GRANT EXECUTE ON FUNCTION app.h(text) TO app_user;

-- ---------- seed (as owner) ----------
INSERT INTO companies(id,name,status,verification) VALUES ('a0000000-0000-0000-0000-000000000001','Company A','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Idem Cand 1','+201400000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Idem Cand 2','+201400000002',now()),
 ('c0000000-0000-0000-0000-000000000003','Idem No Consent','+201400000003',now());
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
SELECT ('a2000000-0000-0000-0000-00000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', 'idem-' || n, 'social_media', 'Job ' || n, '...', 'Cairo',
       'full_time', 'onsite', '{0,1,2,3,4}', 8000, 12000, 'net', CASE WHEN n = 7 THEN 'closed' ELSE 'published' END::job_status, now(),
       'a1000000-0000-0000-0000-000000000001'
FROM generate_series(1, 7) n;
INSERT INTO consent_texts(purpose,version,body_ar) VALUES ('application_processing','v1','نص الموافقة');
INSERT INTO privacy_policy_versions(version) VALUES ('p1');   -- migration 014: every application records the consent text and policy version
INSERT INTO consents(candidate_id,purpose,text_version) VALUES
 ('c0000000-0000-0000-0000-000000000001','application_processing','v1'),
 ('c0000000-0000-0000-0000-000000000002','application_processing','v1');

-- ============ Part IDM ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.submit_application('key-0001-abcdef', app.h('j1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1')$$, 'forbidden', 'IDM1 only a candidate applies');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.submit_application('short', app.h('j1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1')$$, 'invalid_idempotency_key', 'IDM2 a key that is too short is refused');
SELECT app.expect_error($$SELECT * FROM app.submit_application('key with spaces!!', app.h('j1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1')$$, 'invalid_idempotency_key', 'IDM2b a key with other characters is refused');
SELECT app.expect_error($$SELECT * FROM app.submit_application('key-0001-abcdef', 'not-a-hash', 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1')$$, 'invalid_request_hash', 'IDM2c the payload hash must be a hex SHA-256');
CREATE TEMP TABLE r1 AS SELECT * FROM app.submit_application('key-0001-abcdef', app.h('j1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1', 'cv', 'search');
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM r1;
  IF r.outcome <> 'created' OR r.application_id IS NULL OR r.replayed THEN RAISE EXCEPTION 'IDM3 FAIL %', r; END IF;
  IF (SELECT status FROM app.applications WHERE id = r.application_id) <> 'submitted' THEN RAISE EXCEPTION 'IDM3 FAIL status'; END IF;
  IF (SELECT used FROM app.my_application_quota()) <> 1 THEN RAISE EXCEPTION 'IDM3 FAIL charge'; END IF;
  RAISE NOTICE 'PASS IDM3 a new key creates the application and charges the quota once';
END $$;
CREATE TEMP TABLE r2 AS SELECT * FROM app.submit_application('key-0001-abcdef', app.h('j1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1', 'cv', 'search');
DO $$ DECLARE a record; b record; BEGIN
  SELECT * INTO a FROM r1; SELECT * INTO b FROM r2;
  IF b.outcome <> 'created' OR b.application_id <> a.application_id OR NOT b.replayed THEN RAISE EXCEPTION 'IDM4 FAIL %', b; END IF;
  IF (SELECT used FROM app.my_application_quota()) <> 1 THEN RAISE EXCEPTION 'IDM4 FAIL charged twice'; END IF;
  IF (SELECT count(*) FROM app.applications WHERE candidate_id = 'c0000000-0000-0000-0000-000000000001') <> 1 THEN RAISE EXCEPTION 'IDM4 FAIL second application'; END IF;
  RAISE NOTICE 'PASS IDM4 replaying the key returns the original result and creates and charges nothing';
END $$;
SELECT app.expect_error($$SELECT * FROM app.submit_application('key-0001-abcdef', app.h('j2'), 'a2000000-0000-0000-0000-000000000002', 'v1', 'p1')$$, 'idempotency_key_reused', 'IDM5 the same key with a different payload is refused');
CREATE TEMP TABLE r3 AS SELECT * FROM app.submit_application('key-0002-abcdef', app.h('j1 again'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1');
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM r3;
  IF r.outcome <> 'duplicate' OR r.application_id IS NULL THEN RAISE EXCEPTION 'IDM6 FAIL %', r; END IF;
  IF (SELECT used FROM app.my_application_quota()) <> 1 THEN RAISE EXCEPTION 'IDM6 FAIL charged'; END IF;
  RAISE NOTICE 'PASS IDM6 applying again to the same job under a new key is a duplicate and costs nothing';
END $$;
-- closed job: the failure is not kept, so the same key can be retried
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.submit_application('key-0007-abcdef', app.h('j7'), 'a2000000-0000-0000-0000-000000000007', 'v1', 'p1');
  IF r.outcome <> 'job_closed' OR r.application_id IS NOT NULL THEN RAISE EXCEPTION 'IDM7 FAIL %', r; END IF;
  IF (SELECT used FROM app.my_application_quota()) <> 1 THEN RAISE EXCEPTION 'IDM7 FAIL charged'; END IF;
  RAISE NOTICE 'PASS IDM7 a closed job gives job_closed and costs nothing';
END $$;
COMMIT;
RESET ROLE;
UPDATE jobs SET status = 'published' WHERE id = 'a2000000-0000-0000-0000-000000000007';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.submit_application('key-0007-abcdef', app.h('j7'), 'a2000000-0000-0000-0000-000000000007', 'v1', 'p1');
  IF r.outcome <> 'created' OR r.replayed THEN RAISE EXCEPTION 'IDM8 FAIL %', r; END IF;
  RAISE NOTICE 'PASS IDM8 "send again" with the same key succeeds once the job is open';
END $$;
-- quota of 5 (MA-6): J1 and J7 are in, three more fill it, the sixth is refused and not kept
DO $$ DECLARE r record; n int; BEGIN
  FOR n IN 2..3 LOOP
    SELECT * INTO r FROM app.submit_application('loop-000' || n || '-abcdef', app.h('j' || n), ('a2000000-0000-0000-0000-00000000000' || n)::uuid, 'v1', 'p1');
    IF r.outcome <> 'created' THEN RAISE EXCEPTION 'IDM9 FAIL item % %', n, r; END IF;
  END LOOP;
  SELECT * INTO r FROM app.submit_application('key-0005-abcdef', app.h('j5'), 'a2000000-0000-0000-0000-000000000005', 'v1', 'p1');
  IF r.outcome <> 'created' THEN RAISE EXCEPTION 'IDM9 FAIL fifth %', r; END IF;
  SELECT * INTO r FROM app.submit_application('key-0006-abcdef', app.h('j6'), 'a2000000-0000-0000-0000-000000000006', 'v1', 'p1');
  IF r.outcome <> 'quota_exceeded' OR r.application_id IS NOT NULL THEN RAISE EXCEPTION 'IDM9 FAIL sixth %', r; END IF;
  IF (SELECT used FROM app.my_application_quota()) <> 5 THEN RAISE EXCEPTION 'IDM9 FAIL used'; END IF;
  RAISE NOTICE 'PASS IDM9 the sixth application of the week gets quota_exceeded and nothing is charged twice';
END $$;
COMMIT;
RESET ROLE;
UPDATE platform_settings SET value = '6' WHERE key = 'weekly_application_limit';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.submit_application('key-0006-abcdef', app.h('j6'), 'a2000000-0000-0000-0000-000000000006', 'v1', 'p1');
  IF r.outcome <> 'created' THEN RAISE EXCEPTION 'IDM10 FAIL %', r; END IF;
  RAISE NOTICE 'PASS IDM10 a quota failure is retried with the same key once there is room';
END $$;
SELECT app.expect_error($$SELECT * FROM app.application_idempotency$$, 'permission denied', 'IDM11 the key table is not readable directly');
COMMIT;
RESET ROLE;
UPDATE platform_settings SET value = '5' WHERE key = 'weekly_application_limit';
SET ROLE tester;

-- keys are per candidate
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000002';
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.submit_application('key-0001-abcdef', app.h('j1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  IF r.outcome <> 'created' OR r.replayed THEN RAISE EXCEPTION 'IDM12 FAIL %', r; END IF;
  IF (SELECT candidate_id FROM app.applications WHERE id = r.application_id) <> 'c0000000-0000-0000-0000-000000000002' THEN RAISE EXCEPTION 'IDM12 FAIL owner'; END IF;
  RAISE NOTICE 'PASS IDM12 another candidate''s identical key is independent';
END $$;
COMMIT;
-- a candidate without the processing consent gets a rejected item, not an error for the whole batch
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000003';
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.submit_application('key-0001-abcdef', app.h('j1'), 'a2000000-0000-0000-0000-000000000001', 'v1', 'p1');
  IF r.outcome <> 'rejected' OR r.reason <> 'consent_required' THEN RAISE EXCEPTION 'IDM13 FAIL %', r; END IF;
  RAISE NOTICE 'PASS IDM13 a missing consent rejects that item alone with the reason';
END $$;
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM application_idempotency) <> 8 THEN RAISE EXCEPTION 'IDM14 FAIL kept keys: %', (SELECT count(*) FROM application_idempotency); END IF;
  IF EXISTS (SELECT 1 FROM application_idempotency WHERE outcome NOT IN ('created','duplicate')) THEN RAISE EXCEPTION 'IDM14 FAIL a failure was kept'; END IF;
  RAISE NOTICE 'PASS IDM14 only final results are kept for a key';
  IF (SELECT count(*) FROM application_status_history h JOIN applications a ON a.id = h.application_id
       WHERE a.candidate_id = 'c0000000-0000-0000-0000-000000000001' AND h.to_status = 'submitted' AND h.changed_by_kind = 'candidate') <> 6 THEN
    RAISE EXCEPTION 'IDM15 FAIL status history rows'; END IF;
  IF (SELECT count(*) FROM audit_log WHERE action = 'application.submit' AND actor_id = 'c0000000-0000-0000-0000-000000000001') <> 6 THEN
    RAISE EXCEPTION 'IDM15 FAIL audit rows'; END IF;
  RAISE NOTICE 'PASS IDM15 each created application has exactly one status history row and one audit row (replays add none)';
END $$;
