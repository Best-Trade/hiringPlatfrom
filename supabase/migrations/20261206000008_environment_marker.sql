-- Environment marker: a one-row table that says which environment this database is (local, ci, preview or production).
-- The migration does not insert the row, because the value differs per database; the setup of each environment does
-- (scripts/local-db.sh for local, the Preview setup for preview). The API refuses to report ready when the row is missing or
-- names another environment than the one the API was configured for, so a Preview API can never serve a Production database
-- (docs/phase-0/ENVIRONMENT-STRATEGY.md section 3, rule 4).
CREATE TABLE app.environment_marker (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),   -- the primary key on a constant allows exactly one row
  env      text NOT NULL CHECK (env IN ('local', 'ci', 'preview', 'production')),
  set_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE app.environment_marker ENABLE ROW LEVEL SECURITY;
CREATE POLICY environment_marker_read ON app.environment_marker FOR SELECT USING (true);

-- The API role may read it and nothing else: only the owner sets or changes it.
REVOKE ALL ON app.environment_marker FROM PUBLIC;
GRANT SELECT ON app.environment_marker TO app_user;
