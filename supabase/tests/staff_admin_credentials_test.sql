-- =====================================================================
-- Phase 2, migration 015: staff and admin credential tables, and an active-admin check in the database.
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/staff_admin_credentials_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test (docs/architecture/security.md, "Actors and authentication" and "Authorization" layer 2):
--   * Credentials live in tables closed to app_user, reached only through functions (as migration 005 does for candidates).
--   * Only password hashes are stored (a PHC-format string), never a password; the TOTP secret is stored encrypted by the server.
--   * An admin token is honoured only while the admin account exists and is active: app.is_admin() checks admin_users.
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
 ('a1000000-0000-0000-0000-000000000009','a0000000-0000-0000-0000-000000000001','Leaver A','leaver@a.test','recruiter');
INSERT INTO admin_users(id,full_name,email,status) VALUES
 ('ad000000-0000-0000-0000-000000000001','Admin On','on@x.test','active'),
 ('ad000000-0000-0000-0000-000000000002','Admin Off','off@x.test','disabled');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,created_by) VALUES
 ('b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','cr-b','social_media','B draft','...','Cairo','full_time','onsite','{0}',8000,12000,'net','draft','a1000000-0000-0000-0000-000000000001');

-- ============ Part CR: credential tables ============
INSERT INTO staff_credentials(staff_id, password_hash) VALUES
 ('a1000000-0000-0000-0000-000000000001', '$pbkdf2-sha256$i=600000$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g'),
 ('a1000000-0000-0000-0000-000000000009', '$pbkdf2-sha256$i=600000$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g');
INSERT INTO admin_credentials(admin_id, password_hash, totp_secret_enc) VALUES
 ('ad000000-0000-0000-0000-000000000001', '$pbkdf2-sha256$i=600000$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g', '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
SELECT app.expect_error($$INSERT INTO staff_credentials(staff_id, password_hash) VALUES ('a1000000-0000-0000-0000-000000000001', 'Password123')$$,
  'violates check constraint', 'CR1 a plain password is refused: only a PHC-format hash is stored');
SELECT app.expect_error($$INSERT INTO admin_credentials(admin_id, password_hash) VALUES ('ad000000-0000-0000-0000-000000000002', 'hunter2hunter2hunter2hunter2hunter2hunter2')$$,
  'violates check constraint', 'CR1b the same rule for admins');
DO $$ BEGIN
  IF (SELECT data_type FROM information_schema.columns WHERE table_schema='app' AND table_name='admin_credentials' AND column_name='totp_secret_enc') <> 'bytea' THEN
    RAISE EXCEPTION 'CR2 FAIL totp secret is not stored as encrypted bytes'; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='app' AND table_name IN ('staff_credentials','admin_credentials') AND column_name ILIKE '%password' ) THEN
    RAISE EXCEPTION 'CR2 FAIL a column named like a plain password exists'; END IF;
  RAISE NOTICE 'PASS CR2 the TOTP secret column holds encrypted bytes and no column is a plain password';
END $$;

SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT password_hash FROM app.staff_credentials$$, 'permission denied', 'CR3 staff cannot read password hashes, not even their own');
SELECT app.expect_error($$UPDATE app.staff_credentials SET failed_attempts = 0$$, 'permission denied', 'CR3b staff cannot reset their lockout');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT totp_secret_enc FROM app.admin_credentials$$, 'permission denied', 'CR4 even an active admin cannot read credentials through the application');
SELECT app.expect_error($$SELECT * FROM app.staff_admin_refresh_tokens$$, 'permission denied', 'CR4b staff and admin refresh tokens are closed too');
COMMIT;
RESET ROLE;
DELETE FROM staff_users WHERE id = 'a1000000-0000-0000-0000-000000000009';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM staff_credentials WHERE staff_id = 'a1000000-0000-0000-0000-000000000009') THEN RAISE EXCEPTION 'CR5 FAIL'; END IF;
  RAISE NOTICE 'PASS CR5 removing a staff member removes their credentials';
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'app.staff_credentials'::regclass)
     OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'app.admin_credentials'::regclass)
     OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'app.staff_admin_refresh_tokens'::regclass) THEN
    RAISE EXCEPTION 'CR6 FAIL row-level security not forced'; END IF;
  RAISE NOTICE 'PASS CR6 the credential tables force row-level security';
END $$;

-- ============ Part ACT: an admin token counts only for an active admin ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF NOT app.is_admin() THEN RAISE EXCEPTION 'ACT1 FAIL active admin'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.jobs WHERE id = 'b2000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'ACT1 FAIL admin cannot see jobs'; END IF;
  RAISE NOTICE 'PASS ACT1 an active admin is an admin';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF app.is_admin() THEN RAISE EXCEPTION 'ACT2 FAIL disabled admin is admin'; END IF;
  IF EXISTS (SELECT 1 FROM app.jobs) OR EXISTS (SELECT 1 FROM app.admin_users) OR EXISTS (SELECT 1 FROM app.companies) THEN
    RAISE EXCEPTION 'ACT2 FAIL disabled admin still reads data'; END IF;
  RAISE NOTICE 'PASS ACT2 a disabled admin''s token reads nothing';
END $$;
DO $$ DECLARE n int; BEGIN
  UPDATE app.admin_users SET status = 'active' WHERE id = 'ad000000-0000-0000-0000-000000000002';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'ACT3 FAIL disabled admin re-enabled themself'; END IF;
  RAISE NOTICE 'PASS ACT3 a disabled admin cannot re-enable their account';
END $$;
SELECT app.expect_error($$SELECT app.decide_salary_exception(gen_random_uuid(), 'approved', 'Reviewed and accepted')$$, 'forbidden', 'ACT4 admin-only functions refuse a disabled admin');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-0000000000ff';
DO $$ BEGIN
  IF app.is_admin() THEN RAISE EXCEPTION 'ACT5 FAIL unknown admin id'; END IF;
  RAISE NOTICE 'PASS ACT5 an admin id that does not exist is not an admin';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin';
DO $$ BEGIN
  IF app.is_admin() THEN RAISE EXCEPTION 'ACT6 FAIL admin without id'; END IF;
  RAISE NOTICE 'PASS ACT6 an admin context without a user id is not an admin';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF app.is_admin() THEN RAISE EXCEPTION 'ACT7 FAIL staff with an admin id'; END IF;
  RAISE NOTICE 'PASS ACT7 a staff context carrying an admin''s id is not an admin';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='system';
DO $$ BEGIN
  IF NOT app.is_admin() THEN RAISE EXCEPTION 'ACT8 FAIL system'; END IF;
  RAISE NOTICE 'PASS ACT8 the system context (queue, cron) keeps full access';
END $$;
COMMIT;
-- the admin is disabled while their token is still valid: the next transaction already refuses
RESET ROLE;
UPDATE admin_users SET status = 'disabled' WHERE id = 'ad000000-0000-0000-0000-000000000001';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF app.is_admin() OR EXISTS (SELECT 1 FROM app.jobs) THEN RAISE EXCEPTION 'ACT9 FAIL'; END IF;
  RAISE NOTICE 'PASS ACT9 disabling an admin takes effect on the next request, before the token expires';
END $$;
COMMIT;
RESET ROLE;
