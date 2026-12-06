-- =====================================================================
-- What the API's login role can and cannot do. Changes nothing, so it is safe on any database, Preview included.
--   * Privileges are read with has_*_privilege(), which answers for a named role without becoming it. That works everywhere,
--     including Supabase, where the owner cannot SET ROLE app_api (PostgreSQL 17 membership options).
--   * The one behavioural check (AL-2: no caller context means no private rows) needs SET ROLE and is skipped, with a notice,
--     where the owner may not switch. On Preview the deployed API covers it: apps/api/test/tools/pooler-context.ts.
--   * Properties of the real login (its password, the pooler user) are not visible from here; the deployed API's
--     /health/ready proves that login connects.
-- A failed check raises an exception; each passed check prints a NOTICE starting with PASS.
-- =====================================================================
DO $$
DECLARE t text; n bigint; cfg text; can_switch boolean := true;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_api') THEN RAISE EXCEPTION 'AUDIT FAIL: role app_api does not exist'; END IF;

  -- AL-1: the role's own settings come from the catalog (SET ROLE would not apply them; a real login does)
  SELECT array_to_string(s.setconfig, ' | ') INTO cfg FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = 'app_api';
  IF cfg IS NULL OR cfg NOT LIKE '%search_path=app, public%' THEN RAISE EXCEPTION 'AUDIT FAIL: app_api has no search_path = app, public (found: %)', cfg; END IF;
  RAISE NOTICE 'PASS AL-1 app_api logs in with search_path = app, public';

  -- AL-2: with no caller context, private tables are empty to app_api (row-level security at work)
  BEGIN SET LOCAL ROLE app_api; EXCEPTION WHEN insufficient_privilege THEN can_switch := false; END;
  IF can_switch THEN
    FOREACH t IN ARRAY ARRAY['candidates', 'applications', 'staff_users', 'company_subscriptions', 'audit_log'] LOOP
      EXECUTE format('SELECT count(*) FROM app.%I', t) INTO n;
      IF n <> 0 THEN RAISE EXCEPTION 'AUDIT FAIL: app_api with no context sees % rows of app.%', n, t; END IF;
    END LOOP;
    RESET ROLE;
    RAISE NOTICE 'PASS AL-2 with no caller context, private tables are empty to app_api';
  ELSE
    RAISE NOTICE 'PASS AL-2 (skipped: the owner cannot become app_api here; covered by the deployed-API probe)';
  END IF;

  -- AL-3: the reference tables are read-only to app_api
  FOREACH t IN ARRAY ARRAY['category_settings', 'consent_texts', 'job_titles', 'plans', 'platform_settings', 'skills', 'environment_marker'] LOOP
    IF NOT has_table_privilege('app_api', format('app.%I', t), 'SELECT') THEN RAISE EXCEPTION 'AUDIT FAIL: app_api cannot read app.%', t; END IF;
    IF has_table_privilege('app_api', format('app.%I', t), 'INSERT, UPDATE, DELETE, TRUNCATE') THEN RAISE EXCEPTION 'AUDIT FAIL: app_api can write app.%', t; END IF;
  END LOOP;
  RAISE NOTICE 'PASS AL-3 app_api can read, and cannot write, the reference tables and the environment marker';

  -- AL-4: nothing outside schema app: no migration history, no Supabase auth data, no password hashes, no new objects
  FOREACH t IN ARRAY ARRAY['supabase_migrations', 'auth'] LOOP
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = t) AND has_schema_privilege('app_api', t, 'USAGE') THEN
      RAISE EXCEPTION 'AUDIT FAIL: app_api can use schema %', t;
    END IF;
  END LOOP;
  IF has_table_privilege('app_api', 'pg_catalog.pg_authid', 'SELECT') THEN RAISE EXCEPTION 'AUDIT FAIL: app_api can read password hashes'; END IF;
  IF has_schema_privilege('app_api', 'public', 'CREATE') OR has_schema_privilege('app_api', 'app', 'CREATE') OR has_database_privilege('app_api', current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'AUDIT FAIL: app_api can create objects (schema public or app, or a schema in the database)';
  END IF;
  RAISE NOTICE 'PASS AL-4 app_api cannot see migration history, auth data or password hashes, and cannot create objects';

  -- AL-5: no way to become a more powerful role (membership, since SET ROLE as the owner proves nothing)
  FOREACH t IN ARRAY ARRAY['postgres', 'app_jobs', 'supabase_admin', 'service_role', 'authenticator'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = t) AND pg_has_role('app_api', t, 'MEMBER') THEN
      RAISE EXCEPTION 'AUDIT FAIL: app_api is a member of %', t;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS AL-5 app_api is not a member of postgres, app_jobs or any Supabase service role';

  -- AL-6: what it must do still works
  IF NOT has_function_privilege('app_api', 'app.public_job_list()', 'EXECUTE') THEN RAISE EXCEPTION 'AUDIT FAIL: app_api cannot run app.public_job_list()'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.environment_marker) THEN RAISE EXCEPTION 'AUDIT FAIL: no environment marker is set'; END IF;
  RAISE NOTICE 'PASS AL-6 app_api can run the public job list, and an environment marker is set';
END $$;
