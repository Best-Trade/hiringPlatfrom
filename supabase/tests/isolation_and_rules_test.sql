-- =====================================================================
-- اختبارات العزل والقواعد — لازم كلها تعدّي قبل أي إطلاق
-- التشغيل: psql -v ON_ERROR_STOP=1 -f schema.sql ثم -f tests/isolation_and_rules_test.sql
-- بيطبع PASS لكل اختبار، وأي فشل بيوقف الملف بـ EXCEPTION.
-- =====================================================================
SET search_path = app, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tester') THEN
    CREATE ROLE tester LOGIN; GRANT app_user TO tester;
  END IF;
END $$;

-- ---------- seed (as owner) ----------
INSERT INTO consent_texts(purpose, version, body_ar) VALUES
 ('application_processing','1.0','...'),('voice_recording','1.0','...'),('company_talent_pool','1.0','...');

INSERT INTO companies(id,name,status,verification) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000001','Company A','active','verified'),
 ('bbbbbbbb-0000-0000-0000-000000000002','Company B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('aaaaaaaa-1111-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Recruiter A','a@a.test','recruiter'),
 ('bbbbbbbb-1111-0000-0000-000000000002','bbbbbbbb-0000-0000-0000-000000000002','Recruiter B','b@b.test','recruiter');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('aaaaaaaa-2222-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','sales-a','sales','Sales A','...','Cairo','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,9000,12000,'net','published',now(),'aaaaaaaa-1111-0000-0000-000000000001'),
 ('bbbbbbbb-2222-0000-0000-000000000002','bbbbbbbb-0000-0000-0000-000000000002','sec-b','admin_secretarial','Secretary B','...','Giza','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,8000,10000,'net','published',now(),'bbbbbbbb-1111-0000-0000-000000000002');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('cccccccc-0000-0000-0000-000000000001','Cand One','+201000000001',now()),
 ('cccccccc-0000-0000-0000-000000000002','Cand Two','+201000000002',now());
INSERT INTO consents(id,candidate_id,purpose,text_version) VALUES
 ('eeeeeeee-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001','application_processing','1.0');
INSERT INTO consents(candidate_id,purpose,text_version) VALUES
 ('cccccccc-0000-0000-0000-000000000002','application_processing','1.0');
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source,submitted_at) VALUES
 ('dddddddd-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001','aaaaaaaa-2222-0000-0000-000000000001','cv','submitted','facebook_ad',now()),
 ('dddddddd-0000-0000-0000-000000000002','cccccccc-0000-0000-0000-000000000002','bbbbbbbb-2222-0000-0000-000000000002','cv','submitted','search',now());
INSERT INTO profile_facts(candidate_id,fact_type,value,source) VALUES
 ('cccccccc-0000-0000-0000-000000000001','experience','{"title":"Sales"}','cv'),
 ('cccccccc-0000-0000-0000-000000000002','experience','{"title":"Secretary"}','cv');

-- ---------- tests (as non-owner app role) ----------
SET ROLE tester;

-- T1: company A staff can't see company B jobs/applications/candidates/facts
BEGIN;
SET LOCAL app.actor_kind = 'staff';
SET LOCAL app.company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SET LOCAL app.user_id = 'aaaaaaaa-1111-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.jobs WHERE company_id <> app.current_company()) <> 0 THEN RAISE EXCEPTION 'T1 FAIL jobs leak'; END IF;
  IF (SELECT count(*) FROM app.applications WHERE company_id <> app.current_company()) <> 0 THEN RAISE EXCEPTION 'T1 FAIL applications leak'; END IF;
  IF EXISTS (SELECT 1 FROM app.candidates WHERE id = 'cccccccc-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'T1 FAIL candidate leak'; END IF;
  IF EXISTS (SELECT 1 FROM app.profile_facts WHERE candidate_id = 'cccccccc-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'T1 FAIL facts leak'; END IF;
  IF (SELECT count(*) FROM app.candidates) <> 1 THEN RAISE EXCEPTION 'T1 FAIL own candidate not visible'; END IF;
  RAISE NOTICE 'PASS T1 company isolation (read)';
END $$;
COMMIT;

-- T2: company A can't write rows for company B
BEGIN;
SET LOCAL app.actor_kind = 'staff';
SET LOCAL app.company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN
    INSERT INTO app.job_requirements(job_id, company_id, kind, text) VALUES ('bbbbbbbb-2222-0000-0000-000000000002','bbbbbbbb-0000-0000-0000-000000000002','must','x');
    RAISE EXCEPTION 'T2 FAIL cross-company insert allowed';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS T2 company isolation (write)'; END;
END $$;
COMMIT;

-- T3: public job list hides salary when show_salary=false and needs no company context
BEGIN;
SET LOCAL app.actor_kind = 'candidate';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.public_jobs) <> 2 THEN RAISE EXCEPTION 'T3 FAIL public jobs count'; END IF;
  IF EXISTS (SELECT 1 FROM app.public_jobs WHERE salary_min IS NOT NULL) THEN RAISE EXCEPTION 'T3 FAIL hidden salary exposed'; END IF;
  RAISE NOTICE 'PASS T3 public job list';
END $$;
COMMIT;

-- T4: candidate sees only own applications
BEGIN;
SET LOCAL app.actor_kind = 'candidate';
SET LOCAL app.candidate_id = 'cccccccc-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.applications) <> 1 THEN RAISE EXCEPTION 'T4 FAIL candidate sees others'; END IF;
  RAISE NOTICE 'PASS T4 candidate self-access';
END $$;
COMMIT;

-- T5: rejecting requires staff + reason; system can't reject
BEGIN;
SET LOCAL app.actor_kind = 'staff';
SET LOCAL app.company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN
    INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind)
    VALUES ('dddddddd-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','submitted','rejected','system');
    RAISE EXCEPTION 'T5 FAIL automatic rejection allowed';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T5 no automatic rejection'; END;
END $$;
COMMIT;

-- T6: contact data can't be unlocked before shortlist
BEGIN;
SET LOCAL app.actor_kind = 'staff';
SET LOCAL app.company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN
    UPDATE app.applications SET contact_unlocked_at = now() WHERE id = 'dddddddd-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'T6 FAIL contact unlocked before shortlist';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T6 contact unlock only after shortlist'; END;
END $$;
COMMIT;

-- T7: talent pool requires active consent for that company; withdrawal removes entry
BEGIN;
SET LOCAL app.actor_kind = 'staff';
SET LOCAL app.company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
DO $$
DECLARE cid uuid;
BEGIN
  BEGIN
    INSERT INTO app.talent_pool_entries(company_id, candidate_id, consent_id, added_by, retain_until)
    VALUES ('aaaaaaaa-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001','eeeeeeee-0000-0000-0000-000000000001','aaaaaaaa-1111-0000-0000-000000000001', current_date + 180);
    RAISE EXCEPTION 'T7 FAIL pool without pool consent';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'T7 FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'PASS T7a pool needs its own consent';
  END;
END $$;
COMMIT;

BEGIN;
SET LOCAL app.actor_kind = 'candidate';
SET LOCAL app.candidate_id = 'cccccccc-0000-0000-0000-000000000001';
INSERT INTO app.consents(candidate_id, purpose, text_version, company_id)
VALUES ('cccccccc-0000-0000-0000-000000000001','company_talent_pool','1.0','aaaaaaaa-0000-0000-0000-000000000001');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind = 'staff';
SET LOCAL app.company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
INSERT INTO app.talent_pool_entries(company_id, candidate_id, consent_id, added_by, retain_until)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001', id, 'aaaaaaaa-1111-0000-0000-000000000001', current_date + 180
FROM app.consents WHERE candidate_id = 'cccccccc-0000-0000-0000-000000000001' AND purpose = 'company_talent_pool' AND withdrawn_at IS NULL;
COMMIT;

BEGIN;
SET LOCAL app.actor_kind = 'candidate';
SET LOCAL app.candidate_id = 'cccccccc-0000-0000-0000-000000000001';
UPDATE app.consents SET withdrawn_at = now() WHERE candidate_id = 'cccccccc-0000-0000-0000-000000000001' AND purpose = 'company_talent_pool';
COMMIT;

BEGIN;
SET LOCAL app.actor_kind = 'staff';
SET LOCAL app.company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.talent_pool_entries) THEN RAISE EXCEPTION 'T7 FAIL pool entry survived withdrawal'; END IF;
  RAISE NOTICE 'PASS T7b withdrawal removes pool entry';
END $$;
COMMIT;

-- T8: insufficient evidence can't be "ranked". Since migration 024 only the system writes scores, so the check runs as the owner,
-- and the API role is refused outright (T8b).
RESET ROLE;
BEGIN;
SET LOCAL app.actor_kind = 'system';
DO $$ BEGIN
  BEGIN
    INSERT INTO app.match_results(application_id, company_id, match_score, data_coverage, evidence_confidence, coverage_threshold, state, must_met, must_total, model_version, prompt_version)
    VALUES ('dddddddd-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001',95,40,'low',60,'ranked',1,2,'m1','p1');
    RAISE EXCEPTION 'T8 FAIL low coverage ranked';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T8 coverage threshold enforced'; END;
END $$;
COMMIT;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind = 'system';
DO $$ BEGIN
  BEGIN
    INSERT INTO app.match_results(application_id, company_id, match_score, data_coverage, evidence_confidence, coverage_threshold, state, must_met, must_total, model_version, prompt_version)
    VALUES ('dddddddd-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001',95,90,'high',60,'ranked',1,2,'m1','p1');
    RAISE EXCEPTION 'T8b FAIL the API role wrote a score';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS T8b the API role cannot write scores (migration 024)'; END;
END $$;
COMMIT;

-- T9: submit needs application_processing consent
BEGIN;
SET LOCAL app.actor_kind = 'system';
INSERT INTO app.candidates(id, full_name, phone_e164) VALUES ('cccccccc-0000-0000-0000-000000000003','No Consent','+201000000003');
DO $$ BEGIN
  BEGIN
    INSERT INTO app.applications(candidate_id, job_id, method, status, application_source, submitted_at)
    VALUES ('cccccccc-0000-0000-0000-000000000003','aaaaaaaa-2222-0000-0000-000000000001','cv','submitted','search',now());
    RAISE EXCEPTION 'T9 FAIL submitted without consent';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'T9 FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'PASS T9 processing consent required';
  END;
END $$;
ROLLBACK;

-- T10: audit log is append-only for the app role
DO $$ BEGIN
  BEGIN
    UPDATE app.audit_log SET action = 'x';
    RAISE EXCEPTION 'T10 FAIL audit log editable';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS T10 audit log append-only'; END;
END $$;

RESET ROLE;
