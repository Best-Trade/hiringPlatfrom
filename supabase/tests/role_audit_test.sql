-- =====================================================================
-- Role and grant audit. Reads the catalog only, so it is safe to run against any database, including Preview.
--   * In CI it runs after the whole migration chain like every other suite (app_api does not exist there, so its block is skipped).
--   * On a hosted database run it as the owner:  supabase db query --remote --read-only -f supabase/tests/role_audit_test.sql
-- A failed check raises an exception; each passed check prints a NOTICE starting with PASS.
-- =====================================================================
DO $$
DECLARE r record; n int; bad text;
BEGIN
  -- 1) no application role can bypass row-level security or administer the server
  FOR r IN SELECT * FROM pg_roles WHERE rolname IN ('app_user', 'app_jobs', 'app_api') LOOP
    IF r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication THEN
      RAISE EXCEPTION 'AUDIT FAIL: % has an administrative attribute (super/bypassrls/createdb/createrole/replication)', r.rolname;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS AUD-1 app roles carry no superuser, BYPASSRLS, CREATEDB, CREATEROLE or REPLICATION';

  -- 2) the two group roles cannot log in; the API login (when present) is a member of app_user and nothing else
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('app_user', 'app_jobs') AND rolcanlogin) THEN
    RAISE EXCEPTION 'AUDIT FAIL: app_user or app_jobs can log in';
  END IF;
  RAISE NOTICE 'PASS AUD-2 app_user and app_jobs are NOLOGIN';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_api') THEN
    SELECT string_agg(g.rolname, ',' ORDER BY g.rolname) INTO bad
      FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE u.rolname = 'app_api';
    IF bad IS DISTINCT FROM 'app_user' THEN RAISE EXCEPTION 'AUDIT FAIL: app_api is a member of % (expected exactly app_user)', bad; END IF;
    IF NOT (SELECT rolcanlogin FROM pg_roles WHERE rolname = 'app_api') THEN RAISE EXCEPTION 'AUDIT FAIL: app_api cannot log in'; END IF;
    -- Supabase makes the creating owner (postgres) a member of every role it creates; that adds no power. Nobody else may be.
    SELECT string_agg(u.rolname, ',') INTO bad FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles u ON u.oid = m.member
      WHERE g.rolname = 'app_api' AND u.rolname NOT IN ('postgres', 'supabase_admin') AND NOT u.rolsuper;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'AUDIT FAIL: % can become app_api', bad; END IF;
    RAISE NOTICE 'PASS AUD-3 app_api logs in and inherits from app_user only';
  ELSE
    RAISE NOTICE 'PASS AUD-3 (skipped: app_api does not exist in this database)';
  END IF;

  -- 3) every table in schema app has row-level security enabled, except read-only reference tables named here
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO bad FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
    WHERE s.nspname = 'app' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
      AND c.relname NOT IN ('category_settings', 'consent_texts', 'job_titles', 'plans', 'platform_settings', 'skills');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'AUDIT FAIL: tables without row-level security: %', bad; END IF;
  FOR r IN SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
    WHERE s.nspname = 'app' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity LOOP
    IF has_table_privilege('app_user', r.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') OR has_table_privilege('app_jobs', r.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
      RAISE EXCEPTION 'AUDIT FAIL: an app role can write to the RLS-less table %', r.relname;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS AUD-4 every table in schema app has RLS enabled, or is a named reference table the app roles can only read';

  -- 4) app roles own nothing and cannot create objects in the data schemas
  SELECT string_agg(c.relname, ', ') INTO bad FROM pg_class c JOIN pg_roles o ON o.oid = c.relowner WHERE o.rolname IN ('app_user', 'app_jobs', 'app_api');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'AUDIT FAIL: app roles own relations: %', bad; END IF;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('app_user', 'app_jobs', 'app_api') LOOP
    IF has_schema_privilege(r.rolname, 'app', 'CREATE') OR has_schema_privilege(r.rolname, 'public', 'CREATE') THEN
      RAISE EXCEPTION 'AUDIT FAIL: % can CREATE in schema app or public', r.rolname;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS AUD-5 app roles own no relations and cannot create objects in app or public';

  -- 5) PUBLIC holds no table privilege in schema app
  SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace, aclexplode(c.relacl) a
    WHERE s.nspname = 'app' AND c.relkind IN ('r', 'p', 'v') AND a.grantee = 0;
  IF n > 0 THEN RAISE EXCEPTION 'AUDIT FAIL: PUBLIC holds % table privileges in schema app', n; END IF;
  RAISE NOTICE 'PASS AUD-6 PUBLIC has no table privileges in schema app';

  -- 6) every SECURITY DEFINER function pins its search_path (a mutable path lets a caller shadow objects)
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO bad FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'app' AND p.prosecdef AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) cfg WHERE cfg LIKE 'search_path=%');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'AUDIT FAIL: SECURITY DEFINER functions without a pinned search_path: %', bad; END IF;
  RAISE NOTICE 'PASS AUD-7 every SECURITY DEFINER function in schema app pins search_path';
END $$;
