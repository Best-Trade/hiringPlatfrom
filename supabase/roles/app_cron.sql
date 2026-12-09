-- =====================================================================
-- The login role scheduled jobs connect as (docs/phase-3/BATCH-7-SCHEDULED-JOBS.md). Run once per database, by the migration owner,
-- after the migrations. Safe to run again.
--
-- No password here on purpose (set it yourself with `ALTER ROLE app_cron PASSWORD '...'` and keep it as a secret).
-- Least privilege: member of app_jobs only, which can EXECUTE app.run_job and the Phase 2 maintenance functions, and read no table.
-- It is not a member of app_user, so it can never act as a candidate, a company or an admin.
-- =====================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_cron') THEN
    CREATE ROLE app_cron LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION INHERIT;
  END IF;
END $$;

GRANT app_jobs TO app_cron;
ALTER ROLE app_cron SET search_path = app, public;
