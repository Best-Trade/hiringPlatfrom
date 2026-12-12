-- A file in storage must go when the database stops pointing at it: the 90-day purge of employee documents, a candidate's
-- deletion request, a replaced upload. Each of those only forgot the key, so the object stayed in the bucket.
-- The key is queued here by a trigger, and the scheduled Worker deletes the object and then removes the row.
CREATE TABLE app.storage_deletions (
  storage_key text PRIMARY KEY,
  queued_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.storage_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.storage_deletions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.storage_deletions FROM PUBLIC, app_user;   -- no policy, no grant: only the functions below

CREATE FUNCTION app.queue_storage_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF OLD.storage_key IS NOT NULL AND (TG_OP = 'DELETE' OR NEW.storage_key IS DISTINCT FROM OLD.storage_key) THEN
    INSERT INTO app.storage_deletions(storage_key) VALUES (OLD.storage_key) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER trg_onboarding_file_gone AFTER UPDATE OF storage_key OR DELETE ON app.onboarding_items
  FOR EACH ROW EXECUTE FUNCTION app.queue_storage_deletion();
CREATE TRIGGER trg_candidate_file_gone AFTER UPDATE OF storage_key OR DELETE ON app.candidate_files
  FOR EACH ROW EXECUTE FUNCTION app.queue_storage_deletion();
CREATE TRIGGER trg_company_file_gone AFTER UPDATE OF storage_key OR DELETE ON app.company_documents
  FOR EACH ROW EXECUTE FUNCTION app.queue_storage_deletion();

CREATE FUNCTION app.storage_deletions_pending(p_limit int) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT storage_key FROM app.storage_deletions ORDER BY queued_at LIMIT least(greatest(p_limit, 0), 500)
$$;

CREATE FUNCTION app.storage_deletions_done(p_keys text[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  -- allow-destructive: rows of the work queue whose object has just been deleted from storage
  DELETE FROM app.storage_deletions WHERE storage_key = ANY(p_keys)
$$;

REVOKE EXECUTE ON FUNCTION app.queue_storage_deletion(), app.storage_deletions_pending(int), app.storage_deletions_done(text[])
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.storage_deletions_pending(int), app.storage_deletions_done(text[]) TO app_jobs;
