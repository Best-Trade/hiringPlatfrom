-- Recovered read-only from the hiringplatform-dev migration history on 2026-12-06. Not part of this repository chain; kept for review.
-- =====================================================================
-- Company onboarding: the contact form of companies, and one audit log rule.
-- Reference: openapi.yaml (createCompanyLead, listCompanyLeads, getCompanyAuditLog).
-- =====================================================================
SET search_path = app, public;

INSERT INTO platform_settings(key, value) VALUES
  ('company_leads_per_ip_hour', '5')
ON CONFLICT (key) DO NOTHING;

-- There is no self registration in phase 1: a company leaves its details and the team calls.
-- Personal data with no stated retention period yet (O-16).
CREATE TABLE company_leads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name text NOT NULL CHECK (length(company_name) BETWEEN 2 AND 200),
  contact_name text NOT NULL CHECK (length(contact_name) BETWEEN 2 AND 100),
  phone        text NOT NULL CHECK (phone ~ '^\+?[0-9]{7,15}$'),
  email        citext CHECK (length(email) <= 254),
  need         text NOT NULL CHECK (length(need) BETWEEN 1 AND 2000),
  ip_hash      text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON company_leads(created_at, id);
CREATE INDEX ON company_leads(ip_hash, created_at) WHERE ip_hash IS NOT NULL;

ALTER TABLE company_leads ENABLE ROW LEVEL SECURITY; ALTER TABLE company_leads FORCE ROW LEVEL SECURITY;
CREATE POLICY company_leads_admin ON company_leads FOR SELECT USING (app.is_admin());
GRANT SELECT (id, company_name, contact_name, phone, email, need, created_at) ON company_leads TO app_user;

CREATE FUNCTION app.company_lead_create(p_company_name text, p_contact_name text, p_phone text, p_email text, p_need text, p_ip_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF p_ip_hash IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(3, hashtext(p_ip_hash));
    IF (SELECT count(*) FROM app.company_leads l WHERE l.ip_hash = p_ip_hash AND l.created_at > now() - interval '1 hour')
         >= app.setting_int('company_leads_per_ip_hour', 5) THEN
      RAISE EXCEPTION 'too_many_requests';
    END IF;
  END IF;
  INSERT INTO app.company_leads(company_name, contact_name, phone, email, need, ip_hash)
  VALUES (p_company_name, p_contact_name, p_phone, p_email, p_need, p_ip_hash);
END $$;
REVOKE EXECUTE ON FUNCTION app.company_lead_create(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.company_lead_create(text, text, text, text, text, text) TO app_user;

-- T-R5 and migration 004: a company never sees candidates' reports. 006 hid the reports themselves;
-- the escalation and the admin's decision on a report still named the complaint.
DROP POLICY audit_read ON audit_log;
CREATE POLICY audit_read ON audit_log FOR SELECT
  USING (app.is_admin() OR (company_id = app.current_company()
         AND NOT (actor_kind = 'candidate' AND action LIKE 'report.%')
         AND NOT (entity_type = 'complaint' AND actor_kind <> 'staff')));
