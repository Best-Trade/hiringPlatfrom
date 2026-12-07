-- Phase 2: staff login, admin login with TOTP, lockout, refresh-token rotation for staff and admins (security.md, D-04).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/staff_admin_auth_test.sql.
--
-- One authentication system, extended from migration 005:
-- * The server reads the password hash with *_login_lookup, checks the password (and the TOTP code for admins) itself, and
--   reports the result with *_login_record. The database counts failures: 5 within 15 minutes lock the account for 15 minutes.
--   The record functions return a status instead of raising, so the failure counter survives (a ROLLBACK would erase it).
-- * No account enumeration: lookup returns nothing for an unknown, disabled or password-less account, and the server then
--   checks against a dummy hash and answers exactly as for a wrong password.
-- * A TOTP code is accepted once: the admin's last accepted 30-second step is kept and must increase.
-- * Refresh tokens rotate on every use; reusing an old one revokes the family; a disabled account cannot refresh and its
--   session is revoked when it tries.

INSERT INTO app.platform_settings(key, value) VALUES
  ('login_max_failures',     '5'),
  ('login_failure_minutes',  '15'),
  ('login_lock_minutes',     '15'),
  ('staff_refresh_days',     '14'),
  ('admin_refresh_hours',    '12')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------
-- 1. Staff
-- ---------------------------------------------------------------------
CREATE FUNCTION app.staff_login_lookup(p_email citext)
RETURNS TABLE (staff_id uuid, company_id uuid, password_hash text, locked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT s.id, s.company_id, c.password_hash, coalesce(c.locked_until > now(), false)
    FROM app.staff_users s JOIN app.staff_credentials c ON c.staff_id = s.id
   WHERE s.email = p_email AND s.status = 'active'
$$;

-- status: ok | invalid | locked
CREATE FUNCTION app.staff_login_record(p_staff uuid, p_success boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE c app.staff_credentials; s app.staff_users; n int;
BEGIN
  SELECT * INTO s FROM app.staff_users WHERE id = p_staff;
  SELECT * INTO c FROM app.staff_credentials WHERE staff_id = p_staff FOR UPDATE;
  IF s.id IS NULL OR c.staff_id IS NULL OR s.status <> 'active' THEN RAISE EXCEPTION 'invalid_account'; END IF;
  IF c.locked_until > now() THEN RETURN 'locked'; END IF;
  IF p_success THEN
    UPDATE app.staff_credentials SET failed_attempts = 0, last_failed_at = NULL, locked_until = NULL WHERE staff_id = p_staff;
    UPDATE app.staff_users SET last_login_at = now() WHERE id = p_staff;
    INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
    VALUES ('staff', p_staff, s.company_id, 'auth.staff_login', 'staff_user', p_staff);
    RETURN 'ok';
  END IF;
  n := CASE WHEN c.last_failed_at > now() - make_interval(mins => app.setting_int('login_failure_minutes', 15))
            THEN c.failed_attempts + 1 ELSE 1 END;
  IF n >= app.setting_int('login_max_failures', 5) THEN
    UPDATE app.staff_credentials SET failed_attempts = 0, last_failed_at = now(),
           locked_until = now() + make_interval(mins => app.setting_int('login_lock_minutes', 15))
     WHERE staff_id = p_staff;
    INSERT INTO app.audit_log(actor_kind, company_id, action, entity_type, entity_id, reason)
    VALUES ('system', s.company_id, 'auth.staff_locked', 'staff_user', p_staff, 'too_many_failed_logins');
    RETURN 'locked';
  END IF;
  UPDATE app.staff_credentials SET failed_attempts = n, last_failed_at = now() WHERE staff_id = p_staff;
  RETURN 'invalid';
END $$;

-- ---------------------------------------------------------------------
-- 2. Admins (password + TOTP)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.admin_login_lookup(p_email citext)
RETURNS TABLE (admin_id uuid, password_hash text, totp_secret_enc bytea, totp_enabled boolean, locked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT a.id, c.password_hash, c.totp_secret_enc, c.totp_enabled_at IS NOT NULL, coalesce(c.locked_until > now(), false)
    FROM app.admin_users a JOIN app.admin_credentials c ON c.admin_id = a.id
   WHERE a.email = p_email AND a.status = 'active'
$$;

-- p_success: the password was right. p_totp_step: the 30-second step of the TOTP code the server verified (NULL = no valid code).
-- status: ok | invalid | locked | totp_required
CREATE FUNCTION app.admin_login_record(p_admin uuid, p_success boolean, p_totp_step bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE c app.admin_credentials; a app.admin_users; n int; good boolean;
BEGIN
  SELECT * INTO a FROM app.admin_users WHERE id = p_admin;
  SELECT * INTO c FROM app.admin_credentials WHERE admin_id = p_admin FOR UPDATE;
  IF a.id IS NULL OR c.admin_id IS NULL OR a.status <> 'active' THEN RAISE EXCEPTION 'invalid_account'; END IF;
  IF c.locked_until > now() THEN RETURN 'locked'; END IF;
  IF p_success AND c.totp_enabled_at IS NULL THEN RETURN 'totp_required'; END IF;
  good := p_success AND p_totp_step IS NOT NULL AND (c.totp_last_step IS NULL OR p_totp_step > c.totp_last_step);
  IF good THEN
    UPDATE app.admin_credentials SET failed_attempts = 0, last_failed_at = NULL, locked_until = NULL, totp_last_step = p_totp_step
     WHERE admin_id = p_admin;
    INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id) VALUES ('admin', p_admin, 'auth.admin_login', 'admin_user', p_admin);
    RETURN 'ok';
  END IF;
  n := CASE WHEN c.last_failed_at > now() - make_interval(mins => app.setting_int('login_failure_minutes', 15))
            THEN c.failed_attempts + 1 ELSE 1 END;
  IF n >= app.setting_int('login_max_failures', 5) THEN
    UPDATE app.admin_credentials SET failed_attempts = 0, last_failed_at = now(),
           locked_until = now() + make_interval(mins => app.setting_int('login_lock_minutes', 15))
     WHERE admin_id = p_admin;
    INSERT INTO app.audit_log(actor_kind, action, entity_type, entity_id, reason)
    VALUES ('system', 'auth.admin_locked', 'admin_user', p_admin, 'too_many_failed_logins');
    RETURN 'locked';
  END IF;
  UPDATE app.admin_credentials SET failed_attempts = n, last_failed_at = now() WHERE admin_id = p_admin;
  RETURN 'invalid';
END $$;

-- ---------------------------------------------------------------------
-- 3. Refresh tokens (staff and admins)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.staff_admin_refresh_create(p_staff uuid, p_admin uuid, p_token_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  INSERT INTO app.staff_admin_refresh_tokens(staff_id, admin_id, family_id, token_hash, expires_at)
  VALUES (p_staff, p_admin, gen_random_uuid(), p_token_hash,
          CASE WHEN p_admin IS NOT NULL THEN now() + make_interval(hours => app.setting_int('admin_refresh_hours', 12))
               ELSE now() + make_interval(days => app.setting_int('staff_refresh_days', 14)) END);
END $$;

-- status: ok | invalid | reuse. actor_kind staff (with company_id) or admin.
CREATE FUNCTION app.staff_admin_refresh_rotate(p_old_hash text, p_new_hash text)
RETURNS TABLE (status text, actor_kind text, subject_id uuid, company_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE t app.staff_admin_refresh_tokens; s app.staff_users; active boolean;
BEGIN
  SELECT * INTO t FROM app.staff_admin_refresh_tokens WHERE token_hash = p_old_hash FOR UPDATE;
  IF t.id IS NULL THEN RETURN QUERY SELECT 'invalid'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  IF t.rotated_at IS NOT NULL OR t.revoked_at IS NOT NULL THEN
    UPDATE app.staff_admin_refresh_tokens SET revoked_at = now() WHERE family_id = t.family_id AND revoked_at IS NULL;
    INSERT INTO app.audit_log(actor_kind, action, entity_type, entity_id, reason)
    VALUES ('system', 'auth.refresh_reuse', CASE WHEN t.admin_id IS NULL THEN 'staff_user' ELSE 'admin_user' END,
            coalesce(t.staff_id, t.admin_id), 'family_revoked');
    RETURN QUERY SELECT 'reuse'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;
  IF t.staff_id IS NOT NULL THEN
    SELECT * INTO s FROM app.staff_users WHERE id = t.staff_id;
    active := s.status = 'active';
  ELSE
    active := EXISTS (SELECT 1 FROM app.admin_users a WHERE a.id = t.admin_id AND a.status = 'active');
  END IF;
  IF NOT coalesce(active, false) THEN
    UPDATE app.staff_admin_refresh_tokens SET revoked_at = now() WHERE family_id = t.family_id AND revoked_at IS NULL;
    RETURN QUERY SELECT 'invalid'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN;
  END IF;
  IF t.expires_at <= now() THEN RETURN QUERY SELECT 'invalid'::text, NULL::text, NULL::uuid, NULL::uuid; RETURN; END IF;
  UPDATE app.staff_admin_refresh_tokens SET rotated_at = now() WHERE id = t.id;
  INSERT INTO app.staff_admin_refresh_tokens(staff_id, admin_id, family_id, token_hash, expires_at)
  VALUES (t.staff_id, t.admin_id, t.family_id, p_new_hash, t.expires_at);     -- one maximum age per session
  RETURN QUERY SELECT 'ok'::text, CASE WHEN t.staff_id IS NOT NULL THEN 'staff' ELSE 'admin' END,
                      coalesce(t.staff_id, t.admin_id), s.company_id;
END $$;

CREATE FUNCTION app.staff_admin_refresh_revoke(p_token_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  UPDATE app.staff_admin_refresh_tokens SET revoked_at = now()
   WHERE revoked_at IS NULL AND family_id = (SELECT family_id FROM app.staff_admin_refresh_tokens WHERE token_hash = p_token_hash)
$$;

-- Scheduled job: forget expired staff and admin tokens (candidates: app.purge_auth_artifacts).
CREATE FUNCTION app.purge_staff_admin_tokens() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- allow-destructive: removes refresh tokens that expired a week ago or more; nothing else
  DELETE FROM app.staff_admin_refresh_tokens WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE EXECUTE ON FUNCTION app.staff_login_lookup(citext), app.staff_login_record(uuid, boolean), app.admin_login_lookup(citext),
  app.admin_login_record(uuid, boolean, bigint), app.staff_admin_refresh_create(uuid, uuid, text),
  app.staff_admin_refresh_rotate(text, text), app.staff_admin_refresh_revoke(text), app.purge_staff_admin_tokens() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_login_lookup(citext), app.staff_login_record(uuid, boolean), app.admin_login_lookup(citext),
  app.admin_login_record(uuid, boolean, bigint), app.staff_admin_refresh_create(uuid, uuid, text),
  app.staff_admin_refresh_rotate(text, text), app.staff_admin_refresh_revoke(text) TO app_user;
GRANT EXECUTE ON FUNCTION app.purge_staff_admin_tokens() TO app_jobs;
