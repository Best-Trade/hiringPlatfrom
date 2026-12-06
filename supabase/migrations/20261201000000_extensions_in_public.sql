-- =====================================================================
-- Extensions: pgcrypto and citext live in schema public, as on plain PostgreSQL.
--
-- Why: the SECURITY DEFINER functions in 002 and later pin `SET search_path = app, public, pg_temp`, so
-- digest() must be found in public. Supabase pre-installs pgcrypto in the schema "extensions", where it is
-- not found, and migration 002 fails on a hosted project with: function digest(text, unknown) does not exist.
-- Plain PostgreSQL and the local test databases have no such pre-installed copy, so there this only creates
-- the extensions in public, which is what 001 already does.
--
-- Nothing is deleted. Moving a relocatable extension to another schema keeps its functions.
-- Review note: public is not an exposed API schema (the Data API stays off, see ENVIRONMENT-STRATEGY.md).
-- =====================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
              WHERE e.extname = 'pgcrypto' AND n.nspname <> 'public') THEN
    ALTER EXTENSION pgcrypto SET SCHEMA public;
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
