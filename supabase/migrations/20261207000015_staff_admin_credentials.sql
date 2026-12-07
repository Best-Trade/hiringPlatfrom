-- Phase 2: staff and admin credential tables, and the active-admin check (docs/architecture/security.md).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/staff_admin_credentials_test.sql.
--
-- * Credentials and staff/admin refresh tokens live in new tables closed to app_user (no grant, no policy), reached only through
--   SECURITY DEFINER functions, as migration 005 does for candidates. The login functions come with migration 016.
-- * Only a password hash in PHC string format is stored. The server hashes (the algorithm is chosen on the target runtime; native
--   add-ons do not load on Workers). The TOTP secret is encrypted by the server before it reaches the database.
-- * Authorization layer 2 for admins: app.is_admin() now honours an admin context only while that admin exists and is active,
--   so disabling an admin takes effect on their next request, before their token expires. The system context is unchanged.

-- ---------------------------------------------------------------------
-- 1. Credentials
-- ---------------------------------------------------------------------
CREATE TABLE app.staff_credentials (
  staff_id            uuid PRIMARY KEY REFERENCES app.staff_users(id) ON DELETE CASCADE,
  password_hash       text NOT NULL CONSTRAINT staff_credentials_hash_phc CHECK (password_hash ~ '^\$(pbkdf2-sha256|argon2id|scrypt)\$\S{40,}$'),
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  failed_attempts     smallint NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  last_failed_at      timestamptz,
  locked_until        timestamptz
);

CREATE TABLE app.admin_credentials (
  admin_id            uuid PRIMARY KEY REFERENCES app.admin_users(id) ON DELETE CASCADE,
  password_hash       text NOT NULL CONSTRAINT admin_credentials_hash_phc CHECK (password_hash ~ '^\$(pbkdf2-sha256|argon2id|scrypt)\$\S{40,}$'),
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  totp_secret_enc     bytea,                        -- encrypted by the server (AES-GCM); the database never sees the secret
  totp_enabled_at     timestamptz,
  totp_last_step      bigint,                       -- the last accepted 30-second step: a code is accepted once
  failed_attempts     smallint NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  last_failed_at      timestamptz,
  locked_until        timestamptz,
  CONSTRAINT admin_credentials_totp_enabled CHECK (totp_enabled_at IS NULL OR totp_secret_enc IS NOT NULL)
);

-- Refresh tokens of staff and admins (candidates keep auth_refresh_tokens). Same rotation design: one family per login,
-- a reused token revokes the family.
CREATE TABLE app.staff_admin_refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id    uuid REFERENCES app.staff_users(id) ON DELETE CASCADE,
  admin_id    uuid REFERENCES app.admin_users(id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  rotated_at  timestamptz,
  revoked_at  timestamptz,
  CONSTRAINT staff_admin_refresh_one_subject CHECK ((staff_id IS NULL) <> (admin_id IS NULL))
);
CREATE INDEX ON app.staff_admin_refresh_tokens(family_id);
CREATE INDEX ON app.staff_admin_refresh_tokens(staff_id) WHERE staff_id IS NOT NULL;
CREATE INDEX ON app.staff_admin_refresh_tokens(admin_id) WHERE admin_id IS NOT NULL;

ALTER TABLE app.staff_credentials ENABLE ROW LEVEL SECURITY;          ALTER TABLE app.staff_credentials FORCE ROW LEVEL SECURITY;
ALTER TABLE app.admin_credentials ENABLE ROW LEVEL SECURITY;          ALTER TABLE app.admin_credentials FORCE ROW LEVEL SECURITY;
ALTER TABLE app.staff_admin_refresh_tokens ENABLE ROW LEVEL SECURITY; ALTER TABLE app.staff_admin_refresh_tokens FORCE ROW LEVEL SECURITY;
-- no policies and no grants: app_user never reads or writes these tables, only the functions of migration 016 do
REVOKE ALL ON app.staff_credentials, app.admin_credentials, app.staff_admin_refresh_tokens FROM app_user;

-- ---------------------------------------------------------------------
-- 2. Active-admin check. Every policy that says app.is_admin() now requires an active admin row for an admin context.
--    SECURITY DEFINER so it can read admin_users (whose own policy calls it) without recursion.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT CASE app.ctx('actor_kind')
           WHEN 'system' THEN true
           WHEN 'admin' THEN EXISTS (SELECT 1 FROM app.admin_users a WHERE a.id = app.current_user_id() AND a.status = 'active')
           ELSE false
         END
$$;
REVOKE EXECUTE ON FUNCTION app.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_admin() TO app_user;
