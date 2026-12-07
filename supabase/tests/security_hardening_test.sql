-- =====================================================================
-- اختبارات تقفيل ثغرات الصلاحيات (migration 006)
-- التشغيل: كل الـ migrations بالترتيب، وبعدها:
--   psql -v ON_ERROR_STOP=1 -f tests/security_hardening_test.sql
-- أرقام S1..S14 هي نفس أرقام docs/audit/PHASE-0-AUDIT.md.
-- S15 و S16 و S14b اتكشفوا أثناء كتابة 006.
-- كل قسم (بين علامتين "-- >>>") مستقل: BEGIN ... ROLLBACK.
-- التجهيز وتغيير الدور في transaction لوحدهم عشان ROLLBACK مايمسحهمش لو الملف اتبعت دفعة واحدة.
-- =====================================================================
SET search_path = app, public;

BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tester') THEN
    CREATE ROLE tester LOGIN; GRANT app_user TO tester;
  END IF;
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

-- RLS بيخفي الصفوف من غير خطأ: لازم الأمر مايأثرش على أي صف
CREATE OR REPLACE FUNCTION app.expect_rows(p_sql text, p_rows bigint, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> p_rows THEN RAISE EXCEPTION '% FAIL: % rows, expected %', p_label, n, p_rows; END IF;
  RAISE NOTICE 'PASS %', p_label;
END $$;
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text), app.expect_rows(text,bigint,text) TO app_user;

-- ---------- seed (owner) ----------
INSERT INTO consent_texts(purpose, version, body_ar) VALUES
 ('application_processing','1.0','...'),('voice_recording','1.0','...'),('company_talent_pool','1.0','...') ON CONFLICT DO NOTHING;
INSERT INTO privacy_policy_versions(version) VALUES ('p1');   -- migration 014: a candidate's submission records both versions
INSERT INTO companies(id,name,status,verification) VALUES
 ('aa000000-0000-0000-0000-000000000001','Sec A','active','verified'),
 ('bb000000-0000-0000-0000-000000000001','Sec B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('aa100000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','Owner A','owner@sa.test','company_owner'),
 ('aa100000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001','Recruiter A','rec@sa.test','recruiter'),
 ('aa100000-0000-0000-0000-000000000003','aa000000-0000-0000-0000-000000000001','Manager A','dm@sa.test','dept_manager'),
 ('bb100000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','Owner B','owner@sb.test','company_owner');
INSERT INTO admin_users(id,full_name,email) VALUES ('ad100000-0000-0000-0000-000000000001','Admin','admin@sec.test');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('aa200000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','sec-a1','sales','A1','...','Cairo','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,9000,12000,'net','published',now(),'aa100000-0000-0000-0000-000000000002'),
 ('aa200000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001','sec-a2','sales','A2','...','Cairo','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,9000,12000,'net','published',now(),'aa100000-0000-0000-0000-000000000002'),
 ('bb200000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','sec-b1','sales','B1','...','Giza','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,8000,10000,'net','published',now(),'bb100000-0000-0000-0000-000000000001');
INSERT INTO staff_job_access(staff_id,job_id,company_id) VALUES
 ('aa100000-0000-0000-0000-000000000003','aa200000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001');
INSERT INTO screening_questions(id,job_id,company_id,stage,qtype,prompt) VALUES
 ('aa300000-0000-0000-0000-000000000001','aa200000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','voice_interview','voice','...');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('cc000000-0000-0000-0000-000000000001','C One','+201500000001',now()),
 ('cc000000-0000-0000-0000-000000000002','C Two','+201500000002',now()),
 ('cc000000-0000-0000-0000-000000000003','C Three','+201500000003',now()),
 ('cc000000-0000-0000-0000-000000000004','C Draft','+201500000004',now()),
 ('cc000000-0000-0000-0000-000000000005','C Never Applied','+201500000005',now()),
 ('cc000000-0000-0000-0000-000000000006','C Spare','+201500000006',now());
INSERT INTO consents(candidate_id,purpose,text_version)
 SELECT id,'application_processing','1.0' FROM candidates WHERE phone_e164 LIKE '+2015000000%';
INSERT INTO consents(id,candidate_id,purpose,text_version,job_id) VALUES
 ('ce000000-0000-0000-0000-000000000002','cc000000-0000-0000-0000-000000000002','voice_recording','1.0','aa200000-0000-0000-0000-000000000001');
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source,submitted_at) VALUES
 ('dd000000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000001','aa200000-0000-0000-0000-000000000001','cv','under_review','search',now()),
 ('dd000000-0000-0000-0000-000000000002','cc000000-0000-0000-0000-000000000002','aa200000-0000-0000-0000-000000000002','cv','submitted','search',now()),
 ('dd000000-0000-0000-0000-000000000003','cc000000-0000-0000-0000-000000000003','bb200000-0000-0000-0000-000000000001','cv','submitted','search',now());
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source) VALUES
 ('dd000000-0000-0000-0000-000000000004','cc000000-0000-0000-0000-000000000004','aa200000-0000-0000-0000-000000000001','cv','draft','search');
INSERT INTO consents(id,candidate_id,purpose,text_version,job_id) VALUES
 ('ce000000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000001','voice_recording','1.0','aa200000-0000-0000-0000-000000000001');
INSERT INTO voice_interviews(id,application_id,company_id,status,recording_consent_id,expires_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','completed','ce000000-0000-0000-0000-000000000001',now()+interval '3 days');
INSERT INTO voice_answers(id,voice_interview_id,company_id,question_id,audio_storage_key,transcript,transcription) VALUES
 ('a5000000-0000-0000-0000-000000000001','a4000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','aa300000-0000-0000-0000-000000000001','enc/1','...','done');
INSERT INTO application_status_history(application_id,company_id,from_status,to_status,changed_by_kind) VALUES
 ('dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','submitted','under_review','system'),
 ('dd000000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001','draft','submitted','system');
INSERT INTO match_results(application_id,company_id,match_score,data_coverage,evidence_confidence,coverage_threshold,state,must_met,must_total,model_version,prompt_version) VALUES
 ('dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001',80,90,'high',60,'ranked',1,1,'m','p'),
 ('dd000000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001',70,90,'high',60,'ranked',1,1,'m','p');
INSERT INTO candidate_files(id,candidate_id,kind,storage_key,mime_type,size_bytes) VALUES
 ('fb000000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000001','cv','k1','application/pdf',10),
 ('fb000000-0000-0000-0000-000000000002','cc000000-0000-0000-0000-000000000002','cv','k2','application/pdf',10);
INSERT INTO profile_facts(id,candidate_id,fact_type,value,source) VALUES
 ('fa000000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000001','experience','{}','cv'),
 ('fa000000-0000-0000-0000-000000000002','cc000000-0000-0000-0000-000000000002','experience','{}','cv');
INSERT INTO appeals(id,candidate_id,application_id,company_id,kind,body,due_at) VALUES
 ('ee000000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','data_correction','original text',now()+interval '5 days');
INSERT INTO deletion_requests(id,candidate_id,due_at) VALUES
 ('ee100000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000001',now()+interval '30 days');
INSERT INTO campaigns(id,company_id,name,channel,cost_egp) VALUES
 ('ca000000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','B campaign','facebook',500),
 ('ca000000-0000-0000-0000-000000000002',NULL,'Platform campaign','sms',900);
INSERT INTO referral_codes(code,owner_label,company_id) VALUES ('BCODE1','someone','bb000000-0000-0000-0000-000000000001');
INSERT INTO notifications(recipient_kind,recipient_id,company_id,channel,template) VALUES
 ('candidate','cc000000-0000-0000-0000-000000000003','bb000000-0000-0000-0000-000000000001','sms','b_message'),
 ('candidate','cc000000-0000-0000-0000-000000000001',NULL,'sms','own_message');
INSERT INTO employees(id,company_id,source,full_name,job_title,manager_staff_id,start_date,probation_months) VALUES
 ('e1000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','external','Managed By DM','Clerk','aa100000-0000-0000-0000-000000000003',current_date,3),
 ('e1000000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001','external','Managed By Other','Clerk','aa100000-0000-0000-0000-000000000002',current_date,3);
INSERT INTO offer_letters(company_id,application_id,title,start_date,salary_amount,salary_basis,schedule_text,created_by) VALUES
 ('aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002','Role',current_date+7,10000,'net','Sun-Thu','aa100000-0000-0000-0000-000000000002');
INSERT INTO consents(id,candidate_id,purpose,text_version,company_id) VALUES
 ('ce000000-0000-0000-0000-000000000006','cc000000-0000-0000-0000-000000000006','company_talent_pool','1.0','aa000000-0000-0000-0000-000000000001');
INSERT INTO talent_pool_entries(company_id,candidate_id,consent_id,added_by,retain_until) VALUES
 ('aa000000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000006','ce000000-0000-0000-0000-000000000006','aa100000-0000-0000-0000-000000000002',current_date+100);
COMMIT;

BEGIN; SET ROLE tester; COMMIT;

-- >>> S1 company cannot edit an applicant
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$UPDATE app.candidates SET phone_e164='+201599999999' WHERE id='cc000000-0000-0000-0000-000000000001'$$, 0, 'S1a company cannot change an applicant phone');
SELECT app.expect_rows($$SELECT 1 FROM app.candidates WHERE id='cc000000-0000-0000-0000-000000000001'$$, 1, 'S1b company can still read its applicant');
SELECT app.expect_error($$INSERT INTO app.candidates(full_name,phone_e164) VALUES ('x','+201588888888')$$, 'row-level security', 'S1c company cannot create candidates');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$UPDATE app.candidates SET city='Alex' WHERE id='cc000000-0000-0000-0000-000000000001'$$, 1, 'S1d candidate edits own profile');
SELECT app.expect_rows($$UPDATE app.candidates SET city='Alex' WHERE id='cc000000-0000-0000-0000-000000000002'$$, 0, 'S1e candidate cannot edit another candidate');
ROLLBACK;

-- >>> S2 company cannot delete an applicant
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$DELETE FROM app.candidates WHERE id='cc000000-0000-0000-0000-000000000002'$$, 0, 'S2a company cannot delete an applicant');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$DELETE FROM app.candidates WHERE id='cc000000-0000-0000-0000-000000000002'$$, 0, 'S2b candidate row is deleted by admin only');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$DELETE FROM app.candidates WHERE id='cc000000-0000-0000-0000-000000000005'$$, 1, 'S2c admin can delete a candidate');
ROLLBACK;

-- >>> S13 company cannot delete or edit candidate facts and files
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$DELETE FROM app.profile_facts WHERE candidate_id='cc000000-0000-0000-0000-000000000001'$$, 0, 'S13a company cannot delete facts');
SELECT app.expect_rows($$DELETE FROM app.candidate_files WHERE candidate_id='cc000000-0000-0000-0000-000000000001'$$, 0, 'S13b company cannot delete files');
SELECT app.expect_rows($$UPDATE app.profile_facts SET value='{"x":1}' WHERE candidate_id='cc000000-0000-0000-0000-000000000001'$$, 0, 'S13c company cannot edit facts');
SELECT app.expect_rows($$SELECT 1 FROM app.profile_facts WHERE candidate_id='cc000000-0000-0000-0000-000000000001'$$, 1, 'S13d company still reads applicant facts');
SELECT app.expect_rows($$SELECT 1 FROM app.candidate_files WHERE candidate_id='cc000000-0000-0000-0000-000000000001'$$, 1, 'S13e company still reads applicant files');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$DELETE FROM app.profile_facts WHERE id='fa000000-0000-0000-0000-000000000001'$$, 1, 'S13f candidate deletes own fact');
SELECT app.expect_rows($$DELETE FROM app.candidate_files WHERE id='fb000000-0000-0000-0000-000000000001'$$, 1, 'S13g candidate deletes own file');
ROLLBACK;

-- >>> S3 admin tables are admin only
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.admin_users(full_name,email) VALUES ('evil','evil@x.test')$$, 'row-level security', 'S3a company cannot create an admin');
SELECT app.expect_rows($$SELECT 1 FROM app.admin_users$$, 0, 'S3b company cannot list admins');
SELECT app.expect_rows($$UPDATE app.admin_users SET email='taken@x.test'$$, 0, 'S3c company cannot edit admins');
SELECT app.expect_error($$INSERT INTO app.admin_actions(action,target_type,target_id,reason_code,performed_by) VALUES ('verify_company','company','aa000000-0000-0000-0000-000000000001','x','ad100000-0000-0000-0000-000000000001')$$, 'row-level security', 'S3d company cannot forge an admin action');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.admin_users$$, 1, 'S3e admin reads admins');
ROLLBACK;

-- >>> S4 no cross-company references
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='bb000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='bb100000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.job_requirements(job_id,company_id,kind,text) VALUES ('aa200000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','must','x')$$, 'foreign key', 'S4a company B cannot add a requirement to A''s job');
SELECT app.expect_error($$INSERT INTO app.screening_questions(job_id,company_id,stage,qtype,prompt) VALUES ('aa200000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','voice_interview','voice','x')$$, 'foreign key', 'S4b ...or a screening question');
SELECT app.expect_error($$INSERT INTO app.application_status_history(application_id,company_id,from_status,to_status,changed_by_kind) VALUES ('dd000000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','submitted','under_review','system')$$, 'foreign key', 'S4c ...or history on A''s application');
SELECT app.expect_error($$INSERT INTO app.staff_job_access(staff_id,job_id,company_id) VALUES ('bb100000-0000-0000-0000-000000000001','aa200000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001')$$, 'foreign key', 'S4d ...or access to A''s job');
SELECT app.expect_error($$INSERT INTO app.employees(company_id,source,full_name,job_title,manager_staff_id,start_date,probation_months) VALUES ('bb000000-0000-0000-0000-000000000001','external','x','y','aa100000-0000-0000-0000-000000000002',current_date,3)$$, 'foreign key', 'S4e ...or another company''s staff as manager');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.voice_interviews(application_id,company_id,status,recording_consent_id,expires_at) VALUES ('dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','invited','ce000000-0000-0000-0000-000000000002',now()+interval '1 day')$$, 'recording_consent_mismatch', 'S4f another candidate''s recording consent cannot be used');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='system';
SELECT app.expect_rows($$DELETE FROM app.jobs WHERE id='aa200000-0000-0000-0000-000000000002'$$, 1, 'S4g deleting a job still cascades');
ROLLBACK;
BEGIN; RESET ROLE; COMMIT;
DO $$ DECLARE missing text; BEGIN
  -- كل مرجع بين جدولين تابعين لشركة لازم يكون معاه مرجع تاني فيه company_id
  SELECT string_agg(ch.relname || '.' || a.attname, ', ' ORDER BY 1) INTO missing
    FROM pg_constraint c
    JOIN pg_class ch ON ch.oid = c.conrelid JOIN pg_class p ON p.oid = c.confrelid
    JOIN pg_namespace n ON n.oid = ch.relnamespace
    JOIN pg_attribute a ON a.attrelid = ch.oid AND a.attnum = c.conkey[1]
    JOIN pg_attribute cc ON cc.attrelid = ch.oid AND cc.attname = 'company_id' AND NOT cc.attisdropped
    JOIN pg_attribute pc ON pc.attrelid = p.oid AND pc.attname = 'company_id' AND NOT pc.attisdropped AND pc.attnotnull
   WHERE c.contype = 'f' AND n.nspname = 'app' AND cardinality(c.conkey) = 1 AND a.attname <> 'company_id'
     AND NOT EXISTS (SELECT 1 FROM pg_constraint m
                      WHERE m.contype = 'f' AND m.conrelid = c.conrelid AND m.confrelid = c.confrelid
                        AND cardinality(m.conkey) = 2 AND c.conkey[1] = ANY (m.conkey) AND cc.attnum = ANY (m.conkey));
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'S4h FAIL references without company check: %', missing; END IF;
  RAISE NOTICE 'PASS S4h every tenant reference includes company_id';
END $$;
BEGIN; SET ROLE tester; COMMIT;

-- >>> S5 candidate cannot move own application
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.applications SET status='shortlisted' WHERE id='dd000000-0000-0000-0000-000000000001'$$, 'application_change_not_allowed', 'S5a candidate cannot shortlist self');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.applications SET job_id='bb200000-0000-0000-0000-000000000001' WHERE id='dd000000-0000-0000-0000-000000000001'$$, 'application_change_not_allowed', 'S5b a sent application cannot be moved to another job');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000006';
SELECT app.expect_error($$INSERT INTO app.applications(candidate_id,job_id,method,status,application_source,submitted_at) VALUES ('cc000000-0000-0000-0000-000000000006','aa200000-0000-0000-0000-000000000001','cv','shortlisted','search',now())$$, 'application_change_not_allowed', 'S5c candidate cannot create a shortlisted application');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$UPDATE app.applications SET status='withdrawn' WHERE id='dd000000-0000-0000-0000-000000000001'$$, 1, 'S5d candidate withdraws an open application');
SELECT app.expect_error($$UPDATE app.applications SET status='submitted' WHERE id='dd000000-0000-0000-0000-000000000001'$$, 'application_change_not_allowed', 'S5e a withdrawn application stays withdrawn');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000004';
SELECT app.expect_rows($$UPDATE app.applications SET method='manual' WHERE id='dd000000-0000-0000-0000-000000000004'$$, 1, 'S5f candidate edits own draft');
SELECT app.expect_rows($$UPDATE app.applications SET status='submitted', submitted_at=now(), consent_text_version='1.0', privacy_policy_version='p1' WHERE id='dd000000-0000-0000-0000-000000000004'$$, 1, 'S5g candidate submits own draft');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000006';
SELECT app.expect_rows($$INSERT INTO app.applications(candidate_id,job_id,method,status,application_source,submitted_at,consent_text_version,privacy_policy_version) VALUES ('cc000000-0000-0000-0000-000000000006','aa200000-0000-0000-0000-000000000001','cv','submitted','search',now(),'1.0','p1')$$, 1, 'S5h candidate applies directly');
ROLLBACK;

-- >>> S16 company cannot attach a candidate to itself
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.applications(candidate_id,job_id,method,status,application_source,submitted_at) VALUES ('cc000000-0000-0000-0000-000000000005','aa200000-0000-0000-0000-000000000001','cv','submitted','search',now())$$, 'application_change_not_allowed', 'S16a company cannot create an application for someone');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$UPDATE app.applications SET candidate_id='cc000000-0000-0000-0000-000000000005' WHERE id='dd000000-0000-0000-0000-000000000001'$$, 'application_change_not_allowed', 'S16b company cannot re-point an application');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$UPDATE app.applications SET status='submitted', submitted_at=now() WHERE id='dd000000-0000-0000-0000-000000000004'$$, 'application_change_not_allowed', 'S16c company cannot send a candidate''s draft');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$UPDATE app.applications SET status='shortlisted' WHERE id='dd000000-0000-0000-0000-000000000001'$$, 1, 'S16d company still moves an applicant between stages');
ROLLBACK;

-- >>> S6 contact data opens only from the shortlist, and is logged (T6)
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT phone_e164 FROM app.candidates$$, 'permission denied', 'S6a company cannot read phones directly');
SELECT app.expect_error($$SELECT email FROM app.candidates$$, 'permission denied', 'S6b ...or emails');
SELECT app.expect_error($$SELECT * FROM app.candidates$$, 'permission denied', 'S6c ...or through SELECT *');
SELECT app.expect_error($$SELECT 1 FROM app.candidates WHERE phone_e164 = '+201500000001'$$, 'permission denied', 'S6d ...or by filtering on the phone');
SELECT app.expect_rows($$SELECT full_name, city FROM app.candidates WHERE id='cc000000-0000-0000-0000-000000000001'$$, 1, 'S6e company still reads the profile');
SELECT app.expect_error($$SELECT * FROM app.unlock_contact('dd000000-0000-0000-0000-000000000001')$$, 'contact_locked', 'S6f no contact before the shortlist');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$UPDATE app.applications SET status='shortlisted' WHERE id='dd000000-0000-0000-0000-000000000001'$$, 1, 'S6g company shortlists');
SELECT app.expect_error($$UPDATE app.applications SET contact_unlocked_at = now() WHERE id='dd000000-0000-0000-0000-000000000001'$$, 'application_change_not_allowed', 'S6h the unlock mark cannot be set by hand');
SELECT app.expect_rows($$SELECT * FROM app.unlock_contact('dd000000-0000-0000-0000-000000000001') WHERE phone_e164='+201500000001'$$, 1, 'S6i contact opens from the shortlist');
SELECT app.expect_rows($$SELECT 1 FROM app.applications WHERE id='dd000000-0000-0000-0000-000000000001' AND contact_unlocked_at IS NOT NULL$$, 1, 'S6j the application is marked unlocked');
SELECT app.expect_rows($$SELECT 1 FROM app.audit_log WHERE action='contact.unlock' AND entity_id='cc000000-0000-0000-0000-000000000001' AND actor_id='aa100000-0000-0000-0000-000000000002'$$, 1, 'S6k the unlock is logged with who did it');
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.company_id=''; SET LOCAL app.user_id=''; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.my_data_access WHERE action='contact.unlock'$$, 1, 'S6l the candidate sees who opened the contact');
UPDATE app.applications SET status='withdrawn' WHERE id='dd000000-0000-0000-0000-000000000001';
SET LOCAL app.actor_kind='staff'; SET LOCAL app.candidate_id=''; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT * FROM app.unlock_contact('dd000000-0000-0000-0000-000000000001')$$, 'contact_locked', 'S6m a withdrawn application is locked again');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
UPDATE app.applications SET status='shortlisted' WHERE id='dd000000-0000-0000-0000-000000000001';
SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT * FROM app.unlock_contact('dd000000-0000-0000-0000-000000000001')$$, 'forbidden', 'S6n a department manager cannot open contact data');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
UPDATE app.applications SET status='shortlisted' WHERE id='dd000000-0000-0000-0000-000000000001';
SET LOCAL app.company_id='bb000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='bb100000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT * FROM app.unlock_contact('dd000000-0000-0000-0000-000000000001')$$, 'application_not_found', 'S6o another company cannot open it');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.company_id=''; SET LOCAL app.user_id=''; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT * FROM app.my_contact() WHERE phone_e164='+201500000001'$$, 1, 'S6p candidate reads own contact');
SELECT app.expect_error($$SELECT * FROM app.unlock_contact('dd000000-0000-0000-0000-000000000001')$$, 'forbidden', 'S6q candidate cannot use the company function');
SELECT app.expect_error($$SELECT * FROM app.admin_candidate_contact('cc000000-0000-0000-0000-000000000002')$$, 'forbidden', 'S6r ...or the admin function');
ROLLBACK;
BEGIN;
SELECT app.expect_rows($$SELECT * FROM app.my_contact()$$, 0, 'S6s no context, no contact');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT * FROM app.admin_candidate_contact('cc000000-0000-0000-0000-000000000002') WHERE phone_e164='+201500000002'$$, 1, 'S6t admin reads contact');
SELECT app.expect_rows($$SELECT 1 FROM app.audit_log WHERE action='contact.unlock' AND actor_kind='admin'$$, 1, 'S6u the admin read is logged');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='system';
SELECT app.expect_rows($$SELECT * FROM app.notification_contact((SELECT id FROM app.notifications WHERE template='own_message')) WHERE phone_e164='+201500000001'$$, 1, 'S6v the sender gets the destination of a queued message');
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT * FROM app.notification_contact((SELECT id FROM app.notifications LIMIT 1))$$, 'forbidden', 'S6w staff cannot use the sender function');
ROLLBACK;

-- >>> S7 only the owner manages the team
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$UPDATE app.staff_users SET role='company_owner' WHERE id='aa100000-0000-0000-0000-000000000002'$$, 'owner_only', 'S7a recruiter cannot promote self');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.staff_users(company_id,full_name,email,role) VALUES ('aa000000-0000-0000-0000-000000000001','x','x@sa.test','company_owner')$$, 'owner_only', 'S7b recruiter cannot add an owner');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$UPDATE app.staff_users SET status='disabled' WHERE id='aa100000-0000-0000-0000-000000000001'$$, 'owner_only', 'S7c recruiter cannot disable the owner');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000003';
SELECT app.expect_error($$INSERT INTO app.staff_job_access(staff_id,job_id,company_id) VALUES ('aa100000-0000-0000-0000-000000000003','aa200000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001')$$, 'owner_only', 'S7d manager cannot give self another job');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$UPDATE app.staff_users SET full_name='New Name' WHERE id='aa100000-0000-0000-0000-000000000002'$$, 1, 'S7e staff edit own name');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$UPDATE app.staff_users SET role='dept_manager' WHERE id='aa100000-0000-0000-0000-000000000002'$$, 1, 'S7f owner changes a role');
SELECT app.expect_rows($$INSERT INTO app.staff_job_access(staff_id,job_id,company_id) VALUES ('aa100000-0000-0000-0000-000000000003','aa200000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001')$$, 1, 'S7g owner assigns a job');
ROLLBACK;

-- >>> S8 audit entries cannot be forged
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.audit_log(actor_kind,actor_id,company_id,action,entity_type) VALUES ('staff','aa100000-0000-0000-0000-000000000002','bb000000-0000-0000-0000-000000000001','x','job')$$, 'row-level security', 'S8a cannot write into another company''s log');
SELECT app.expect_error($$INSERT INTO app.audit_log(actor_kind,actor_id,company_id,action,entity_type) VALUES ('admin','ad100000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','x','job')$$, 'row-level security', 'S8b cannot pose as admin');
SELECT app.expect_error($$INSERT INTO app.audit_log(actor_kind,actor_id,company_id,action,entity_type) VALUES ('staff','aa100000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','x','job')$$, 'row-level security', 'S8c cannot pose as a colleague');
SELECT app.expect_rows($$INSERT INTO app.audit_log(actor_kind,actor_id,company_id,action,entity_type) VALUES ('staff','aa100000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001','candidate.view','candidate')$$, 1, 'S8d staff logs own action');
ROLLBACK;
BEGIN;
SELECT app.expect_error($$INSERT INTO app.audit_log(actor_kind,action,entity_type) VALUES ('system','x','job')$$, 'row-level security', 'S8e no context, no log entry');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.audit_log(actor_kind,actor_id,company_id,action,entity_type) VALUES ('candidate','cc000000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','x','job')$$, 'row-level security', 'S8f candidate cannot write into an unrelated company''s log');
SELECT app.expect_rows($$INSERT INTO app.audit_log(actor_kind,actor_id,company_id,action,entity_type) VALUES ('candidate','cc000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','application.withdraw','application')$$, 1, 'S8g candidate logs own action');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='system';
SELECT app.expect_rows($$INSERT INTO app.audit_log(actor_kind,action,entity_type) VALUES ('system','job.expire','job')$$, 1, 'S8h system logs');
ROLLBACK;

-- >>> S15 the company never learns who reported it (T-R5)
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  PERFORM app.report_job('aa200000-0000-0000-0000-000000000001','misleading','x');
  PERFORM app.report_company('aa000000-0000-0000-0000-000000000001','other','x');
END $$;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.candidate_id=''; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.audit_log WHERE actor_id='cc000000-0000-0000-0000-000000000001' OR action IN ('report.job','report.company')$$, 0, 'S15a company cannot see who reported it');
SET LOCAL app.actor_kind='admin'; SET LOCAL app.company_id=''; SET LOCAL app.user_id='ad100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.audit_log WHERE action IN ('report.job','report.company')$$, 2, 'S15b admin still sees the reports in the log');
ROLLBACK;

-- >>> S9 notifications, campaigns, referral codes are tenant scoped
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$SELECT 1 FROM app.notifications$$, 0, 'S9a company cannot read others'' notifications');
SELECT app.expect_rows($$SELECT 1 FROM app.campaigns$$, 0, 'S9b company cannot read others'' or platform campaigns');
SELECT app.expect_rows($$SELECT 1 FROM app.referral_codes$$, 0, 'S9c company cannot read others'' referral codes');
SELECT app.expect_rows($$UPDATE app.campaigns SET cost_egp = 0$$, 0, 'S9d company cannot edit others'' campaigns');
SELECT app.expect_error($$INSERT INTO app.referral_codes(code,owner_label,company_id) VALUES ('FAKE01','x','bb000000-0000-0000-0000-000000000001')$$, 'row-level security', 'S9e cannot create a code for another company');
SELECT app.expect_error($$INSERT INTO app.notifications(recipient_kind,recipient_id,company_id,channel,template) VALUES ('candidate','cc000000-0000-0000-0000-000000000005','aa000000-0000-0000-0000-000000000001','sms','spam')$$, 'row-level security', 'S9f cannot message someone who never applied');
SELECT app.expect_rows($$INSERT INTO app.notifications(recipient_kind,recipient_id,company_id,channel,template) VALUES ('candidate','cc000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','sms','interview')$$, 1, 'S9g company messages its applicant');
SELECT app.expect_rows($$SELECT 1 FROM app.notifications$$, 1, 'S9h company reads what it sent');
SELECT app.expect_rows($$INSERT INTO app.campaigns(company_id,name,channel) VALUES ('aa000000-0000-0000-0000-000000000001','mine','facebook')$$, 1, 'S9i company creates its campaign');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$SELECT 1 FROM app.notifications$$, 1, 'S9j candidate reads only own notifications');
SELECT app.expect_rows($$DELETE FROM app.notifications$$, 0, 'S9k notifications are not deleted by users');
ROLLBACK;

-- >>> S10 appeals and deletion requests
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$UPDATE app.appeals SET status='accepted', resolved_by='cc000000-0000-0000-0000-000000000001', resolved_by_kind='staff', resolution_note='me' WHERE id='ee000000-0000-0000-0000-000000000001'$$, 0, 'S10a candidate cannot resolve own appeal');
SELECT app.expect_rows($$UPDATE app.deletion_requests SET status='done', done_at=now()$$, 0, 'S10b candidate cannot mark own deletion done');
SELECT app.expect_error($$INSERT INTO app.appeals(candidate_id,kind,body,due_at,status,resolved_by,resolved_by_kind,resolution_note) VALUES ('cc000000-0000-0000-0000-000000000001','human_review','x',now(),'accepted','cc000000-0000-0000-0000-000000000001','staff','y')$$, 'row-level security', 'S10c an appeal starts as submitted');
SELECT app.expect_error($$INSERT INTO app.appeals(candidate_id,company_id,kind,body,due_at) VALUES ('cc000000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','human_review','x',now())$$, 'row-level security', 'S10d no appeal against an unrelated company');
SELECT app.expect_error($$INSERT INTO app.deletion_requests(candidate_id,due_at,status,done_at) VALUES ('cc000000-0000-0000-0000-000000000001',now(),'done',now())$$, 'row-level security', 'S10e a deletion request starts open');
SELECT app.expect_rows($$INSERT INTO app.appeals(candidate_id,application_id,company_id,kind,body,due_at) VALUES ('cc000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','result_dispute','x',now())$$, 1, 'S10f candidate opens an appeal');
SELECT app.expect_rows($$INSERT INTO app.deletion_requests(candidate_id,due_at) VALUES ('cc000000-0000-0000-0000-000000000001',now()+interval '30 days')$$, 1, 'S10g candidate asks for deletion');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$INSERT INTO app.appeals(candidate_id,company_id,kind,target_answer_id,body,due_at) VALUES ('cc000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','transcription_error','a5000000-0000-0000-0000-000000000001','x',now())$$, 1, 'S10n candidate appeals own transcript');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='cc000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.appeals(candidate_id,company_id,kind,target_answer_id,body,due_at) VALUES ('cc000000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000001','transcription_error','a5000000-0000-0000-0000-000000000001','x',now())$$, 'row-level security', 'S10o not someone else''s transcript');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.appeals(candidate_id,company_id,kind,body,due_at) VALUES ('cc000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','human_review','x',now())$$, 'row-level security', 'S10h company cannot file an appeal for a candidate');
SELECT app.expect_error($$UPDATE app.appeals SET body='rewritten' WHERE id='ee000000-0000-0000-0000-000000000001'$$, 'appeal_change_not_allowed', 'S10i company cannot rewrite the appeal');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_error($$UPDATE app.appeals SET status='rejected', resolved_by='aa100000-0000-0000-0000-000000000001', resolved_by_kind='staff', resolution_note='n', resolved_at=now() WHERE id='ee000000-0000-0000-0000-000000000001'$$, 'appeal_change_not_allowed', 'S10j resolution is recorded in the resolver''s own name');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$UPDATE app.appeals SET status='accepted', resolved_by='aa100000-0000-0000-0000-000000000002', resolved_by_kind='staff', resolution_note='fixed', resolved_at=now() WHERE id='ee000000-0000-0000-0000-000000000001'$$, 1, 'S10k company resolves the appeal');
SELECT app.expect_error($$UPDATE app.appeals SET status='submitted' WHERE id='ee000000-0000-0000-0000-000000000001'$$, 'appeal_change_not_allowed', 'S10l a resolved appeal is not reopened by the company');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad100000-0000-0000-0000-000000000001';
SELECT app.expect_rows($$UPDATE app.deletion_requests SET status='done', done_at=now(), handled_by='ad100000-0000-0000-0000-000000000001'$$, 1, 'S10m admin completes a deletion request');
ROLLBACK;

-- >>> S14 department manager sees assigned jobs only
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000003';
SELECT app.expect_rows($$SELECT 1 FROM app.jobs$$, 1, 'S14a manager sees assigned job only');
SELECT app.expect_rows($$SELECT 1 FROM app.applications$$, 2, 'S14b manager sees that job''s applications only');
SELECT app.expect_rows($$SELECT 1 FROM app.application_status_history$$, 1, 'S14c ...and their history only');
SELECT app.expect_rows($$SELECT 1 FROM app.match_results$$, 1, 'S14d ...and their match results only');
SELECT app.expect_rows($$SELECT 1 FROM app.candidates$$, 1, 'S14e ...and their candidates only');
SELECT app.expect_rows($$SELECT 1 FROM app.profile_facts$$, 1, 'S14f ...facts');
SELECT app.expect_rows($$SELECT 1 FROM app.candidate_files$$, 1, 'S14g ...files');
SELECT app.expect_rows($$SELECT 1 FROM app.talent_pool_entries$$, 0, 'S14h no talent pool for managers');
SELECT app.expect_rows($$UPDATE app.applications SET status='under_review' WHERE id='dd000000-0000-0000-0000-000000000002'$$, 0, 'S14i cannot touch another job''s application');
ROLLBACK;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000002';
SELECT app.expect_rows($$SELECT 1 FROM app.jobs$$, 2, 'S14j recruiter sees all company jobs');
SELECT app.expect_rows($$SELECT 1 FROM app.applications$$, 3, 'S14k recruiter sees all company applications');
SELECT app.expect_rows($$SELECT 1 FROM app.candidates$$, 3, 'S14l recruiter sees all linked candidates');
ROLLBACK;

-- >>> S14b department manager: own reports only, no offers
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='aa000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='aa100000-0000-0000-0000-000000000003';
SELECT app.expect_rows($$SELECT 1 FROM app.employees$$, 1, 'S14m manager sees own reports only');
SELECT app.expect_rows($$SELECT 1 FROM app.offer_letters$$, 0, 'S14n manager cannot read offers and salaries');
SELECT app.expect_rows($$SELECT 1 FROM app.appeals$$, 0, 'S14o appeals are for owner and recruiter');
ROLLBACK;

BEGIN; RESET ROLE; COMMIT;
DO $$ BEGIN RAISE NOTICE 'ALL SECURITY HARDENING TESTS PASSED'; END $$;
