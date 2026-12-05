-- =====================================================================
-- اختبارات الموافقات والحذف والاعتراض والتسجيلات — لازم كلها تعدّي قبل الإطلاق
--   psql -v ON_ERROR_STOP=1 -f schema.sql -f 002_post_hire.sql -f 003_internships.sql -f tests/privacy_test.sql
-- =====================================================================
SET search_path = app, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tester') THEN CREATE ROLE tester LOGIN; GRANT app_user TO tester; END IF;
END $$;

CREATE OR REPLACE FUNCTION app.expect_error(p_sql text, p_like text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN others THEN
    IF SQLERRM ILIKE '%' || p_like || '%' THEN RAISE NOTICE 'PASS %', p_label; RETURN; END IF;
    RAISE EXCEPTION '% FAIL: wrong error: %', p_label, SQLERRM;
  END;
  RAISE EXCEPTION '% FAIL: statement succeeded', p_label;
END $$;
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text) TO app_user;

-- ---------- seed (owner) ----------
INSERT INTO consent_texts(purpose, version, body_ar) VALUES
 ('application_processing','1.0','...'),('voice_recording','1.0','...'),('company_talent_pool','1.0','...') ON CONFLICT DO NOTHING;
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-00000000f001','Priv A','active','verified'),
 ('b0000000-0000-0000-0000-00000000f002','Priv B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','HR PA','hr@pa.t','recruiter'),
 ('b1000000-0000-0000-0000-00000000f002','b0000000-0000-0000-0000-00000000f002','HR PB','hr@pb.t','recruiter');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','pa-sm','social_media','SM','...','Cairo','full_time','hybrid','{0,1,2,3,4}','10:00','18:00',40,9000,12000,'net','published',now(),'a1000000-0000-0000-0000-00000000f001');
INSERT INTO screening_questions(id,job_id,company_id,stage,qtype,prompt) VALUES
 ('a3000000-0000-0000-0000-00000000f001','a2000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','voice_interview','voice','احكي عن حملة');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-00000000f001','Priv One','+201300000001',now()),
 ('c0000000-0000-0000-0000-00000000f002','Priv Two','+201300000002',now());
INSERT INTO consents(id,candidate_id,purpose,text_version) VALUES
 ('e0000000-0000-0000-0000-00000000f001','c0000000-0000-0000-0000-00000000f001','application_processing','1.0');
INSERT INTO consents(id,candidate_id,purpose,text_version,job_id) VALUES
 ('e0000000-0000-0000-0000-00000000f002','c0000000-0000-0000-0000-00000000f001','voice_recording','1.0','a2000000-0000-0000-0000-00000000f001');
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source,submitted_at) VALUES
 ('d0000000-0000-0000-0000-00000000f001','c0000000-0000-0000-0000-00000000f001','a2000000-0000-0000-0000-00000000f001','cv','under_review','search',now());
INSERT INTO voice_interviews(id,application_id,company_id,status,recording_consent_id,expires_at) VALUES
 ('a4000000-0000-0000-0000-00000000f001','d0000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','completed','e0000000-0000-0000-0000-00000000f002',now()+interval '3 days');
INSERT INTO voice_answers(id,voice_interview_id,company_id,question_id,audio_storage_key,transcript,transcription) VALUES
 ('a5000000-0000-0000-0000-00000000f001','a4000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','a3000000-0000-0000-0000-00000000f001','enc/audio1','...','done');
INSERT INTO appeals(id,candidate_id,application_id,company_id,kind,body,due_at) VALUES
 ('a6000000-0000-0000-0000-00000000f001','c0000000-0000-0000-0000-00000000f001','d0000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','transcription_error','التفريغ غلط',now()+interval '5 days');
INSERT INTO deletion_requests(id,candidate_id,due_at) VALUES ('a7000000-0000-0000-0000-00000000f001','c0000000-0000-0000-0000-00000000f001',now()+interval '30 days');

SET ROLE tester;

-- ---------- P1: consents are a permanent record ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-00000000f001';
SELECT app.expect_error($$DELETE FROM app.consents WHERE id='e0000000-0000-0000-0000-00000000f002'$$, 'permission denied', 'P1a a consent cannot be deleted, only withdrawn');
SELECT app.expect_error($$UPDATE app.consents SET purpose='job_alerts' WHERE id='e0000000-0000-0000-0000-00000000f002'$$, 'permission denied', 'P1b consent purpose/text cannot be edited');
UPDATE consents SET withdrawn_at = now() WHERE id='e0000000-0000-0000-0000-00000000f002';
SELECT app.expect_error($$UPDATE app.consents SET withdrawn_at = NULL WHERE id='e0000000-0000-0000-0000-00000000f002'$$, 'consent_withdrawal_is_final', 'P1c a withdrawal cannot be undone (new consent = new row)');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.consents WHERE id='e0000000-0000-0000-0000-00000000f002' AND withdrawn_at IS NOT NULL) THEN RAISE EXCEPTION 'P1 FAIL withdrawal record'; END IF;
  RAISE NOTICE 'PASS P1d withdrawal is recorded and kept';
END $$;
COMMIT;

-- ---------- P2: appeals ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-00000000f002';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.appeals) THEN RAISE EXCEPTION 'P2 FAIL candidate sees another candidate''s appeal'; END IF;
  RAISE NOTICE 'PASS P2a candidates see only their own appeals';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-00000000f002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-00000000f002';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.appeals) THEN RAISE EXCEPTION 'P2 FAIL other company sees appeal'; END IF;
  RAISE NOTICE 'PASS P2b another company cannot see the appeal';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-00000000f001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-00000000f001';
SELECT app.expect_error($$UPDATE app.appeals SET status='rejected' WHERE id='a6000000-0000-0000-0000-00000000f001'$$, 'appeals_check', 'P2c an appeal cannot be closed without who and why');
SELECT app.expect_error($$DELETE FROM app.appeals$$, 'permission denied', 'P2d appeals cannot be deleted');
COMMIT;

-- ---------- P3: deletion requests ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-00000000f001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-00000000f001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.deletion_requests) THEN RAISE EXCEPTION 'P3 FAIL company sees deletion requests'; END IF;
  RAISE NOTICE 'PASS P3a companies cannot see deletion requests';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-00000000f001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.deletion_requests) <> 1 THEN RAISE EXCEPTION 'P3 FAIL candidate own request'; END IF;
  RAISE NOTICE 'PASS P3b candidate sees own deletion request';
END $$;
SELECT app.expect_error($$DELETE FROM app.deletion_requests$$, 'permission denied', 'P3c a deletion request cannot be deleted');
COMMIT;

-- ---------- P4: recordings ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-00000000f002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-00000000f002';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.voice_answers) OR EXISTS (SELECT 1 FROM app.voice_interviews) THEN RAISE EXCEPTION 'P4 FAIL recordings leak'; END IF;
  RAISE NOTICE 'PASS P4a another company cannot see recordings or transcripts';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-00000000f001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-00000000f001';
SELECT app.expect_error($$INSERT INTO app.recording_access_log(voice_answer_id,company_id,actor_kind,actor_id,action) VALUES ('a5000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','staff','a1000000-0000-0000-0000-00000000f001','download')$$,
  'recording_access_log_check', 'P4b downloading a recording needs a written reason');
INSERT INTO recording_access_log(voice_answer_id,company_id,actor_kind,actor_id,action) VALUES ('a5000000-0000-0000-0000-00000000f001','a0000000-0000-0000-0000-00000000f001','staff','a1000000-0000-0000-0000-00000000f001','play');
SELECT app.expect_error($$DELETE FROM app.recording_access_log$$, 'permission denied', 'P4c recording access log is append-only');
SELECT app.expect_error($$UPDATE app.voice_interviews SET legal_hold = true WHERE id='a4000000-0000-0000-0000-00000000f001'$$, 'voice_interviews_check', 'P4d legal hold needs a reason');
COMMIT;

-- ---------- S: session context & schema hardening ----------
-- S1: no context = sees nothing (fail closed)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.applications) OR EXISTS (SELECT 1 FROM app.voice_answers) OR EXISTS (SELECT 1 FROM app.candidates) THEN
    RAISE EXCEPTION 'S1 FAIL data visible without session context'; END IF;
  RAISE NOTICE 'PASS S1 without session context the app role sees nothing';
END $$;
-- S2: SET LOCAL ends with the transaction (no leak to the next request on a pooled connection)
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-00000000f001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-00000000f001';
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM app.applications) THEN RAISE EXCEPTION 'S2 FAIL setup'; END IF; END $$;
COMMIT;
DO $$ BEGIN
  IF app.current_company() IS NOT NULL OR EXISTS (SELECT 1 FROM app.applications) THEN RAISE EXCEPTION 'S2 FAIL context leaked after commit'; END IF;
  RAISE NOTICE 'PASS S2 SET LOCAL context is cleared when the transaction ends';
END $$;
-- S3: untrusted roles cannot create objects in public or app (no shadowing of SECURITY DEFINER lookups)
SELECT app.expect_error($$CREATE TABLE public.evil(x int)$$, 'permission denied', 'S3a app role cannot create in schema public');
SELECT app.expect_error($$CREATE FUNCTION app.evil() RETURNS int LANGUAGE sql AS 'select 1'$$, 'permission denied', 'S3b app role cannot create in schema app');
RESET ROLE;
-- S4: every SECURITY DEFINER function pins search_path with pg_temp last
DO $$ DECLARE bad text; BEGIN
  SELECT string_agg(p.proname, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'app' AND p.prosecdef
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%pg_temp');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'S4 FAIL definer functions without pinned search_path: %', bad; END IF;
  RAISE NOTICE 'PASS S4 all SECURITY DEFINER functions pin search_path (pg_temp last)';
END $$;
-- S5: the app role cannot bypass RLS
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('app_user','app_jobs') AND (rolbypassrls OR rolsuper)) THEN RAISE EXCEPTION 'S5 FAIL'; END IF;
  RAISE NOTICE 'PASS S5 app roles have no BYPASSRLS / superuser';
END $$;

DO $$ BEGIN RAISE NOTICE 'ALL PRIVACY TESTS PASSED'; END $$;
