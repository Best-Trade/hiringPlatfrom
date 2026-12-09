-- Phase 3, batch 9: pilot operations, part 1 (docs/phase-3/BATCH-9-PILOT-OPERATIONS.md). New migration: applied migrations are
-- never edited. Tests first: supabase/tests/pilot_operations_test.sql.
--
-- * Company leads: anyone leaves one (createCompanyLead); only admins read them. There is no company self sign-up in the pilot.
-- * An admin creates a company with its owner (createCompany). The owner sets a password from a one-time setup link: the API
--   makes a random token and stores only its sha256 here; the link is good for 72 hours and works once.
-- * app.public_job_gone(slug): true when a job with that slug was published once but is no longer listed (410 on the page).
-- * app.record_decision: the final decision (hired, rejected, offer_declined), once per application, by an owner or recruiter,
--   from the shortlist on. Hiring schedules the 90-day check (hire_outcomes, start date + 90), for internal measurement only.
-- * Facts: a candidate can never mark a fact verified or give it a verified source (matching trusts those). Admins can.

-- ---------------------------------------------------------------------
-- 1. Company leads
-- ---------------------------------------------------------------------
CREATE TABLE app.company_leads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name  text NOT NULL CHECK (length(btrim(company_name)) BETWEEN 1 AND 200),
  contact_name  text NOT NULL CHECK (length(btrim(contact_name)) BETWEEN 1 AND 120),
  phone         text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email         citext,
  need          text NOT NULL CHECK (length(btrim(need)) BETWEEN 1 AND 2000),
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','converted','rejected')),
  company_id    uuid REFERENCES app.companies(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON app.company_leads(phone, created_at);
CREATE INDEX ON app.company_leads(status, created_at);
CREATE TRIGGER trg_company_leads_upd BEFORE UPDATE ON app.company_leads FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
ALTER TABLE app.company_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.company_leads FORCE ROW LEVEL SECURITY;
CREATE POLICY leads_admin_read ON app.company_leads FOR SELECT USING (app.is_admin());
CREATE POLICY leads_admin_update ON app.company_leads FOR UPDATE USING (app.is_admin()) WITH CHECK (app.is_admin());
GRANT SELECT, UPDATE ON app.company_leads TO app_user;   -- rows are created only by app.create_company_lead

CREATE FUNCTION app.create_company_lead(p_company text, p_contact text, p_phone text, p_email text, p_need text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE lid uuid;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'invalid_phone'; END IF;
  IF coalesce(length(btrim(p_company)), 0) NOT BETWEEN 1 AND 200 OR coalesce(length(btrim(p_contact)), 0) NOT BETWEEN 1 AND 120
     OR coalesce(length(btrim(p_need)), 0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'invalid_lead';
  END IF;
  -- the same phone within a day is the same lead (a double click, or a second try)
  SELECT id INTO lid FROM app.company_leads WHERE phone = p_phone AND created_at > now() - interval '1 day' ORDER BY created_at DESC LIMIT 1;
  IF lid IS NOT NULL THEN RETURN lid; END IF;
  INSERT INTO app.company_leads(company_name, contact_name, phone, email, need)
  VALUES (btrim(p_company), btrim(p_contact), p_phone, nullif(btrim(p_email), ''), btrim(p_need))
  RETURNING id INTO lid;
  RETURN lid;
END $$;

-- ---------------------------------------------------------------------
-- 2. An admin creates a company and its owner; the owner sets a password from a one-time link
-- ---------------------------------------------------------------------
CREATE TABLE app.staff_setup_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id    uuid NOT NULL REFERENCES app.staff_users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX ON app.staff_setup_tokens(staff_id);
ALTER TABLE app.staff_setup_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.staff_setup_tokens FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.staff_setup_tokens FROM app_user;   -- no policy, no grant: only the functions below

CREATE FUNCTION app.admin_create_company(p_name text, p_industry text, p_owner_email text, p_owner_name text, p_lead uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid; sid uuid;
BEGIN
  IF NOT app.is_admin() THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF coalesce(length(btrim(p_name)), 0) NOT BETWEEN 1 AND 200 OR coalesce(length(btrim(p_owner_name)), 0) NOT BETWEEN 1 AND 120
     OR p_owner_email IS NULL OR p_owner_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_company';
  END IF;
  IF EXISTS (SELECT 1 FROM app.staff_users WHERE email = p_owner_email::citext) THEN RAISE EXCEPTION 'email_taken'; END IF;
  IF p_lead IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.company_leads WHERE id = p_lead AND status <> 'converted') THEN
    RAISE EXCEPTION 'lead_not_found';
  END IF;
  INSERT INTO app.companies(name, industry) VALUES (btrim(p_name), nullif(btrim(p_industry), '')) RETURNING id INTO cid;
  INSERT INTO app.staff_users(company_id, full_name, email, role) VALUES (cid, btrim(p_owner_name), p_owner_email, 'company_owner')
  RETURNING id INTO sid;
  UPDATE app.company_leads SET status = 'converted', company_id = cid WHERE id = p_lead;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('admin', app.current_user_id(), cid, 'company.create', 'company', cid,
          jsonb_build_object('owner_staff_id', sid, 'lead_id', p_lead));
  RETURN jsonb_build_object('company_id', cid, 'owner_staff_id', sid);
END $$;

-- A new link replaces the old ones of that person. Returns the expiry.
CREATE FUNCTION app.issue_staff_setup_token(p_staff uuid, p_token_hash text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE exp timestamptz := now() + interval '72 hours';
BEGIN
  IF NOT app.is_admin() THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token_hash'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.staff_users WHERE id = p_staff AND status = 'active') THEN RAISE EXCEPTION 'staff_not_found'; END IF;
  UPDATE app.staff_setup_tokens SET used_at = now() WHERE staff_id = p_staff AND used_at IS NULL;
  INSERT INTO app.staff_setup_tokens(staff_id, token_hash, created_by, expires_at) VALUES (p_staff, p_token_hash, app.current_user_id(), exp);
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  SELECT 'admin', app.current_user_id(), s.company_id, 'staff.setup_link', 'staff_user', s.id FROM app.staff_users s WHERE s.id = p_staff;
  RETURN exp;
END $$;

-- From the link, with no login: the token is the proof. Sets (or replaces) the password and clears any lockout.
CREATE FUNCTION app.staff_set_password(p_token_hash text, p_password_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE t app.staff_setup_tokens;
BEGIN
  SELECT * INTO t FROM app.staff_setup_tokens WHERE token_hash = p_token_hash FOR UPDATE;
  IF t.id IS NULL OR t.used_at IS NOT NULL OR t.expires_at <= now() THEN RAISE EXCEPTION 'setup_link_invalid'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.staff_users WHERE id = t.staff_id AND status = 'active') THEN RAISE EXCEPTION 'setup_link_invalid'; END IF;
  UPDATE app.staff_setup_tokens SET used_at = now() WHERE id = t.id;
  INSERT INTO app.staff_credentials(staff_id, password_hash) VALUES (t.staff_id, p_password_hash)
  ON CONFLICT (staff_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, password_changed_at = now(),
                                       failed_attempts = 0, last_failed_at = NULL, locked_until = NULL;
  -- a new password ends every open session of that person
  UPDATE app.staff_admin_refresh_tokens SET revoked_at = now() WHERE staff_id = t.staff_id AND revoked_at IS NULL;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  SELECT 'staff', s.id, s.company_id, 'staff.password_set', 'staff_user', s.id FROM app.staff_users s WHERE s.id = t.staff_id;
  RETURN t.staff_id;
END $$;

-- ---------------------------------------------------------------------
-- 3. Public job page: "gone" (410) versus "never existed" (404)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.public_job_gone(p_slug text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.jobs j WHERE j.slug = p_slug AND j.published_at IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM app.public_job_list() p WHERE p.slug = p_slug)
$$;

-- ---------------------------------------------------------------------
-- 4. The final decision
-- ---------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON app.decisions FROM app_user;
REVOKE INSERT, DELETE ON app.hire_outcomes FROM app_user;

CREATE FUNCTION app.record_decision(p_application uuid, p_decision app.decision_kind, p_reason_code text, p_start_date date,
                                    p_targets text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.applications; d uuid; to_status app.application_status;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff'
     OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO a FROM app.applications WHERE id = p_application AND company_id = app.current_company() AND status <> 'draft' FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF EXISTS (SELECT 1 FROM app.decisions WHERE application_id = a.id) THEN RAISE EXCEPTION 'already_decided'; END IF;
  IF a.status NOT IN ('shortlisted','interview_scheduled','offer') THEN RAISE EXCEPTION 'decision_not_allowed'; END IF;
  IF p_decision = 'hired' THEN
    IF p_start_date IS NULL THEN RAISE EXCEPTION 'start_date_required'; END IF;
    IF p_start_date < current_date - 30 OR p_start_date > current_date + 365 THEN RAISE EXCEPTION 'start_date_invalid'; END IF;
  ELSIF p_decision = 'rejected' THEN
    IF p_reason_code IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
    IF NOT EXISTS (SELECT 1 FROM app.rejection_reasons r WHERE r.code = p_reason_code AND r.active) THEN RAISE EXCEPTION 'invalid_reason'; END IF;
  END IF;
  IF p_targets IS NOT NULL AND length(p_targets) > 1000 THEN RAISE EXCEPTION 'note_too_long'; END IF;
  to_status := p_decision::text::app.application_status;

  INSERT INTO app.decisions(application_id, company_id, decision, reason_code, decided_by, start_date, targets_agreed)
  VALUES (a.id, a.company_id, p_decision, p_reason_code, app.current_user_id(),
          CASE WHEN p_decision = 'hired' THEN p_start_date END, nullif(btrim(p_targets), ''))
  RETURNING id INTO d;
  IF p_decision = 'hired' THEN
    INSERT INTO app.hire_outcomes(decision_id, company_id, due_at) VALUES (d, a.company_id, p_start_date + 90);
  END IF;
  UPDATE app.applications SET status = to_status WHERE id = a.id;
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by, reason_code)
  VALUES (a.id, a.company_id, a.status, to_status, 'staff', app.current_user_id(), p_reason_code);
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('staff', app.current_user_id(), a.company_id, 'application.decision', 'application', a.id,
          jsonb_build_object('decision', p_decision, 'from', a.status, 'reason_code', p_reason_code, 'start_date', p_start_date));
  RETURN d;
END $$;

-- ---------------------------------------------------------------------
-- 5. A candidate never verifies their own facts
-- ---------------------------------------------------------------------
CREATE FUNCTION app.profile_facts_candidate_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_admin() OR app.current_candidate() IS NULL THEN RETURN NEW; END IF;
  IF (NEW.status IN ('verified','disputed') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status))
     OR (NEW.source = 'human_verified' AND (TG_OP = 'INSERT' OR NEW.source IS DISTINCT FROM OLD.source))
     OR (TG_OP = 'UPDATE' AND NEW.verifiable IS DISTINCT FROM OLD.verifiable) THEN
    RAISE EXCEPTION 'fact_change_not_allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_facts_candidate_guard BEFORE INSERT OR UPDATE ON app.profile_facts
  FOR EACH ROW EXECUTE FUNCTION app.profile_facts_candidate_guard();

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION app.create_company_lead(text, text, text, text, text), app.admin_create_company(text, text, text, text, uuid),
  app.issue_staff_setup_token(uuid, text), app.staff_set_password(text, text), app.public_job_gone(text),
  app.record_decision(uuid, app.decision_kind, text, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_company_lead(text, text, text, text, text), app.admin_create_company(text, text, text, text, uuid),
  app.issue_staff_setup_token(uuid, text), app.staff_set_password(text, text), app.public_job_gone(text),
  app.record_decision(uuid, app.decision_kind, text, date, text) TO app_user;
