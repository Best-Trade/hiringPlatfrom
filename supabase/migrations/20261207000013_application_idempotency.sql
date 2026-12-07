-- Phase 2: multi-apply idempotency (owner decision C9; acceptance criteria MA-4 to MA-10).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/application_idempotency_test.sql.
--
-- C9  Every application of a multi-apply carries its own idempotency key, scoped to the candidate. The API calls
--     app.submit_application once per item, each in its own transaction, so one bad item never rolls back the others.
--     * same key, same payload  -> the original result, nothing created, nothing charged (replayed = true)
--     * same key, other payload -> idempotency_key_reused (409)
--     * final results (created, duplicate) are kept for the key; failures (job_closed, quota_exceeded, rejected) are not, so the
--       "send again" button retries the same item with the same key and can succeed later, with no duplicate and no second charge.
--     The payload hash is computed by the server (hex SHA-256 of the canonical item); the database only compares it.
-- MA-10 Two parallel batches of one candidate never pass the weekly quota: the quota check now takes a per-candidate lock.

-- ---------------------------------------------------------------------
-- 1. Keys. Closed to app_user: reached only through app.submit_application.
-- ---------------------------------------------------------------------
CREATE TABLE app.application_idempotency (
  candidate_id    uuid NOT NULL REFERENCES app.candidates(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL CONSTRAINT application_idempotency_key_format CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{8,100}$'),
  request_hash    text NOT NULL CONSTRAINT application_idempotency_hash_format CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  job_id          uuid NOT NULL,
  outcome         text NOT NULL CONSTRAINT application_idempotency_outcome_final CHECK (outcome IN ('created', 'duplicate')),
  application_id  uuid REFERENCES app.applications(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, idempotency_key)
);
CREATE INDEX ON app.application_idempotency(created_at);
ALTER TABLE app.application_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.application_idempotency FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.application_idempotency FROM app_user;

INSERT INTO app.platform_settings(key, value) VALUES ('idempotency_key_days', '30') ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. The quota check of migration 009 with a per-candidate lock (MA-10). Otherwise unchanged.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.application_delivery_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE j app.jobs; used int; lim int; leaving_draft boolean;
BEGIN
  leaving_draft := NEW.status <> 'draft' AND (TG_OP = 'INSERT' OR OLD.status = 'draft');
  IF TG_OP = 'UPDATE' AND OLD.delivered_at IS NOT NULL THEN NEW.delivered_at := OLD.delivered_at;
  ELSIF TG_OP = 'INSERT' AND NEW.status = 'draft' THEN NEW.delivered_at := NULL;
  END IF;
  IF NOT leaving_draft THEN RETURN NEW; END IF;

  IF app.ctx('actor_kind') = 'candidate' THEN
    SELECT * INTO j FROM app.jobs WHERE id = NEW.job_id;
    IF j.id IS NULL OR j.status <> 'published' OR (j.expires_at IS NOT NULL AND j.expires_at <= now())
       OR NOT app.subscription_allows_activity(j.company_id) THEN
      RAISE EXCEPTION 'job_not_open';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('apply:' || NEW.candidate_id::text, 0));   -- parallel requests wait here
    lim := app.setting_int('weekly_application_limit', 5);
    SELECT count(*) INTO used FROM app.application_deliveries
     WHERE candidate_id = NEW.candidate_id AND delivered_at >= app.quota_week_start(now());
    IF used >= lim THEN RAISE EXCEPTION 'weekly_application_limit_reached'; END IF;
  END IF;
  NEW.delivered_at := now();
  INSERT INTO app.application_deliveries(candidate_id, job_id, application_id) VALUES (NEW.candidate_id, NEW.job_id, NEW.id);
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- 3. One item of a multi-apply. outcome: created | duplicate | job_closed | quota_exceeded | rejected (reason says why).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.submit_application(p_idempotency_key text, p_request_hash text, p_job uuid,
                                       p_method app.apply_method DEFAULT 'cv', p_source text DEFAULT 'direct')
RETURNS TABLE (outcome text, application_id uuid, replayed boolean, reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); k app.application_idempotency; a app.applications; aid uuid; err text;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9_-]{8,100}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF p_request_hash IS NULL OR p_request_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_request_hash'; END IF;
  IF p_job IS NULL THEN RAISE EXCEPTION 'invalid_job'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('apply:' || cid::text, 0));     -- one item of a candidate at a time

  SELECT * INTO k FROM app.application_idempotency WHERE candidate_id = cid AND idempotency_key = p_idempotency_key;
  IF k.candidate_id IS NOT NULL THEN
    IF k.request_hash <> p_request_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN QUERY SELECT k.outcome, k.application_id, true, NULL::text;
    RETURN;
  END IF;

  SELECT * INTO a FROM app.applications WHERE candidate_id = cid AND job_id = p_job;
  IF a.id IS NOT NULL AND a.status <> 'draft' THEN
    INSERT INTO app.application_idempotency(candidate_id, idempotency_key, request_hash, job_id, outcome, application_id)
    VALUES (cid, p_idempotency_key, p_request_hash, p_job, 'duplicate', a.id);
    RETURN QUERY SELECT 'duplicate'::text, a.id, false, NULL::text;
    RETURN;
  END IF;

  BEGIN
    IF a.id IS NULL THEN
      INSERT INTO app.applications(candidate_id, job_id, company_id, method, status, application_source, submitted_at)
      VALUES (cid, p_job, (SELECT j.company_id FROM app.jobs j WHERE j.id = p_job), p_method, 'submitted', coalesce(nullif(trim(p_source), ''), 'direct'), now())
      RETURNING id INTO aid;
    ELSE
      UPDATE app.applications SET status = 'submitted', submitted_at = now() WHERE id = a.id RETURNING id INTO aid;
    END IF;
  EXCEPTION WHEN others THEN
    err := CASE
      WHEN SQLERRM = 'job_not_open' OR SQLSTATE = '23502' THEN 'job_closed'          -- 23502: the job does not exist (no company)
      WHEN SQLERRM = 'weekly_application_limit_reached' THEN 'quota_exceeded'
      WHEN SQLERRM LIKE 'application_processing consent required%' THEN 'consent_required'
    END;
    IF err IS NULL THEN RAISE; END IF;
    RETURN QUERY SELECT CASE WHEN err = 'consent_required' THEN 'rejected' ELSE err END, NULL::uuid, false,
                        CASE WHEN err = 'consent_required' THEN err END;
    RETURN;
  END;

  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by)
  SELECT aid, ap.company_id, CASE WHEN a.id IS NULL THEN NULL ELSE 'draft'::app.application_status END, 'submitted', 'candidate', cid
    FROM app.applications ap WHERE ap.id = aid;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  SELECT 'candidate', cid, ap.company_id, 'application.submit', 'application', aid FROM app.applications ap WHERE ap.id = aid;
  INSERT INTO app.application_idempotency(candidate_id, idempotency_key, request_hash, job_id, outcome, application_id)
  VALUES (cid, p_idempotency_key, p_request_hash, p_job, 'created', aid);
  RETURN QUERY SELECT 'created'::text, aid, false, NULL::text;
END $$;

-- Scheduled job: keys older than the setting are forgotten (a replay after that is a duplicate, never a second charge).
CREATE FUNCTION app.purge_idempotency_keys() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- allow-destructive: removes expired idempotency keys only; applications are untouched
  DELETE FROM app.application_idempotency WHERE created_at < now() - make_interval(days => app.setting_int('idempotency_key_days', 30));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE EXECUTE ON FUNCTION app.submit_application(text, text, uuid, app.apply_method, text), app.purge_idempotency_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.submit_application(text, text, uuid, app.apply_method, text) TO app_user;
GRANT EXECUTE ON FUNCTION app.purge_idempotency_keys() TO app_jobs;
