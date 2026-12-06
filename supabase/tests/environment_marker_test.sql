-- The environment marker: exactly one row, only known values, readable by the app role, writable by nobody but the owner.
DO $$
DECLARE v text; code text;
BEGIN
  IF EXISTS (SELECT 1 FROM app.environment_marker) THEN RAISE EXCEPTION 'the migration must not insert a marker (each environment sets its own)'; END IF;
  RAISE NOTICE 'PASS EM-1 a freshly migrated database has no marker until its environment sets one';

  INSERT INTO app.environment_marker(env) VALUES ('ci');
  RAISE NOTICE 'PASS EM-2 the owner can set the marker';

  BEGIN INSERT INTO app.environment_marker(env) VALUES ('preview'); RAISE EXCEPTION 'second row accepted';
  EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS EM-3 a second row is refused'; END;

  BEGIN INSERT INTO app.environment_marker(only_row, env) VALUES (false, 'preview'); RAISE EXCEPTION 'only_row=false accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS EM-4 the one-row guard cannot be sidestepped with another key'; END;

  BEGIN UPDATE app.environment_marker SET env = 'staging'; RAISE EXCEPTION 'unknown environment accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS EM-5 only local, ci, preview and production are accepted'; END;

  SET LOCAL ROLE app_user;
  SELECT env INTO v FROM app.environment_marker;
  IF v IS DISTINCT FROM 'ci' THEN RAISE EXCEPTION 'app_user cannot read the marker (got %)', v; END IF;
  RAISE NOTICE 'PASS EM-6 the app role can read the marker';

  FOREACH code IN ARRAY ARRAY['UPDATE app.environment_marker SET env = ''production''', 'DELETE FROM app.environment_marker', 'INSERT INTO app.environment_marker(env) VALUES (''production'')'] LOOP
    BEGIN EXECUTE code; RAISE EXCEPTION 'app_user was allowed: %', code;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  RAISE NOTICE 'PASS EM-7 the app role cannot change, remove or add the marker';
  RESET ROLE;
END $$;
