-- =====================================================================
-- Phase 3, migration 025: pilot operations, part 1 (docs/phase-3/BATCH-9-PILOT-OPERATIONS.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/pilot_operations_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * anyone can leave a company lead; only admins read leads; the same phone within a day makes no second lead
--   * only an admin creates a company, with its owner; the owner sets a password from a one-time setup link
--   * a public job page tells "gone" (410) apart from "never existed" (404)
--   * a final decision (hired, rejected, offer_declined) is taken once, by an owner or recruiter, from the shortlist on;
--     hiring schedules the 90-day check (internal measurement)
--   * a candidate can confirm or correct their own facts but can never mark one verified
-- =====================================================================
SET search_path = app, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tester') THEN CREATE ROLE tester LOGIN; GRANT app_user TO tester; END IF;
END $$;

CREATE OR REPLACE FUNCTION app.expect_error(p_sql text, p_like text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql;
  EXCEPTION WHEN others THEN
    IF SQLERRM ILIKE '%' || p_like || '%' THEN RAISE NOTICE 'PASS %', p_label; RETURN; END IF;
    RAISE EXCEPTION '% FAIL: wrong error: %', p_label, SQLERRM;
  END;
  RAISE EXCEPTION '% FAIL: statement succeeded', p_label;
END $$;
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text) TO app_user;

-- ---------- seed (as owner) ----------
INSERT INTO admin_users(id,full_name,email) VALUES ('ad000000-0000-0000-0000-000000000001','Admin','admin@p.test');
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('a1000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Manager A','ma@a.test','dept_manager'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','po-open','sales','Open','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','po-closed','sales','Closed','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','closed',now() - interval '9 days','a1000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','po-draft','sales','Draft','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','draft',NULL,'a1000000-0000-0000-0000-000000000001');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Mona','+201800000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Omar','+201800000002',now()),
 ('c0000000-0000-0000-0000-000000000003','Sara','+201800000003',now()),
 ('c0000000-0000-0000-0000-000000000004','Hany','+201800000004',now());
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version) SELECT id, 'application_processing', 'v1' FROM candidates;
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','shortlisted','direct',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','interview_scheduled','direct',now()),
 ('a4000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-000000000004','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','shortlisted','direct',now());
INSERT INTO profile_facts(id,candidate_id,fact_type,value,source,status) VALUES
 ('f0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','skill','{"name":"Excel"}','cv','extracted'),
 ('f0000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','skill','{"name":"Word"}','cv','extracted');

-- ---------- leads ----------
SET ROLE tester;
BEGIN;  -- anonymous: no context at all
DO $$ DECLARE l1 uuid; l2 uuid; BEGIN
  l1 := app.create_company_lead('Lead Co', 'Ali', '+201000000099', 'ali@lead.test', 'Two sales reps');
  l2 := app.create_company_lead('Lead Co', 'Ali', '+201000000099', NULL, 'again');
  IF l1 IS NULL OR l1 <> l2 THEN RAISE EXCEPTION 'P1 FAIL same phone made a second lead'; END IF;
  IF (SELECT count(*) FROM app.company_leads) <> 0 THEN RAISE EXCEPTION 'P1 FAIL anonymous reads leads'; END IF;
  RAISE NOTICE 'PASS P1 anyone leaves a lead; the same phone within a day is one lead; leads are not readable';
END $$;
SELECT app.expect_error($$SELECT app.create_company_lead('X', 'Y', '0100', NULL, 'need')$$, 'invalid_phone', 'P2 a bad phone is refused');
SELECT app.expect_error($$SELECT app.create_company_lead('', 'Y', '+201000000098', NULL, 'need')$$, 'invalid_lead', 'P2b empty fields are refused');
SELECT app.expect_error($$INSERT INTO app.company_leads(company_name,contact_name,phone,need) VALUES ('a','b','+201000000097','c')$$, 'permission denied', 'P2c nobody inserts leads directly');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.company_leads) <> 0 THEN RAISE EXCEPTION 'P3 FAIL staff reads leads'; END IF;
END $$;
SELECT app.expect_error($$SELECT app.admin_create_company('Evil', NULL, 'x@evil.test', 'X', NULL)$$, 'forbidden', 'P3 a company cannot create companies');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ DECLARE r jsonb; lid uuid; BEGIN
  SELECT id INTO lid FROM app.company_leads;
  IF lid IS NULL THEN RAISE EXCEPTION 'P4 FAIL admin sees no lead'; END IF;
  r := app.admin_create_company('New Co', 'Retail', 'owner@new.test', 'New Owner', lid);
  IF NOT EXISTS (SELECT 1 FROM app.companies WHERE id = (r->>'company_id')::uuid AND status = 'pending_verification') THEN RAISE EXCEPTION 'P4 FAIL company %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.staff_users WHERE id = (r->>'owner_staff_id')::uuid AND role = 'company_owner' AND email = 'owner@new.test') THEN RAISE EXCEPTION 'P4 FAIL owner'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.company_subscriptions WHERE company_id = (r->>'company_id')::uuid AND status = 'trial') THEN RAISE EXCEPTION 'P4 FAIL trial'; END IF;
  IF (SELECT status FROM app.company_leads WHERE id = lid) <> 'converted' THEN RAISE EXCEPTION 'P4 FAIL lead not converted'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action = 'company.create' AND entity_id = (r->>'company_id')::uuid) THEN RAISE EXCEPTION 'P4 FAIL audit'; END IF;
  PERFORM app.issue_staff_setup_token((r->>'owner_staff_id')::uuid, repeat('a', 64));
  RAISE NOTICE 'PASS P4 an admin creates a company with its owner and a trial, converts the lead, and it is audited';
END $$;
SELECT app.expect_error($$SELECT app.admin_create_company('Dup', NULL, 'OA@a.test', 'X', NULL)$$, 'email_taken', 'P5 an owner email already in use is refused');
SELECT app.expect_error($$SELECT app.issue_staff_setup_token('a1000000-0000-0000-0000-000000000001', 'short')$$, 'invalid_token_hash', 'P5b a setup token must be a sha256 hex');
COMMIT;

-- ---------- password setup (anonymous) ----------
BEGIN;
SELECT app.expect_error($$SELECT app.staff_set_password(repeat('b', 64), '$pbkdf2-sha256$600000$' || repeat('x', 60))$$, 'setup_link_invalid', 'P6 an unknown setup link is refused');
DO $$ DECLARE sid uuid; BEGIN
  sid := app.staff_set_password(repeat('a', 64), '$pbkdf2-sha256$600000$' || repeat('x', 60));
  IF sid IS NULL THEN RAISE EXCEPTION 'P7 FAIL'; END IF;
  RAISE NOTICE 'PASS P7 the owner sets a password once from the link';
END $$;
SELECT app.expect_error($$SELECT app.staff_set_password(repeat('a', 64), '$pbkdf2-sha256$600000$' || repeat('y', 60))$$, 'setup_link_invalid', 'P8 the link works once');
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.staff_credentials c JOIN app.staff_users s ON s.id = c.staff_id WHERE s.email = 'owner@new.test') THEN
    RAISE EXCEPTION 'P7 FAIL no credentials'; END IF;
  UPDATE app.staff_setup_tokens SET used_at = NULL, expires_at = now() - interval '1 minute';
END $$;
SET ROLE tester;
SELECT app.expect_error($$SELECT app.staff_set_password(repeat('a', 64), '$pbkdf2-sha256$600000$' || repeat('z', 60))$$, 'setup_link_invalid', 'P8b an expired link is refused');

-- ---------- public job page ----------
DO $$ BEGIN
  IF app.public_job_gone('po-open') OR NOT app.public_job_gone('po-closed') OR app.public_job_gone('po-draft') OR app.public_job_gone('nope') THEN
    RAISE EXCEPTION 'P9 FAIL'; END IF;
  RAISE NOTICE 'PASS P9 a closed job is gone (410); a draft or unknown slug is not found (404); an open job is neither';
  IF (SELECT count(*) FROM app.category_settings) <> 12 THEN RAISE EXCEPTION 'P10 FAIL'; END IF;
  RAISE NOTICE 'PASS P10 anyone reads the 12 categories';
END $$;

-- ---------- final decisions ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000001', 'hired', NULL, current_date + 7, NULL)$$, 'forbidden', 'P11 a department manager does not decide');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000001', 'hired', NULL, current_date + 7, NULL)$$, 'application_not_found', 'P12 another company cannot decide');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000002', 'hired', NULL, current_date + 7, NULL)$$, 'decision_not_allowed', 'P13 no decision before the shortlist');
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000001', 'hired', NULL, NULL, NULL)$$, 'start_date_required', 'P14 hiring needs a start date');
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000001', 'hired', NULL, current_date - 60, NULL)$$, 'start_date_invalid', 'P14b a start date more than 30 days ago is refused');
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000003', 'rejected', NULL, NULL, NULL)$$, 'reason_required', 'P15 a rejection needs a reason');
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000003', 'rejected', 'made_up', NULL, NULL)$$, 'invalid_reason', 'P15b from the list');
DO $$ DECLARE d uuid; BEGIN
  d := app.record_decision('a4000000-0000-0000-0000-000000000001', 'hired', NULL, current_date + 7, 'Two campaigns a month');
  IF (SELECT status FROM app.applications WHERE id = 'a4000000-0000-0000-0000-000000000001') <> 'hired' THEN RAISE EXCEPTION 'P16 FAIL status'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.decisions WHERE id = d AND decision = 'hired' AND decided_by = 'a1000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'P16 FAIL decision'; END IF;
  IF (SELECT due_at FROM app.hire_outcomes WHERE decision_id = d) <> current_date + 97 THEN RAISE EXCEPTION 'P16 FAIL 90-day check'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.application_status_history WHERE application_id = 'a4000000-0000-0000-0000-000000000001' AND to_status = 'hired' AND changed_by_kind = 'staff') THEN RAISE EXCEPTION 'P16 FAIL history'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action = 'application.decision' AND entity_id = 'a4000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'P16 FAIL audit'; END IF;
  RAISE NOTICE 'PASS P16 hiring records the decision, the 90-day check (start + 90), history and audit';
  d := app.record_decision('a4000000-0000-0000-0000-000000000003', 'rejected', 'stronger_candidates', NULL, NULL);
  d := app.record_decision('a4000000-0000-0000-0000-000000000004', 'offer_declined', NULL, NULL, NULL);
  IF (SELECT array_agg(status::text ORDER BY id) FROM app.applications WHERE id IN ('a4000000-0000-0000-0000-000000000003','a4000000-0000-0000-0000-000000000004'))
     <> ARRAY['rejected','offer_declined'] THEN RAISE EXCEPTION 'P17 FAIL'; END IF;
  IF EXISTS (SELECT 1 FROM app.hire_outcomes h JOIN app.decisions x ON x.id = h.decision_id WHERE x.decision <> 'hired') THEN RAISE EXCEPTION 'P17 FAIL outcome'; END IF;
  RAISE NOTICE 'PASS P17 a rejection after interview and a declined offer are recorded, with no 90-day check';
END $$;
SELECT app.expect_error($$SELECT app.record_decision('a4000000-0000-0000-0000-000000000001', 'rejected', 'stronger_candidates', NULL, NULL)$$, 'already_decided', 'P18 a decision is taken once');
SELECT app.expect_error($$INSERT INTO app.decisions(application_id,company_id,decision,decided_by,reason_code) VALUES ('a4000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','rejected','a1000000-0000-0000-0000-000000000002','x')$$, 'permission denied', 'P19 nobody writes decisions directly');
COMMIT;

-- ---------- facts ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.profile_facts SET status = 'verified' WHERE id = 'f0000000-0000-0000-0000-000000000001'$$, 'fact_change_not_allowed', 'P20 a candidate cannot verify their own fact');
SELECT app.expect_error($$UPDATE app.profile_facts SET source = 'human_verified' WHERE id = 'f0000000-0000-0000-0000-000000000001'$$, 'fact_change_not_allowed', 'P20b nor claim a verified source');
SELECT app.expect_error($$INSERT INTO app.profile_facts(candidate_id,fact_type,value,source,status) VALUES ('c0000000-0000-0000-0000-000000000001','skill','{}','manual','verified')$$, 'fact_change_not_allowed', 'P20c nor insert a verified fact');
DO $$ DECLARE n int; BEGIN
  UPDATE app.profile_facts SET status = 'candidate_confirmed' WHERE id = 'f0000000-0000-0000-0000-000000000001';
  UPDATE app.profile_facts SET status = 'candidate_confirmed' WHERE id = 'f0000000-0000-0000-0000-000000000002';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 OR (SELECT status FROM app.profile_facts WHERE id = 'f0000000-0000-0000-0000-000000000001') <> 'candidate_confirmed' THEN RAISE EXCEPTION 'P21 FAIL'; END IF;
  RAISE NOTICE 'PASS P21 a candidate confirms their own fact and cannot touch another candidate''s';
END $$;
COMMIT;
RESET ROLE;
