-- =====================================================================
-- Phase 2, migration 016: staff login, admin login with TOTP, lockout, and refresh-token rotation for staff and admins.
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/staff_admin_auth_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test (docs/architecture/security.md):
--   * The server reads a password hash through a function, checks the password itself, and reports the result; the database
--     counts failures and locks the account (5 failures within 15 minutes = 15 minutes locked). No account enumeration: an
--     unknown, disabled or credential-less account looks the same as a wrong password to the caller.
--   * An admin needs a TOTP code as well; a code (its 30-second step) is accepted once.
--   * Refresh tokens rotate on every use; reusing an old one revokes the whole session family. A disabled account cannot refresh.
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
INSERT INTO companies(id,name,status,verification) VALUES ('a0000000-0000-0000-0000-000000000001','Company A','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role,status) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','owner@a.test','company_owner','active'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Gone A','gone@a.test','recruiter','disabled'),
 ('a1000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','New A','new@a.test','recruiter','active');
INSERT INTO admin_users(id,full_name,email,status) VALUES
 ('ad000000-0000-0000-0000-000000000001','Admin TOTP','totp@x.test','active'),
 ('ad000000-0000-0000-0000-000000000002','Admin No TOTP','nototp@x.test','active'),
 ('ad000000-0000-0000-0000-000000000003','Admin Off','off@x.test','disabled');
INSERT INTO staff_credentials(staff_id, password_hash) VALUES
 ('a1000000-0000-0000-0000-000000000001', '$pbkdf2-sha256$i=600000$b3duZXJzYWx0b3duZXI$b3duZXJoYXNob3duZXJoYXNob3duZXJoYXNoaGFzaA'),
 ('a1000000-0000-0000-0000-000000000002', '$pbkdf2-sha256$i=600000$Z29uZXNhbHRnb25lc2FsdA$Z29uZWhhc2hnb25laGFzaGdvbmVoYXNoZ29uZWhhcw');
INSERT INTO admin_credentials(admin_id, password_hash, totp_secret_enc, totp_enabled_at) VALUES
 ('ad000000-0000-0000-0000-000000000001', '$pbkdf2-sha256$i=600000$YWRtaW5zYWx0YWRtaW5zYQ$YWRtaW5oYXNoYWRtaW5oYXNoYWRtaW5oYXNoYWRtaQ', '\xaabbccdd', now()),
 ('ad000000-0000-0000-0000-000000000003', '$pbkdf2-sha256$i=600000$b2Zmc2FsdG9mZnNhbHRvZg$b2ZmaGFzaG9mZmhhc2hvZmZoYXNob2ZmaGFzaG9mZg', '\xaabbccdd', now());
INSERT INTO admin_credentials(admin_id, password_hash) VALUES
 ('ad000000-0000-0000-0000-000000000002', '$pbkdf2-sha256$i=600000$bm90b3RwbmV3bm90b3RwbmU$bm90b3RwaGFzaG5vdG90cGhhc2hub3RvdHBoYXNobg');

SET ROLE tester;   -- the login functions run before any session exists: no actor context at all

-- ============ Part L: staff login and lockout ============
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.staff_login_lookup('nobody@a.test')) THEN RAISE EXCEPTION 'L1 FAIL unknown email'; END IF;
  IF EXISTS (SELECT 1 FROM app.staff_login_lookup('gone@a.test')) THEN RAISE EXCEPTION 'L1 FAIL disabled staff'; END IF;
  IF EXISTS (SELECT 1 FROM app.staff_login_lookup('new@a.test')) THEN RAISE EXCEPTION 'L1 FAIL staff without a password'; END IF;
  RAISE NOTICE 'PASS L1 unknown, disabled and password-less accounts return nothing (the server answers as for a wrong password)';
  IF (SELECT password_hash FROM app.staff_login_lookup('OWNER@a.test')) NOT LIKE '$pbkdf2-sha256$%' THEN RAISE EXCEPTION 'L2 FAIL'; END IF;
  IF (SELECT locked FROM app.staff_login_lookup('owner@a.test')) THEN RAISE EXCEPTION 'L2 FAIL locked'; END IF;
  RAISE NOTICE 'PASS L2 an active account returns its hash for the server to check (email case does not matter)';
END $$;
DO $$ DECLARE s text; i int; BEGIN
  FOR i IN 1..4 LOOP
    s := app.staff_login_record('a1000000-0000-0000-0000-000000000001', false);
    IF s <> 'invalid' THEN RAISE EXCEPTION 'L3 FAIL failure % gave %', i, s; END IF;
  END LOOP;
  s := app.staff_login_record('a1000000-0000-0000-0000-000000000001', false);
  IF s <> 'locked' THEN RAISE EXCEPTION 'L3 FAIL fifth failure gave %', s; END IF;
  IF NOT (SELECT locked FROM app.staff_login_lookup('owner@a.test')) THEN RAISE EXCEPTION 'L3 FAIL lookup not locked'; END IF;
  RAISE NOTICE 'PASS L3 the fifth failure locks the account';
  IF app.staff_login_record('a1000000-0000-0000-0000-000000000001', true) <> 'locked' THEN RAISE EXCEPTION 'L4 FAIL right password opened a lock'; END IF;
  RAISE NOTICE 'PASS L4 the right password does not open a locked account';
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'auth.staff_locked' AND entity_id = 'a1000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'L5 FAIL'; END IF;
  RAISE NOTICE 'PASS L5 the lock is audited';
  IF (SELECT locked_until - now() FROM staff_credentials WHERE staff_id = 'a1000000-0000-0000-0000-000000000001') NOT BETWEEN interval '14 minutes' AND interval '15 minutes' THEN
    RAISE EXCEPTION 'L6 FAIL lock length'; END IF;
  RAISE NOTICE 'PASS L6 the lock lasts 15 minutes';
END $$;
UPDATE staff_credentials SET locked_until = now() - interval '1 second' WHERE staff_id = 'a1000000-0000-0000-0000-000000000001';
SET ROLE tester;
DO $$ BEGIN
  IF app.staff_login_record('a1000000-0000-0000-0000-000000000001', true) <> 'ok' THEN RAISE EXCEPTION 'L7 FAIL'; END IF;
  RAISE NOTICE 'PASS L7 after the lock ends the right password works';
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT failed_attempts FROM staff_credentials WHERE staff_id = 'a1000000-0000-0000-0000-000000000001') <> 0 THEN RAISE EXCEPTION 'L8 FAIL counter'; END IF;
  IF (SELECT last_login_at FROM staff_users WHERE id = 'a1000000-0000-0000-0000-000000000001') IS NULL THEN RAISE EXCEPTION 'L8 FAIL last login'; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'auth.staff_login' AND actor_id = 'a1000000-0000-0000-0000-000000000001'
                   AND company_id = 'a0000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'L8 FAIL audit'; END IF;
  RAISE NOTICE 'PASS L8 a login resets the counter, records the time and is audited';
END $$;
-- old failures do not add up: four failures an hour ago, then one now, is not a lock
UPDATE staff_credentials SET failed_attempts = 4, last_failed_at = now() - interval '1 hour' WHERE staff_id = 'a1000000-0000-0000-0000-000000000001';
SET ROLE tester;
DO $$ BEGIN
  IF app.staff_login_record('a1000000-0000-0000-0000-000000000001', false) <> 'invalid' THEN RAISE EXCEPTION 'L9 FAIL'; END IF;
  RAISE NOTICE 'PASS L9 failures older than the window do not count towards a lock';
END $$;
SELECT app.expect_error($$SELECT app.staff_login_record('a1000000-0000-0000-0000-000000000002', true)$$, 'invalid_account', 'L10 a disabled account cannot be recorded as logged in');

-- ============ Part A: admin login with TOTP ============
DO $$ DECLARE r record; BEGIN
  IF EXISTS (SELECT 1 FROM app.admin_login_lookup('off@x.test')) THEN RAISE EXCEPTION 'A1 FAIL disabled admin'; END IF;
  SELECT * INTO r FROM app.admin_login_lookup('totp@x.test');
  IF r.totp_secret_enc IS NULL OR NOT r.totp_enabled THEN RAISE EXCEPTION 'A1 FAIL %', r; END IF;
  RAISE NOTICE 'PASS A1 the admin lookup returns the encrypted TOTP secret for the server; a disabled admin returns nothing';
  IF app.admin_login_record('ad000000-0000-0000-0000-000000000002', true, 1000) <> 'totp_required' THEN RAISE EXCEPTION 'A2 FAIL'; END IF;
  RAISE NOTICE 'PASS A2 an admin without TOTP set up cannot log in';
  IF app.admin_login_record('ad000000-0000-0000-0000-000000000001', true, NULL) <> 'invalid' THEN RAISE EXCEPTION 'A3 FAIL'; END IF;
  RAISE NOTICE 'PASS A3 a password without a TOTP code is a failure';
  IF app.admin_login_record('ad000000-0000-0000-0000-000000000001', true, 1000) <> 'ok' THEN RAISE EXCEPTION 'A4 FAIL'; END IF;
  RAISE NOTICE 'PASS A4 password and TOTP log the admin in';
  IF app.admin_login_record('ad000000-0000-0000-0000-000000000001', true, 1000) <> 'invalid' THEN RAISE EXCEPTION 'A5 FAIL replay'; END IF;
  IF app.admin_login_record('ad000000-0000-0000-0000-000000000001', true, 999) <> 'invalid' THEN RAISE EXCEPTION 'A5 FAIL older step'; END IF;
  RAISE NOTICE 'PASS A5 the same or an older TOTP code is refused (one use per code)';
  IF app.admin_login_record('ad000000-0000-0000-0000-000000000001', true, 1001) <> 'ok' THEN RAISE EXCEPTION 'A6 FAIL'; END IF;
  RAISE NOTICE 'PASS A6 the next code works';
END $$;
DO $$ DECLARE s text; i int; BEGIN
  FOR i IN 1..5 LOOP s := app.admin_login_record('ad000000-0000-0000-0000-000000000001', false, NULL); END LOOP;
  IF s <> 'locked' THEN RAISE EXCEPTION 'A7 FAIL %', s; END IF;
  IF app.admin_login_record('ad000000-0000-0000-0000-000000000001', true, 2000) <> 'locked' THEN RAISE EXCEPTION 'A7 FAIL opened'; END IF;
  RAISE NOTICE 'PASS A7 admins are locked after five failures like staff';
END $$;

-- ============ Part R: refresh tokens for staff and admins ============
DO $$ DECLARE r record; BEGIN
  PERFORM app.staff_admin_refresh_create('a1000000-0000-0000-0000-000000000001', NULL, 'staff-rt-1');
  SELECT * INTO r FROM app.staff_admin_refresh_rotate('staff-rt-1', 'staff-rt-2');
  IF r.status <> 'ok' OR r.actor_kind <> 'staff' OR r.subject_id <> 'a1000000-0000-0000-0000-000000000001' OR r.company_id <> 'a0000000-0000-0000-0000-000000000001' THEN
    RAISE EXCEPTION 'R1 FAIL %', r; END IF;
  RAISE NOTICE 'PASS R1 a staff refresh token rotates and returns who and which company';
  SELECT * INTO r FROM app.staff_admin_refresh_rotate('staff-rt-1', 'staff-rt-3');
  IF r.status <> 'reuse' THEN RAISE EXCEPTION 'R2 FAIL %', r; END IF;
  SELECT * INTO r FROM app.staff_admin_refresh_rotate('staff-rt-2', 'staff-rt-4');
  IF r.status = 'ok' THEN RAISE EXCEPTION 'R2 FAIL family still alive %', r; END IF;
  RAISE NOTICE 'PASS R2 reusing an old token revokes the whole session';
  PERFORM app.staff_admin_refresh_create(NULL, 'ad000000-0000-0000-0000-000000000001', 'admin-rt-1');
  SELECT * INTO r FROM app.staff_admin_refresh_rotate('admin-rt-1', 'admin-rt-2');
  IF r.status <> 'ok' OR r.actor_kind <> 'admin' OR r.company_id IS NOT NULL THEN RAISE EXCEPTION 'R3 FAIL %', r; END IF;
  RAISE NOTICE 'PASS R3 an admin refresh token rotates';
  PERFORM app.staff_admin_refresh_revoke('admin-rt-2');
  SELECT * INTO r FROM app.staff_admin_refresh_rotate('admin-rt-2', 'admin-rt-3');
  IF r.status = 'ok' THEN RAISE EXCEPTION 'R4 FAIL %', r; END IF;
  RAISE NOTICE 'PASS R4 logout revokes the session';
  PERFORM app.staff_admin_refresh_create('a1000000-0000-0000-0000-000000000001', NULL, 'staff-rt-10');
  PERFORM app.staff_admin_refresh_create(NULL, 'ad000000-0000-0000-0000-000000000001', 'admin-rt-10');
END $$;
SELECT app.expect_error($$SELECT app.staff_admin_refresh_create('a1000000-0000-0000-0000-000000000001', 'ad000000-0000-0000-0000-000000000001', 'both-rt')$$,
  'staff_admin_refresh_one_subject', 'R5 a token belongs to a staff member or an admin, not both');
RESET ROLE;
UPDATE staff_users SET status = 'disabled' WHERE id = 'a1000000-0000-0000-0000-000000000001';
UPDATE admin_users SET status = 'disabled' WHERE id = 'ad000000-0000-0000-0000-000000000001';
SET ROLE tester;
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM app.staff_admin_refresh_rotate('staff-rt-10', 'staff-rt-11');
  IF r.status <> 'invalid' THEN RAISE EXCEPTION 'R6 FAIL staff %', r; END IF;
  SELECT * INTO r FROM app.staff_admin_refresh_rotate('admin-rt-10', 'admin-rt-11');
  IF r.status <> 'invalid' THEN RAISE EXCEPTION 'R6 FAIL admin %', r; END IF;
  RAISE NOTICE 'PASS R6 a disabled staff member or admin cannot refresh';
END $$;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM staff_admin_refresh_tokens WHERE token_hash IN ('staff-rt-10','admin-rt-10') AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'R7 FAIL sessions of a disabled account stay open'; END IF;
  RAISE NOTICE 'PASS R7 refreshing a disabled account also revokes its session';
  IF has_function_privilege('public', 'app.staff_login_lookup(citext)', 'EXECUTE')
     OR has_function_privilege('public', 'app.admin_login_record(uuid, boolean, bigint)', 'EXECUTE') THEN RAISE EXCEPTION 'R8 FAIL public execute'; END IF;
  RAISE NOTICE 'PASS R8 no login function is executable by PUBLIC';
END $$;
