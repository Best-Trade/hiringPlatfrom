-- =====================================================================
-- The login role the API connects as (ENVIRONMENT-STRATEGY.md, "Database roles"). Run once per database, by the
-- migration owner, after the migrations. Safe to run again.
--
-- It carries no password on purpose: a password is a credential and never goes into git. Set it afterwards,
-- yourself, in the database dashboard or with `ALTER ROLE app_api PASSWORD '...'`, and store it as a secret.
-- Until then nobody can log in as app_api.
--
-- Least privilege: not a superuser, no BYPASSRLS, cannot create databases, roles or objects. All data access
-- comes from membership in app_user, whose grants and row-level security the migrations define.
-- =====================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_api') THEN
    CREATE ROLE app_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION INHERIT;
  END IF;
END $$;

GRANT app_user TO app_api;
ALTER ROLE app_api SET search_path = app, public;
