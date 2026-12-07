-- Phase 2: the consent text and the privacy-policy version stored on every application (C9 / MA-2, v5 rules).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/consent_per_application_test.sql.
--
-- When a candidate sends an application (leaves draft), the application records the version of the processing-consent text they
-- accepted, the privacy-policy version and the time. Both must be the versions in force at that moment; a missing or old version
-- is refused, and in a multi-apply it rejects that item alone. Once sent, nobody rewrites the record through the application.
-- Imports and seeds by the migration owner or an admin are not candidate submissions and are not checked.

-- ---------------------------------------------------------------------
-- 1. Privacy-policy versions (published by the owner, like consent texts). The version in force is the latest published one.
-- ---------------------------------------------------------------------
CREATE TABLE app.privacy_policy_versions (
  version      text PRIMARY KEY,
  url          text,
  published_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.privacy_policy_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.privacy_policy_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY privacy_policy_versions_public ON app.privacy_policy_versions FOR SELECT USING (true);   -- public text, read-only
GRANT SELECT ON app.privacy_policy_versions TO app_user;

CREATE FUNCTION app.current_consent_version(p_purpose app.consent_purpose) RETURNS text
LANGUAGE sql STABLE SET search_path = app, public, pg_temp AS $$
  SELECT version FROM app.consent_texts WHERE purpose = p_purpose AND published_at <= now() ORDER BY published_at DESC, version DESC LIMIT 1
$$;
CREATE FUNCTION app.current_privacy_policy_version() RETURNS text
LANGUAGE sql STABLE SET search_path = app, public, pg_temp AS $$
  SELECT version FROM app.privacy_policy_versions WHERE published_at <= now() ORDER BY published_at DESC, version DESC LIMIT 1
$$;

-- ---------------------------------------------------------------------
-- 2. The record on the application
-- ---------------------------------------------------------------------
ALTER TABLE app.applications
  -- a plain fixed column, not a generated one: generated columns are NULL in BEFORE triggers, which breaks the row comparisons of
  -- app.applications_actor_guard (migration 006)
  ADD COLUMN consent_purpose app.consent_purpose NOT NULL DEFAULT 'application_processing'
    CONSTRAINT applications_consent_purpose_fixed CHECK (consent_purpose = 'application_processing'),
  ADD COLUMN consent_text_version text,
  ADD COLUMN privacy_policy_version text REFERENCES app.privacy_policy_versions(version),
  ADD COLUMN consent_accepted_at timestamptz,
  ADD CONSTRAINT applications_consent_text_fk FOREIGN KEY (consent_purpose, consent_text_version) REFERENCES app.consent_texts(purpose, version);
COMMENT ON COLUMN app.applications.consent_text_version IS 'MA-2: the processing-consent text the candidate accepted for this application';

-- Named to run after trg_app_actor and trg_app_consent and before trg_app_delivery (BEFORE triggers run in name order).
-- Not SECURITY DEFINER: it must see who is writing.
CREATE FUNCTION app.application_consent_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status <> 'draft'
     AND (NEW.consent_text_version, NEW.privacy_policy_version, NEW.consent_accepted_at)
         IS DISTINCT FROM (OLD.consent_text_version, OLD.privacy_policy_version, OLD.consent_accepted_at)
     AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
    RAISE EXCEPTION 'consent_record_immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> 'draft' AND (TG_OP = 'INSERT' OR OLD.status = 'draft') AND app.ctx('actor_kind') = 'candidate' THEN
    IF NEW.consent_text_version IS NULL OR NEW.privacy_policy_version IS NULL THEN RAISE EXCEPTION 'consent_version_required'; END IF;
    IF NEW.consent_text_version IS DISTINCT FROM app.current_consent_version('application_processing') THEN
      RAISE EXCEPTION 'consent_text_not_current';
    END IF;
    IF NEW.privacy_policy_version IS DISTINCT FROM app.current_privacy_policy_version() THEN
      RAISE EXCEPTION 'policy_version_not_current';
    END IF;
    NEW.consent_accepted_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_app_consent_record BEFORE INSERT OR UPDATE ON app.applications
  FOR EACH ROW EXECUTE FUNCTION app.application_consent_record();

-- ---------------------------------------------------------------------
-- 3. app.submit_application (migration 013) now takes the two versions. Same rules otherwise.
-- ---------------------------------------------------------------------
DROP FUNCTION app.submit_application(text, text, uuid, app.apply_method, text);

CREATE FUNCTION app.submit_application(p_idempotency_key text, p_request_hash text, p_job uuid,
                                       p_consent_text_version text, p_privacy_policy_version text,
                                       p_method app.apply_method DEFAULT 'cv', p_source text DEFAULT 'direct')
RETURNS TABLE (outcome text, application_id uuid, replayed boolean, reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); k app.application_idempotency; a app.applications; aid uuid; err text;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9_-]{8,100}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF p_request_hash IS NULL OR p_request_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_request_hash'; END IF;
  IF p_job IS NULL THEN RAISE EXCEPTION 'invalid_job'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('apply:' || cid::text, 0));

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
      INSERT INTO app.applications(candidate_id, job_id, company_id, method, status, application_source, submitted_at,
                                   consent_text_version, privacy_policy_version)
      VALUES (cid, p_job, (SELECT j.company_id FROM app.jobs j WHERE j.id = p_job), p_method, 'submitted',
              coalesce(nullif(trim(p_source), ''), 'direct'), now(), p_consent_text_version, p_privacy_policy_version)
      RETURNING id INTO aid;
    ELSE
      UPDATE app.applications SET status = 'submitted', submitted_at = now(),
             consent_text_version = p_consent_text_version, privacy_policy_version = p_privacy_policy_version
       WHERE id = a.id RETURNING id INTO aid;
    END IF;
  EXCEPTION WHEN others THEN
    err := CASE
      WHEN SQLERRM = 'job_not_open' OR SQLSTATE = '23502' THEN 'job_closed'
      WHEN SQLERRM = 'weekly_application_limit_reached' THEN 'quota_exceeded'
      WHEN SQLERRM LIKE 'application_processing consent required%' THEN 'consent_required'
      WHEN SQLERRM IN ('consent_version_required', 'consent_text_not_current', 'policy_version_not_current') THEN SQLERRM
      WHEN SQLSTATE = '23503' THEN 'consent_text_not_current'                   -- a version that does not exist at all
    END;
    IF err IS NULL THEN RAISE; END IF;
    RETURN QUERY SELECT CASE WHEN err IN ('job_closed', 'quota_exceeded') THEN err ELSE 'rejected' END, NULL::uuid, false,
                        CASE WHEN err IN ('job_closed', 'quota_exceeded') THEN NULL ELSE err END;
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

REVOKE EXECUTE ON FUNCTION app.application_consent_record(), app.current_consent_version(app.consent_purpose),
  app.current_privacy_policy_version(), app.submit_application(text, text, uuid, text, text, app.apply_method, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_consent_version(app.consent_purpose), app.current_privacy_policy_version(),
  app.submit_application(text, text, uuid, text, text, app.apply_method, text) TO app_user;
