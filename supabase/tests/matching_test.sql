-- =====================================================================
-- Phase 3, migration 024: rule-based matching (docs/phase-3/BATCH-8-MATCHING.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/matching_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test (owner decision 9 Dec 2026: clear rules now, no AI):
--   * per requirement: the candidate's own yes/no, else a profile fact of the requirement's type, else unverified
--   * the three scores are computed with the TECH-SPEC formulas (match on evidenced only, coverage, weighted confidence)
--   * below the coverage threshold the state is insufficient_evidence; matching never changes a stage
--   * results are recomputed when the evidence changes; only the cron role runs it; nobody else writes scores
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
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text) TO app_user, app_jobs;

-- ---------- seed (as owner) ----------
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
UPDATE company_subscriptions SET plan_code = 'pro';
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','m-1','sales','Sales','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001');
-- weights: R1 must 2 (uncertain), R2 must 2 (language), R3 nice 1 (certificate), R4 nice 1 (nothing)
INSERT INTO job_requirements(id,job_id,company_id,kind,text,weight,fact_type,is_uncertain,position) VALUES
 ('a3000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','must','Driving licence',2,NULL,true,0),
 ('a3000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','must','Good English',2,'language',false,1),
 ('a3000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','nice','Sales certificate',1,'certificate',false,2),
 ('a3000000-0000-0000-0000-000000000004','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','nice','Knows Excel',1,NULL,false,3);
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Mona','+201800000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Omar','+201800000002',now()),
 ('c0000000-0000-0000-0000-000000000003','Sara','+201800000003',now());
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version) SELECT id, 'application_processing', 'v1' FROM candidates;
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','withdrawn','direct',now());
-- Mona: yes to the licence, a verified English fact (recent), a certificate she confirmed (CV, old)
INSERT INTO application_requirement_answers(application_id,company_id,requirement_id,answer) VALUES
 ('a4000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000001',true),
 ('a4000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000001',false);
INSERT INTO profile_facts(id,candidate_id,fact_type,value,source,source_excerpt,status,fact_date) VALUES
 ('f0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','language','{"name":"English","level":"good"}','human_verified','IELTS 7','verified', current_date - 100),
 ('f0000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000001','certificate','{"name":"Sales 101"}','cv',NULL,'candidate_confirmed', current_date - 2000);

-- ---------- who may run it ----------
DO $$ BEGIN
  IF has_function_privilege('app_user', 'app.compute_match(uuid)', 'EXECUTE') OR has_function_privilege('app_jobs', 'app.compute_match(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'M1 FAIL compute_match is callable'; END IF;
  RAISE NOTICE 'PASS M1 nobody calls compute_match directly; the cron role runs refresh_matches through run_job';
END $$;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.match_results(application_id,company_id,match_score,data_coverage,evidence_confidence,coverage_threshold,state,must_met,must_total,model_version,prompt_version)
  VALUES ('a4000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001',100,100,'high',60,'ranked',2,2,'x','x')$$, 'permission denied', 'M2 a company cannot write its own scores');
SELECT app.expect_error($$UPDATE app.requirement_checks SET result = 'met'$$, 'permission denied', 'M2b nor change a check');
COMMIT;
RESET ROLE;

SET ROLE app_jobs;
DO $$ DECLARE r jsonb; BEGIN
  r := app.run_job('refresh_matches');
  IF (r->>'ok')::boolean IS NOT TRUE OR (r->'result'->>'computed')::int <> 2 THEN RAISE EXCEPTION 'M3 FAIL %', r; END IF;
  RAISE NOTICE 'PASS M3 the open applications are computed; a withdrawn one is not';
  r := app.run_job('refresh_matches');
  IF (r->'result'->>'computed')::int <> 0 THEN RAISE EXCEPTION 'M3b FAIL %', r; END IF;
  RAISE NOTICE 'PASS M3b nothing changed, nothing recomputed';
END $$;
RESET ROLE;

-- ---------- Mona: the formulas ----------
DO $$ DECLARE m match_results; c record; BEGIN
  SELECT * INTO m FROM match_results WHERE application_id = 'a4000000-0000-0000-0000-000000000001' AND is_current;
  -- evidenced: R1 met (w2, v1), R2 met (w2, v1), R3 partial (w1, v0.5); R4 unverified
  -- match = (2+2+0.5)/(2+2+1) = 90.00 ; coverage = 5/6 = 83.33
  IF m.match_score <> 90.00 OR m.data_coverage <> 83.33 THEN RAISE EXCEPTION 'M4 FAIL match % coverage %', m.match_score, m.data_coverage; END IF;
  RAISE NOTICE 'PASS M4 match counts evidenced requirements only; coverage is the evidenced weight';
  IF m.state <> 'ranked' OR m.must_met <> 2 OR m.must_total <> 2 OR m.coverage_threshold <> 60 THEN RAISE EXCEPTION 'M5 FAIL %', m; END IF;
  RAISE NOTICE 'PASS M5 above the 60%% threshold the state is ranked; both musts met';
  -- confidences: R1 self-declared yes = 0.38 low; R2 verified recent = 0.80 high; R3 cv old no excerpt = 0.50 medium
  -- weighted: (2*0.38 + 2*0.80 + 1*0.50)/5 = 0.572 -> medium
  IF m.evidence_confidence <> 'medium' OR m.model_version <> 'rules-v1' THEN RAISE EXCEPTION 'M6 FAIL %', m; END IF;
  RAISE NOTICE 'PASS M6 evidence confidence is the weighted mean of the checks; the rules version is stored';
  SELECT * INTO c FROM requirement_checks WHERE match_result_id = m.id AND requirement_id = 'a3000000-0000-0000-0000-000000000001';
  IF c.result <> 'met' OR c.confidence <> 'low' OR c.evidence_source <> 'manual' OR c.evidence_fact_id IS NOT NULL THEN RAISE EXCEPTION 'M7 FAIL %', c; END IF;
  RAISE NOTICE 'PASS M7 the candidate''s own yes is met, but only low confidence';
  SELECT * INTO c FROM requirement_checks WHERE match_result_id = m.id AND requirement_id = 'a3000000-0000-0000-0000-000000000002';
  IF c.result <> 'met' OR c.confidence <> 'high' OR c.evidence_fact_id <> 'f0000000-0000-0000-0000-000000000001' OR c.evidence_text <> 'IELTS 7' THEN RAISE EXCEPTION 'M8 FAIL %', c; END IF;
  RAISE NOTICE 'PASS M8 a verified fact of the requirement''s type is met with its excerpt and source';
  SELECT * INTO c FROM requirement_checks WHERE match_result_id = m.id AND requirement_id = 'a3000000-0000-0000-0000-000000000003';
  IF c.result <> 'partial' OR c.confidence <> 'medium' THEN RAISE EXCEPTION 'M9 FAIL %', c; END IF;
  RAISE NOTICE 'PASS M9 an unverified fact of the right type is only partial';
  SELECT * INTO c FROM requirement_checks WHERE match_result_id = m.id AND requirement_id = 'a3000000-0000-0000-0000-000000000004';
  IF c.result <> 'unverified' OR c.confidence IS NOT NULL OR c.evidence_text IS NOT NULL THEN RAISE EXCEPTION 'M10 FAIL %', c; END IF;
  RAISE NOTICE 'PASS M10 no evidence is unverified, never not_met';
END $$;

-- ---------- Omar: said no, nothing else ----------
DO $$ DECLARE m match_results; BEGIN
  SELECT * INTO m FROM match_results WHERE application_id = 'a4000000-0000-0000-0000-000000000002' AND is_current;
  -- evidenced: R1 not_met (w2) only -> match 0, coverage 2/6 = 33.33 -> insufficient evidence
  IF m.match_score <> 0 OR m.data_coverage <> 33.33 OR m.state <> 'insufficient_evidence' OR m.must_met <> 0 THEN RAISE EXCEPTION 'M11 FAIL %', m; END IF;
  RAISE NOTICE 'PASS M11 below the threshold the state is insufficient_evidence (never rejected)';
  IF (SELECT status FROM applications WHERE id = 'a4000000-0000-0000-0000-000000000002') <> 'submitted' THEN RAISE EXCEPTION 'M12 FAIL'; END IF;
  IF EXISTS (SELECT 1 FROM application_status_history WHERE application_id IN ('a4000000-0000-0000-0000-000000000001','a4000000-0000-0000-0000-000000000002')) THEN
    RAISE EXCEPTION 'M12 FAIL history'; END IF;
  RAISE NOTICE 'PASS M12 matching never moves an application';
END $$;

-- ---------- new evidence, new result ----------
-- Its own transaction, so the change is later than the last result even when a runner sends the file as one batch.
BEGIN;
UPDATE profile_facts SET status = 'verified', source = 'human_verified'
 WHERE id = 'f0000000-0000-0000-0000-000000000002';
COMMIT;
SET ROLE app_jobs;
DO $$ DECLARE r jsonb; BEGIN
  r := app.run_job('refresh_matches');
  IF (r->'result'->>'computed')::int <> 1 THEN RAISE EXCEPTION 'M13 FAIL %', r; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE m match_results; BEGIN
  SELECT * INTO m FROM match_results WHERE application_id = 'a4000000-0000-0000-0000-000000000001' AND is_current;
  IF m.match_score <> 100.00 THEN RAISE EXCEPTION 'M13 FAIL %', m; END IF;
  IF (SELECT count(*) FROM match_results WHERE application_id = 'a4000000-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'M13 FAIL history'; END IF;
  RAISE NOTICE 'PASS M13 a changed fact recomputes; the old result is kept, not current';
END $$;

-- ---------- who reads ----------
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.match_results) OR EXISTS (SELECT 1 FROM app.requirement_checks) THEN RAISE EXCEPTION 'M14 FAIL'; END IF;
  RAISE NOTICE 'PASS M14 another company sees no scores';
END $$;
COMMIT;
RESET ROLE;
