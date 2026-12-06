-- Recovered read-only from the hiringplatform-dev migration history on 2026-12-06. Not part of this repository chain; kept for review.
-- =====================================================================
-- First password for staff, and a shorter admin session (decisions O-13, O-14).
--
-- Staff receive a one-time, expiring link by email. The database stores the hash of its token only.
--  * Only an admin, or the owner of the member's company, can have a link issued.
--  * A link is never a password reset: an account that already has a password gets none. Otherwise
--    an owner could take over a colleague's account.
--  * Admins are not set up this way. An operator creates them with the migration credentials
--    (apps/api/scripts/create-admin.ts).
-- =====================================================================
SET search_path = app, public;

INSERT INTO platform_settings(key, value) VALUES
  ('staff_invite_hours',        '72'),
  ('staff_invites_per_hour',    '5'),      -- per member: limits the mail one address can receive
  ('admin_refresh_token_days',  '1')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE auth_setup_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id   uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz                                -- accepted, or replaced by a newer link
);
CREATE INDEX ON auth_setup_tokens(staff_id, created_at);
ALTER TABLE auth_setup_tokens ENABLE ROW LEVEL SECURITY; ALTER TABLE auth_setup_tokens FORCE ROW LEVEL SECURITY;
-- No policies and no grants.

-- status: ok | already_active
CREATE FUNCTION app.staff_invite_issue(p_staff uuid, p_token_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE s app.staff_users;
BEGIN
  SELECT * INTO s FROM app.staff_users x WHERE x.id = p_staff FOR UPDATE;
  IF app.ctx('actor_kind') = 'admin' THEN
    PERFORM app.require_admin();
  ELSIF app.ctx('actor_kind') IS DISTINCT FROM 'staff'
        OR app.current_staff_role() IS DISTINCT FROM 'company_owner'
        OR s.company_id IS DISTINCT FROM app.current_company() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF s.id IS NULL THEN RAISE EXCEPTION 'staff_not_found'; END IF;
  -- Sign-in gives an address shared with an admin to the admin, so this member could never sign in.
  IF EXISTS (SELECT 1 FROM app.admin_users a WHERE a.email = s.email) THEN RAISE EXCEPTION 'email_in_use'; END IF;
  IF s.status <> 'active' OR EXISTS (SELECT 1 FROM app.auth_credentials c WHERE c.staff_id = p_staff) THEN
    RETURN 'already_active';
  END IF;
  IF (SELECT count(*) FROM app.auth_setup_tokens t WHERE t.staff_id = p_staff AND t.created_at > now() - interval '1 hour')
       >= app.setting_int('staff_invites_per_hour', 5) THEN
    RAISE EXCEPTION 'too_many_requests';
  END IF;
  UPDATE app.auth_setup_tokens t SET used_at = now() WHERE t.staff_id = p_staff AND t.used_at IS NULL;
  INSERT INTO app.auth_setup_tokens(staff_id, token_hash, expires_at)
  VALUES (p_staff, p_token_hash, now() + make_interval(hours => app.setting_int('staff_invite_hours', 72)));
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES (app.ctx('actor_kind'), app.current_user_id(), s.company_id, 'auth.invite', 'staff', p_staff);
  RETURN 'ok';
END $$;

-- Whether a link can still be used. Asked before the server spends time hashing a password.
CREATE FUNCTION app.staff_setup_usable(p_token_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.auth_setup_tokens t JOIN app.staff_users s ON s.id = t.staff_id
     WHERE t.token_hash = p_token_hash AND t.used_at IS NULL AND t.expires_at > now() AND s.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM app.auth_credentials c WHERE c.staff_id = t.staff_id))
$$;

-- status: ok | invalid
CREATE FUNCTION app.staff_setup_accept(p_token_hash text, p_password_hash text, p_full_name text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  t app.auth_setup_tokens;
  s app.staff_users;
BEGIN
  SELECT * INTO t FROM app.auth_setup_tokens x WHERE x.token_hash = p_token_hash FOR UPDATE;
  IF t.id IS NULL OR t.used_at IS NOT NULL OR t.expires_at <= now() THEN RETURN 'invalid'; END IF;
  SELECT * INTO s FROM app.staff_users x WHERE x.id = t.staff_id AND x.status = 'active' FOR UPDATE;
  IF s.id IS NULL THEN RETURN 'invalid'; END IF;
  INSERT INTO app.auth_credentials(staff_id, password_hash) VALUES (s.id, p_password_hash) ON CONFLICT (staff_id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'invalid'; END IF;
  UPDATE app.staff_users x SET full_name = p_full_name WHERE x.id = s.id;
  UPDATE app.auth_setup_tokens x SET used_at = now() WHERE x.id = t.id;
  DELETE FROM app.auth_login_attempts a WHERE a.email = s.email;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', s.id, s.company_id, 'auth.password_set', 'staff', s.id);
  RETURN 'ok';
END $$;

-- As in 008, with the admin's own session length.
CREATE OR REPLACE FUNCTION app.staff_login_succeed(p_attempt uuid, p_token_hash text, p_totp_step bigint DEFAULT NULL) RETURNS text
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
          now() + make_interval(days => CASE WHEN att.admin_id IS NULL THEN app.setting_int('refresh_token_days', 30)
                                             ELSE app.setting_int('admin_refresh_token_days', 1) END));
  DELETE FROM app.auth_login_attempts t WHERE t.email = att.email;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES (CASE WHEN att.admin_id IS NULL THEN 'staff' ELSE 'admin' END, coalesce(att.admin_id, att.staff_id), v_company,
          'auth.login', CASE WHEN att.admin_id IS NULL THEN 'staff' ELSE 'admin' END, coalesce(att.admin_id, att.staff_id));
  RETURN 'ok';
END $$;

CREATE OR REPLACE FUNCTION app.purge_auth_artifacts() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a int; b int; c int; d int; e int;
BEGIN
  DELETE FROM app.otp_challenges WHERE created_at < now() - interval '1 day';
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM app.auth_refresh_tokens WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS b = ROW_COUNT;
  DELETE FROM app.auth_login_attempts WHERE created_at < now() - interval '1 day';
  GET DIAGNOSTICS c = ROW_COUNT;
  DELETE FROM app.auth_staff_refresh_tokens WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS d = ROW_COUNT;
  DELETE FROM app.auth_setup_tokens WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS e = ROW_COUNT;
  RETURN a + b + c + d + e;
END $$;

REVOKE EXECUTE ON FUNCTION app.staff_invite_issue(uuid, text), app.staff_setup_usable(text),
       app.staff_setup_accept(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_invite_issue(uuid, text), app.staff_setup_usable(text),
      app.staff_setup_accept(text, text, text) TO app_user;
