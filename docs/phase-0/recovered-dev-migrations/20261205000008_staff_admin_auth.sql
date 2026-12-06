-- Recovered read-only from the hiringplatform-dev migration history on 2026-12-06. Not part of this repository chain; kept for review.
-- =====================================================================
-- Staff and admin sign-in: email and password, plus TOTP for admins.
-- Reference: openapi.yaml (staffLogin) and docs/architecture/security.md.
--
-- As in 005:
--  * The tables are closed to app_user. Functions are the only way in.
--  * Passwords arrive already hashed (scrypt, D-14) and TOTP secrets already encrypted. The database
--    never sees either in the clear.
--  * A refused attempt is returned as a status, not raised, so that its count survives.
--
-- Sign-in is two transactions: staff_login_begin records the attempt and returns what the server
-- needs to check it; the server hashes outside any transaction; staff_login_succeed opens the session.
-- An attempt that is never confirmed stays recorded as a failure, so parallel guesses are counted
-- before any of them is hashed.
--
-- One address signs in as one account. If it belongs to an admin and to a staff member, it is the
-- admin's, so that inviting an address to a company can never take over an admin's sign-in.
--
-- Setting a password or a TOTP secret is for the table owner only. How a person receives their first
-- one is not specified yet (decision O-13), so no API operation calls these two functions.
-- =====================================================================
SET search_path = app, public;

INSERT INTO platform_settings(key, value) VALUES
  ('staff_login_max_failures',     '5'),    -- per address, within the lock window
  ('staff_login_lock_minutes',     '15'),
  ('staff_login_ip_failures_hour', '30')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE auth_credentials (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id        uuid UNIQUE REFERENCES staff_users(id) ON DELETE CASCADE,
  admin_id        uuid UNIQUE REFERENCES admin_users(id) ON DELETE CASCADE,
  password_hash   text NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
  totp_secret_enc text CHECK (totp_secret_enc LIKE 'v1.%'),
  totp_last_step  bigint,                               -- a code is accepted once
  password_set_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(staff_id, admin_id) = 1),
  CHECK (admin_id IS NULL OR totp_secret_enc IS NOT NULL)
);

-- Every row is an attempt that has not succeeded. A success removes the rows of its address.
CREATE TABLE auth_login_attempts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      citext NOT NULL,
  ip_hash    text,
  staff_id   uuid REFERENCES staff_users(id) ON DELETE CASCADE,
  admin_id   uuid REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(staff_id, admin_id) <= 1)
);
CREATE INDEX ON auth_login_attempts(email, created_at);
CREATE INDEX ON auth_login_attempts(ip_hash, created_at) WHERE ip_hash IS NOT NULL;

CREATE TABLE auth_staff_refresh_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id      uuid REFERENCES staff_users(id) ON DELETE CASCADE,
  admin_id      uuid REFERENCES admin_users(id) ON DELETE CASCADE,
  family_id     uuid NOT NULL,
  token_hash    text NOT NULL UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  rotated_at    timestamptz,
  revoked_at    timestamptz,
  grace_used_at timestamptz,
  CHECK (num_nonnulls(staff_id, admin_id) = 1)
);
CREATE INDEX ON auth_staff_refresh_tokens(family_id);
CREATE INDEX ON auth_staff_refresh_tokens(staff_id) WHERE staff_id IS NOT NULL;
CREATE INDEX ON auth_staff_refresh_tokens(admin_id) WHERE admin_id IS NOT NULL;

ALTER TABLE auth_credentials ENABLE ROW LEVEL SECURITY;          ALTER TABLE auth_credentials FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_login_attempts ENABLE ROW LEVEL SECURITY;       ALTER TABLE auth_login_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_staff_refresh_tokens ENABLE ROW LEVEL SECURITY; ALTER TABLE auth_staff_refresh_tokens FORCE ROW LEVEL SECURITY;
-- No policies and no grants.

-- status: ok | locked. With 'ok', actor_kind is NULL when there is no account that can sign in; the
-- server then does the same work against a dummy hash, so that the two cases look alike.
CREATE FUNCTION app.staff_login_begin(p_email text, p_ip_hash text DEFAULT NULL)
RETURNS TABLE (status text, attempt_id uuid, actor_kind text, actor_id uuid, company_id uuid, password_hash text, totp_secret_enc text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  v_email   citext := p_email;
  v_window  interval := make_interval(mins => app.setting_int('staff_login_lock_minutes', 15));
  v_staff   uuid;
  v_admin   uuid;
  v_company uuid;
  v_hash    text;
  v_totp    text;
  v_attempt uuid;
BEGIN
  -- Two key spaces, always taken in this order.
  PERFORM pg_advisory_xact_lock(1, hashtext(lower(p_email)));
  IF p_ip_hash IS NOT NULL THEN PERFORM pg_advisory_xact_lock(2, hashtext(p_ip_hash)); END IF;

  SELECT a.id INTO v_admin FROM app.admin_users a WHERE a.email = v_email;
  IF v_admin IS NULL THEN
    SELECT s.id, s.company_id INTO v_staff, v_company FROM app.staff_users s WHERE s.email = v_email;
  END IF;

  IF (SELECT count(*) FROM app.auth_login_attempts t WHERE t.email = v_email AND t.created_at > now() - v_window)
       >= app.setting_int('staff_login_max_failures', 5)
     OR (p_ip_hash IS NOT NULL AND
         (SELECT count(*) FROM app.auth_login_attempts t WHERE t.ip_hash = p_ip_hash AND t.created_at > now() - interval '1 hour')
           >= app.setting_int('staff_login_ip_failures_hour', 30)) THEN
    -- One audit row per account and window, however many requests arrive.
    IF coalesce(v_admin, v_staff) IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM app.audit_log l WHERE l.action = 'auth.login_locked' AND l.entity_id = coalesce(v_admin, v_staff) AND l.at > now() - v_window) THEN
      INSERT INTO app.audit_log(actor_kind, company_id, action, entity_type, entity_id, reason)
      VALUES ('system', v_company, 'auth.login_locked', CASE WHEN v_admin IS NULL THEN 'staff' ELSE 'admin' END,
              coalesce(v_admin, v_staff), 'too_many_failures');
    END IF;
    RETURN QUERY SELECT 'locked'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid, NULL::text, NULL::text;
    RETURN;
  END IF;

  IF v_admin IS NOT NULL THEN
    SELECT c.password_hash, c.totp_secret_enc INTO v_hash, v_totp
      FROM app.auth_credentials c JOIN app.admin_users a ON a.id = c.admin_id
     WHERE c.admin_id = v_admin AND a.status = 'active';
  ELSIF v_staff IS NOT NULL THEN
    SELECT c.password_hash INTO v_hash
      FROM app.auth_credentials c JOIN app.staff_users s ON s.id = c.staff_id
     WHERE c.staff_id = v_staff AND s.status = 'active';
  END IF;
  IF v_hash IS NULL THEN v_staff := NULL; v_admin := NULL; v_company := NULL; END IF;

  INSERT INTO app.auth_login_attempts(email, ip_hash, staff_id, admin_id)
  VALUES (v_email, p_ip_hash, v_staff, v_admin) RETURNING auth_login_attempts.id INTO v_attempt;

  RETURN QUERY SELECT 'ok'::text, v_attempt,
    CASE WHEN v_admin IS NOT NULL THEN 'admin' WHEN v_staff IS NOT NULL THEN 'staff' END,
    coalesce(v_admin, v_staff), v_company, v_hash, v_totp;
END $$;

-- The server has checked the password (and the TOTP code). Opens the session. status: ok | invalid
CREATE FUNCTION app.staff_login_succeed(p_attempt uuid, p_token_hash text, p_totp_step bigint DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  att       app.auth_login_attempts;
  v_company uuid;
BEGIN
  SELECT * INTO att FROM app.auth_login_attempts t WHERE t.id = p_attempt FOR UPDATE;
  IF att.id IS NULL OR att.created_at < now() - interval '5 minutes' THEN RETURN 'invalid'; END IF;

  IF att.admin_id IS NOT NULL THEN
    IF p_totp_step IS NULL THEN RETURN 'invalid'; END IF;
    UPDATE app.auth_credentials c SET totp_last_step = p_totp_step
      FROM app.admin_users a
     WHERE c.admin_id = att.admin_id AND a.id = c.admin_id AND a.status = 'active'
       AND (c.totp_last_step IS NULL OR c.totp_last_step < p_totp_step);
    IF NOT FOUND THEN RETURN 'invalid'; END IF;          -- disabled meanwhile, or the code was used before
  ELSIF att.staff_id IS NOT NULL THEN
    UPDATE app.staff_users s SET last_login_at = now()
     WHERE s.id = att.staff_id AND s.status = 'active' RETURNING s.company_id INTO v_company;
    IF NOT FOUND THEN RETURN 'invalid'; END IF;
  ELSE
    RETURN 'invalid';
  END IF;

  INSERT INTO app.auth_staff_refresh_tokens(staff_id, admin_id, family_id, token_hash, expires_at)
  VALUES (att.staff_id, att.admin_id, gen_random_uuid(), p_token_hash,
          now() + make_interval(days => app.setting_int('refresh_token_days', 30)));
  DELETE FROM app.auth_login_attempts t WHERE t.email = att.email;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES (CASE WHEN att.admin_id IS NULL THEN 'staff' ELSE 'admin' END, coalesce(att.admin_id, att.staff_id), v_company,
          'auth.login', CASE WHEN att.admin_id IS NULL THEN 'staff' ELSE 'admin' END, coalesce(att.admin_id, att.staff_id));
  RETURN 'ok';
END $$;

-- Same rules as refresh_rotate (005, 007). status: ok | invalid | reuse
CREATE FUNCTION app.staff_refresh_rotate(p_old_hash text, p_new_hash text)
RETURNS TABLE (status text, actor_kind text, actor_id uuid, company_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  t         app.auth_staff_refresh_tokens;
  grace     int := app.setting_int('refresh_reuse_grace_seconds', 10);
  in_grace  boolean := false;
  v_kind    text;
  v_company uuid;
BEGIN
  SELECT * INTO t FROM app.auth_staff_refresh_tokens x WHERE x.token_hash = p_old_hash FOR UPDATE;
  IF t.id IS NULL THEN RETURN QUERY SELECT 'invalid'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  v_kind := CASE WHEN t.admin_id IS NULL THEN 'staff' ELSE 'admin' END;

  IF t.rotated_at IS NOT NULL OR t.revoked_at IS NOT NULL THEN
    in_grace := t.revoked_at IS NULL AND t.grace_used_at IS NULL AND grace > 0
                AND t.rotated_at > now() - make_interval(secs => grace);
    IF NOT in_grace THEN
      UPDATE app.auth_staff_refresh_tokens x SET revoked_at = now() WHERE x.family_id = t.family_id AND x.revoked_at IS NULL;
      INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
      VALUES ('system', coalesce(t.admin_id, t.staff_id), (SELECT s.company_id FROM app.staff_users s WHERE s.id = t.staff_id),
              'auth.refresh_reuse', v_kind, coalesce(t.admin_id, t.staff_id), 'family_revoked');
      RETURN QUERY SELECT 'reuse'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN;
    END IF;
  END IF;

  IF t.expires_at <= now() THEN RETURN QUERY SELECT 'invalid'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN; END IF;

  IF t.admin_id IS NULL THEN
    SELECT s.company_id INTO v_company FROM app.staff_users s WHERE s.id = t.staff_id AND s.status = 'active';
  ELSE
    PERFORM 1 FROM app.admin_users a WHERE a.id = t.admin_id AND a.status = 'active';
  END IF;
  IF NOT FOUND THEN                                      -- a disabled account loses its sessions
    UPDATE app.auth_staff_refresh_tokens x SET revoked_at = now() WHERE x.family_id = t.family_id AND x.revoked_at IS NULL;
    RETURN QUERY SELECT 'invalid'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;

  IF in_grace THEN
    UPDATE app.auth_staff_refresh_tokens x SET grace_used_at = now() WHERE x.id = t.id;
    INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
    VALUES ('system', coalesce(t.admin_id, t.staff_id), v_company, 'auth.refresh_grace', v_kind,
            coalesce(t.admin_id, t.staff_id), 'reused_within_grace');
  ELSE
    UPDATE app.auth_staff_refresh_tokens x SET rotated_at = now() WHERE x.id = t.id;
  END IF;
  INSERT INTO app.auth_staff_refresh_tokens(staff_id, admin_id, family_id, token_hash, expires_at)
  VALUES (t.staff_id, t.admin_id, t.family_id, p_new_hash, t.expires_at);
  RETURN QUERY SELECT 'ok'::text, v_kind, coalesce(t.admin_id, t.staff_id), v_company;
END $$;

CREATE FUNCTION app.staff_refresh_revoke(p_token_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  UPDATE app.auth_staff_refresh_tokens SET revoked_at = now()
   WHERE revoked_at IS NULL AND family_id = (SELECT family_id FROM app.auth_staff_refresh_tokens WHERE token_hash = p_token_hash)
$$;

-- The admin counterpart of current_staff_role(): NULL unless the session's admin is still active.
CREATE FUNCTION app.current_admin_role() RETURNS admin_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT a.role FROM app.admin_users a
   WHERE a.id = app.current_user_id() AND a.status = 'active' AND app.ctx('actor_kind') = 'admin'
$$;

-- Owner only. A new password or secret ends every session of the account and lifts its lock.
CREATE FUNCTION app.set_staff_password(p_staff uuid, p_password_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE v app.staff_users;
BEGIN
  SELECT * INTO v FROM app.staff_users s WHERE s.id = p_staff;
  IF v.id IS NULL THEN RAISE EXCEPTION 'staff_not_found'; END IF;
  INSERT INTO app.auth_credentials(staff_id, password_hash) VALUES (p_staff, p_password_hash)
  ON CONFLICT (staff_id) DO UPDATE SET password_hash = excluded.password_hash, password_set_at = now();
  UPDATE app.auth_staff_refresh_tokens x SET revoked_at = now() WHERE x.staff_id = p_staff AND x.revoked_at IS NULL;
  DELETE FROM app.auth_login_attempts t WHERE t.email = v.email;
  INSERT INTO app.audit_log(actor_kind, company_id, action, entity_type, entity_id)
  VALUES ('system', v.company_id, 'auth.password_set', 'staff', p_staff);
END $$;

CREATE FUNCTION app.set_admin_credentials(p_admin uuid, p_password_hash text, p_totp_secret_enc text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE v app.admin_users;
BEGIN
  SELECT * INTO v FROM app.admin_users a WHERE a.id = p_admin;
  IF v.id IS NULL THEN RAISE EXCEPTION 'admin_not_found'; END IF;
  INSERT INTO app.auth_credentials(admin_id, password_hash, totp_secret_enc) VALUES (p_admin, p_password_hash, p_totp_secret_enc)
  ON CONFLICT (admin_id) DO UPDATE SET password_hash = excluded.password_hash, totp_secret_enc = excluded.totp_secret_enc,
                                       totp_last_step = NULL, password_set_at = now();
  UPDATE app.auth_staff_refresh_tokens x SET revoked_at = now() WHERE x.admin_id = p_admin AND x.revoked_at IS NULL;
  DELETE FROM app.auth_login_attempts t WHERE t.email = v.email;
  INSERT INTO app.audit_log(actor_kind, action, entity_type, entity_id) VALUES ('system', 'auth.password_set', 'admin', p_admin);
END $$;

CREATE OR REPLACE FUNCTION app.purge_auth_artifacts() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a int; b int; c int; d int;
BEGIN
  DELETE FROM app.otp_challenges WHERE created_at < now() - interval '1 day';
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM app.auth_refresh_tokens WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS b = ROW_COUNT;
  DELETE FROM app.auth_login_attempts WHERE created_at < now() - interval '1 day';
  GET DIAGNOSTICS c = ROW_COUNT;
  DELETE FROM app.auth_staff_refresh_tokens WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS d = ROW_COUNT;
  RETURN a + b + c + d;
END $$;

REVOKE EXECUTE ON FUNCTION app.staff_login_begin(text, text), app.staff_login_succeed(uuid, text, bigint),
       app.staff_refresh_rotate(text, text), app.staff_refresh_revoke(text), app.current_admin_role(),
       app.set_staff_password(uuid, text), app.set_admin_credentials(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_login_begin(text, text), app.staff_login_succeed(uuid, text, bigint),
      app.staff_refresh_rotate(text, text), app.staff_refresh_revoke(text), app.current_admin_role() TO app_user;
