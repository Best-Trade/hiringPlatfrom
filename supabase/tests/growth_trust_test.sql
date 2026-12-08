-- =====================================================================
-- اختبارات 004_growth_trust: حصة التقديم، الاشتراكات، التوثيق، الإبلاغ، الإحصائيات، الصلاحيات
-- التشغيل (بعد schema.sql و 002 و 003 و 004):
--   psql -v ON_ERROR_STOP=1 -f tests/growth_trust_test.sql
-- أي فشل بيوقف الملف بـ EXCEPTION، وكل نجاح بيطبع PASS.
-- =====================================================================
SET search_path = app, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tester') THEN CREATE ROLE tester LOGIN; GRANT app_user TO tester; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'jobtester') THEN CREATE ROLE jobtester LOGIN; GRANT app_jobs TO jobtester; END IF;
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
INSERT INTO consent_texts(purpose, version, body_ar) VALUES ('application_processing','1.0','...') ON CONFLICT DO NOTHING;
INSERT INTO privacy_policy_versions(version) VALUES ('p1');   -- migration 014: a candidate's submission records both versions
INSERT INTO admin_users(id, full_name, email) VALUES ('ad000000-0000-0000-0000-000000000001','Admin One','admin1@x.test');
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified'),
 ('c0000000-0000-0000-0000-0000000000c3','Company C lapsing','active','verified'),
 ('d0000000-0000-0000-0000-0000000000d4','Company D unverified','pending_verification','not_submitted'),
 ('e0000000-0000-0000-0000-0000000000e5','Company E basic plan','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner'),
 ('c1000000-0000-0000-0000-0000000000c3','c0000000-0000-0000-0000-0000000000c3','Owner C','oc@c.test','company_owner'),
 ('d1000000-0000-0000-0000-0000000000d4','d0000000-0000-0000-0000-0000000000d4','Owner D','od@d.test','company_owner'),
 ('e1000000-0000-0000-0000-0000000000e5','e0000000-0000-0000-0000-0000000000e5','Owner E','oe@e.test','company_owner'),
 ('e1000000-0000-0000-0000-0000000000e6','e0000000-0000-0000-0000-0000000000e5','Recruiter E','re@e.test','recruiter');

-- 12 وظيفة منشورة لشركة A (لاختبار الحصة)، ووظيفة لـ C
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,show_salary,status,published_at,created_by)
SELECT ('a2000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, 'a0000000-0000-0000-0000-000000000001', 'a-job-'||i, 'social_media', 'Social '||i, '...', 'Cairo',
       'full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48, 8000 + i*100, 12000 + i*100, 'net', true, 'published', now(), 'a1000000-0000-0000-0000-000000000001'
FROM generate_series(1,12) i;
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by)
VALUES ('c2000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-0000000000c3','c-job-1','social_media','Social C','...','Cairo','full_time','onsite','{6,0}','09:00','17:00',48,9000,12000,'net','published',now(),'c1000000-0000-0000-0000-0000000000c3');

INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000010','Quota Cand','+201100000010',now()),
 ('c0000000-0000-0000-0000-000000000011','Other Cand','+201100000011',now()),
 ('c0000000-0000-0000-0000-000000000001','Rep 1','+201100000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Rep 2','+201100000002',now()),
 ('c0000000-0000-0000-0000-000000000003','Rep 3','+201100000003',now()),
 ('c0000000-0000-0000-0000-000000000004','Rep 4','+201100000004',now()),
 ('c0000000-0000-0000-0000-000000000005','Rep 5','+201100000005',now()),
 ('c0000000-0000-0000-0000-000000000006','Unverified','+201100000006',NULL);
INSERT INTO consents(candidate_id,purpose,text_version)
SELECT id,'application_processing','1.0' FROM candidates;
-- كل المرشحين (ماعدا غير الموثق) عندهم طلب على وظيفة A#1: بيتبلّغوا لو اتخفت
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source,submitted_at)
SELECT gen_random_uuid(), id, 'a2000000-0000-0000-0000-000000000001','cv','under_review','search',now()
FROM candidates WHERE id IN ('c0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000002');
-- مسودات للمرشح الأساسي: 11 وظيفة (واحدة فقط من الـ 12)
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source)
SELECT ('d0000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, 'c0000000-0000-0000-0000-000000000010',
       ('a2000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, 'cv','draft','search'
FROM generate_series(1,11) i;
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source)
VALUES ('d0000000-0000-0000-0000-0000000000f1','c0000000-0000-0000-0000-000000000011','a2000000-0000-0000-0000-000000000012','cv','draft','search'),
       ('d0000000-0000-0000-0000-0000000000f2','c0000000-0000-0000-0000-000000000011','c2000000-0000-0000-0000-000000000001','cv','draft','search');

-- ============ Part A: حصة التقديم الأسبوعية (S1) ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000010';
DO $$ DECLARE i int; BEGIN
  FOR i IN 1..5 LOOP
    UPDATE app.applications SET status='submitted', submitted_at=now(), consent_text_version='1.0', privacy_policy_version='p1'
     WHERE id = ('d0000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  END LOOP;
  IF (SELECT used FROM app.my_application_quota()) <> 5 THEN RAISE EXCEPTION 'Q1 FAIL used count'; END IF;
  IF (SELECT weekly_limit FROM app.my_application_quota()) <> 5 THEN RAISE EXCEPTION 'Q1 FAIL the limit shown is not 5'; END IF;   -- D-01
  RAISE NOTICE 'PASS Q1 five applications delivered, quota shows 5 of 5';
END $$;
SELECT app.expect_error($$UPDATE app.applications SET status='submitted', submitted_at=now(), consent_text_version='1.0', privacy_policy_version='p1' WHERE id='d0000000-0000-0000-0000-000000000006'$$,
  'weekly_application_limit_reached', 'Q2 6th application in the week is rejected');
COMMIT;

-- سحب/مسح طلب مابيرجّعش الحصة
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000010';
DELETE FROM app.applications WHERE id='d0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.applications SET status='submitted', submitted_at=now(), consent_text_version='1.0', privacy_policy_version='p1' WHERE id='d0000000-0000-0000-0000-000000000006'$$,
  'weekly_application_limit_reached', 'Q3 deleting an application does not give quota back');
COMMIT;

-- مرشح تاني مش متأثر، والتقديم على وظيفة شركة منتهية الاشتراك ممنوع (بعد المهلة)
RESET ROLE;
UPDATE company_subscriptions SET current_period_end = now() - interval '10 days', current_period_start = now() - interval '40 days', status='active'
 WHERE company_id='c0000000-0000-0000-0000-0000000000c3';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000011';
UPDATE app.applications SET status='submitted', submitted_at=now(), consent_text_version='1.0', privacy_policy_version='p1' WHERE id='d0000000-0000-0000-0000-0000000000f1';
DO $$ BEGIN
  IF (SELECT used FROM app.my_application_quota()) <> 1 THEN RAISE EXCEPTION 'Q4 FAIL other candidate quota'; END IF;
  RAISE NOTICE 'PASS Q4 quota is per candidate';
END $$;
SELECT app.expect_error($$UPDATE app.applications SET status='submitted', submitted_at=now(), consent_text_version='1.0', privacy_policy_version='p1' WHERE id='d0000000-0000-0000-0000-0000000000f2'$$,
  'job_not_open', 'Q5 cannot apply to a job of a lapsed company');
COMMIT;

-- ============ Part B: الاشتراكات ============
RESET ROLE;
DO $$ BEGIN
  IF app.effective_subscription_status('a0000000-0000-0000-0000-000000000001') <> 'trial' THEN RAISE EXCEPTION 'B1 FAIL new company is trial'; END IF;
  IF app.effective_subscription_status('c0000000-0000-0000-0000-0000000000c3') <> 'lapsed' THEN RAISE EXCEPTION 'B2 FAIL 10 days past end is lapsed, got %', app.effective_subscription_status('c0000000-0000-0000-0000-0000000000c3'); END IF;
  UPDATE app.company_subscriptions SET current_period_start = now() - interval '200 days', current_period_end = now() - interval '3 days' WHERE company_id='c0000000-0000-0000-0000-0000000000c3';
  IF app.effective_subscription_status('c0000000-0000-0000-0000-0000000000c3') <> 'grace' THEN RAISE EXCEPTION 'B3 FAIL 3 days past end is grace'; END IF;
  IF NOT app.subscription_allows_activity('c0000000-0000-0000-0000-0000000000c3') THEN RAISE EXCEPTION 'B3b FAIL grace still allows activity'; END IF;
  UPDATE app.company_subscriptions SET current_period_start = now() - interval '200 days', current_period_end = now() - interval '10 days' WHERE company_id='c0000000-0000-0000-0000-0000000000c3';
  IF app.subscription_allows_activity('c0000000-0000-0000-0000-0000000000c3') THEN RAISE EXCEPTION 'B3c FAIL lapsed blocks activity'; END IF;
  UPDATE app.company_subscriptions SET current_period_start = now() - interval '200 days', current_period_end = now() - interval '100 days' WHERE company_id='c0000000-0000-0000-0000-0000000000c3';
  IF app.effective_subscription_status('c0000000-0000-0000-0000-0000000000c3') <> 'deleted' THEN RAISE EXCEPTION 'B3d FAIL past retention is deleted'; END IF;
  UPDATE app.company_subscriptions SET current_period_start = now() - interval '200 days', current_period_end = now() - interval '10 days' WHERE company_id='c0000000-0000-0000-0000-0000000000c3';
  RAISE NOTICE 'PASS B1-B3 subscription states: trial / grace / lapsed / deleted';
END $$;

-- الوظيفة بتختفي من العام وتتوقف بالمهمة المجدولة
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.public_job_list() WHERE id='c2000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'B4 FAIL lapsed job still public'; END IF;
  RAISE NOTICE 'PASS B4 lapsed company job is not in the public list';
END $$;
SET ROLE jobtester;
DO $$ BEGIN
  IF app.enforce_subscription_states() <> 1 THEN RAISE EXCEPTION 'B5 FAIL expected 1 job paused'; END IF;
  RAISE NOTICE 'PASS B5 enforce_subscription_states pauses lapsed company jobs';
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='c2000000-0000-0000-0000-000000000001') <> 'paused' THEN RAISE EXCEPTION 'B5b FAIL job not paused'; END IF;
  RAISE NOTICE 'PASS B5b job paused with reason';
END $$;

-- تفعيل الاشتراك: system بس. الشركة مالهاش
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='c0000000-0000-0000-0000-0000000000c3'; SET LOCAL app.user_id='c1000000-0000-0000-0000-0000000000c3';
SELECT app.expect_error($$SELECT app.activate_subscription('c0000000-0000-0000-0000-0000000000c3','pro','card_auto','paymob','ref-hack',0,3650)$$,
  'forbidden', 'B6 a company cannot activate its own subscription');
SELECT app.expect_error($$UPDATE app.company_subscriptions SET current_period_end = now() + interval '5 years'$$, 'permission denied', 'B6b company cannot edit its subscription row');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='system';
SELECT app.activate_subscription('c0000000-0000-0000-0000-0000000000c3','growth','card_auto','paymob','ref-1',1499,30);
SELECT app.activate_subscription('c0000000-0000-0000-0000-0000000000c3','growth','card_auto','paymob','ref-1',1499,30);   -- نفس العملية مرتين
DO $$ BEGIN
  IF (SELECT count(*) FROM app.subscription_payments WHERE company_id='c0000000-0000-0000-0000-0000000000c3') <> 1 THEN RAISE EXCEPTION 'B7 FAIL duplicate payment recorded'; END IF;
  IF app.effective_subscription_status('c0000000-0000-0000-0000-0000000000c3') <> 'active' THEN RAISE EXCEPTION 'B7 FAIL not active'; END IF;
  IF (SELECT status FROM app.jobs WHERE id='c2000000-0000-0000-0000-000000000001') <> 'published' THEN RAISE EXCEPTION 'B7 FAIL job not restored'; END IF;
  IF (SELECT current_period_end FROM app.company_subscriptions WHERE company_id='c0000000-0000-0000-0000-0000000000c3') > now() + interval '31 days' THEN RAISE EXCEPTION 'B7 FAIL double extension'; END IF;
  RAISE NOTICE 'PASS B7 payment activates, is idempotent, restores paused jobs';
END $$;
COMMIT;

-- شركة تانية ماتشوفش اشتراك وفلوس غيرها
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.subscription_payments) THEN RAISE EXCEPTION 'B8 FAIL payments leak'; END IF;
  IF (SELECT count(*) FROM app.company_subscriptions) <> 1 THEN RAISE EXCEPTION 'B8 FAIL subscriptions leak'; END IF;
  RAISE NOTICE 'PASS B8 subscriptions and payments isolated between companies';
END $$;
COMMIT;

-- ============ Part C: نشر الوظايف وحدود الباقة ============
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.start_trial('e0000000-0000-0000-0000-0000000000e5','basic',NULL,false);
SELECT app.start_trial('a0000000-0000-0000-0000-000000000001','growth',NULL,true);
DO $$ BEGIN
  IF (SELECT trial_ends_at::date FROM app.company_subscriptions WHERE company_id='a0000000-0000-0000-0000-000000000001') <> (now() + interval '60 days')::date
     THEN RAISE EXCEPTION 'C0 FAIL founding trial should be 60 days'; END IF;
  RAISE NOTICE 'PASS C0 founding partner gets 60-day trial';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='d0000000-0000-0000-0000-0000000000d4'; SET LOCAL app.user_id='d1000000-0000-0000-0000-0000000000d4';
SELECT app.expect_error($$INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
  VALUES ('d0000000-0000-0000-0000-0000000000d4','d-job','social_media','X','...','Cairo','full_time','onsite','{6}',9000,10000,'net','published',now(),'d1000000-0000-0000-0000-0000000000d4')$$,
  'company_not_verified', 'C1 unverified company cannot publish');
COMMIT;
BEGIN;
-- Publishing is the admin's since migration 018 (job_review_test.sql); the plan limit applies to the admin's publish as well.
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
SELECT 'e0000000-0000-0000-0000-0000000000e5','e-job-'||i,'social_media','E'||i,'...','Cairo','full_time','onsite','{6}',9000,10000,'net','published',now(),'e1000000-0000-0000-0000-0000000000e6'
FROM generate_series(1,2) i;
SELECT app.expect_error($$INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
  VALUES ('e0000000-0000-0000-0000-0000000000e5','e-job-3','social_media','E3','...','Cairo','full_time','onsite','{6}',9000,10000,'net','published',now(),'e1000000-0000-0000-0000-0000000000e6')$$,
  'plan_open_jobs_limit', 'C2 basic plan max open jobs enforced');
COMMIT;
-- حد الفريق (الأساسية = 2)
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.staff_users(company_id,full_name,email,role) VALUES ('e0000000-0000-0000-0000-0000000000e5','Third','third@e.test','recruiter')$$,
  'plan_team_limit', 'C3 basic plan team limit enforced');
COMMIT;
-- ما تقدرش تنشر وظيفة لو الاشتراك منتهي
RESET ROLE;
UPDATE company_subscriptions SET current_period_end = now() - interval '20 days', current_period_start = now() - interval '50 days' WHERE company_id='b0000000-0000-0000-0000-000000000002';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by)
  VALUES ('b0000000-0000-0000-0000-000000000002','b-job','social_media','B','...','Cairo','full_time','onsite','{6}',9000,10000,'net','published',now(),'b1000000-0000-0000-0000-000000000001')$$,
  'subscription_inactive', 'C4 lapsed company cannot publish a new job');
COMMIT;

-- ============ Part D: توثيق الشركات ============
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='d0000000-0000-0000-0000-0000000000d4'; SET LOCAL app.user_id='d1000000-0000-0000-0000-0000000000d4';
SELECT app.expect_error($$UPDATE app.companies SET verification='verified', status='active'$$, 'permission denied', 'D1 company cannot self-verify');
SELECT app.expect_error($$UPDATE app.company_documents SET status='verified'$$, 'permission denied', 'D2 company cannot change document status');
SELECT app.expect_error($$SELECT storage_key FROM app.company_documents$$, 'permission denied', 'D3 company cannot read document storage keys');
SELECT app.expect_error($$SELECT app.request_verification()$$, 'documents_incomplete', 'D4 request needs both documents');
INSERT INTO app.company_documents(company_id,doc_type,storage_key) VALUES
  ('d0000000-0000-0000-0000-0000000000d4','commercial_register','k/cr'), ('d0000000-0000-0000-0000-0000000000d4','tax_card','k/tax');
SELECT app.request_verification();
SELECT app.expect_error($$SELECT app.request_verification()$$, 'verification_not_requestable', 'D5 cannot request twice');
SELECT app.expect_error($$SELECT app.verify_company('d0000000-0000-0000-0000-0000000000d4','verified')$$, 'forbidden', 'D6 company cannot verify itself via function');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.verify_company('d0000000-0000-0000-0000-0000000000d4','verified')$$, 'phone_call_required', 'D7 verified requires a passed phone call');
SELECT app.expect_error($$SELECT app.verify_company('d0000000-0000-0000-0000-0000000000d4','rejected')$$, 'reason_required', 'D8 rejection requires a reason code');
SELECT app.record_verification_call('d0000000-0000-0000-0000-0000000000d4','failed','+20222222222','no match');
SELECT app.expect_error($$SELECT app.verify_company('d0000000-0000-0000-0000-0000000000d4','verified')$$, 'phone_call_required', 'D9 a failed call is not enough');
SELECT app.record_verification_call('d0000000-0000-0000-0000-0000000000d4','passed','+20222222222','ok');
SELECT app.verify_company('d0000000-0000-0000-0000-0000000000d4','verified');
DO $$ BEGIN
  IF (SELECT status FROM app.companies WHERE id='d0000000-0000-0000-0000-0000000000d4') <> 'active' THEN RAISE EXCEPTION 'D10 FAIL company not activated'; END IF;
  IF (SELECT verification_expires_at FROM app.companies WHERE id='d0000000-0000-0000-0000-0000000000d4') < now() + interval '11 months' THEN RAISE EXCEPTION 'D10 FAIL expiry not set'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.admin_actions WHERE action='verify_company' AND target_id='d0000000-0000-0000-0000-0000000000d4') THEN RAISE EXCEPTION 'D10 FAIL no admin_actions row'; END IF;
  RAISE NOTICE 'PASS D10 verification complete: active, 12-month expiry, admin action logged';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.company_verification_checks) THEN RAISE EXCEPTION 'D11 FAIL company sees admin checks'; END IF;
  RAISE NOTICE 'PASS D11 verification checks are admin-only';
END $$;
COMMIT;

-- ============ Part E: الإبلاغ ============
-- مرشح غير موثق ماينفعش يبلّغ
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000006';
SELECT app.expect_error($$SELECT app.report_job('a2000000-0000-0000-0000-000000000001','fake_job','x')$$, 'not_authenticated', 'E1 unverified candidate cannot report');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.report_job('a2000000-0000-0000-0000-000000000001','fake_job','x')$$, 'not_authenticated', 'E1b a company cannot file a candidate-style job report');
COMMIT;
-- بلاغ 1 و 2 (من مرشحين مختلفين) من غير إخفاء
BEGIN; SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.report_job('a2000000-0000-0000-0000-000000000001','money_request','طلبوا فلوس');
SELECT app.expect_error($$SELECT app.report_job('a2000000-0000-0000-0000-000000000001','money_request','تاني')$$, 'duplicate_report', 'E2 same candidate cannot report same job+reason twice');
COMMIT;
BEGIN; SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000002';
SELECT app.report_job('a2000000-0000-0000-0000-000000000001','sensitive_data_request','طلبوا رقم البطاقة');
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 'published' THEN RAISE EXCEPTION 'E3 FAIL hidden after 2 reports'; END IF;
  RAISE NOTICE 'PASS E3 two reports do not hide the job';
END $$;
SET ROLE tester;
-- بلاغ غير جسيم (misleading) من 3 مرشحين: ماينفعش يخفي
BEGIN; SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000004'; SELECT app.report_job('a2000000-0000-0000-0000-000000000001','misleading','x'); COMMIT;
BEGIN; SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000005'; SELECT app.report_job('a2000000-0000-0000-0000-000000000001','misleading','x'); COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 'published' THEN RAISE EXCEPTION 'E4 FAIL misleading reports hid the job'; END IF;
  RAISE NOTICE 'PASS E4 non-severe reasons never auto-hide';
END $$;
SET ROLE tester;
-- بلاغ تالت من مرشح تالت → إخفاء
BEGIN; SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000003';
SELECT app.report_job('a2000000-0000-0000-0000-000000000001','fake_job','وهمية');
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 'hidden' THEN RAISE EXCEPTION 'E5 FAIL not hidden after 3 distinct reporters'; END IF;
  IF (SELECT count(*) FROM app.job_hide_events WHERE job_id='a2000000-0000-0000-0000-000000000001') <> 1 THEN RAISE EXCEPTION 'E5 FAIL hide event'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.audit_log WHERE action='job.auto_hide' AND entity_id='a2000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'E5 FAIL no audit'; END IF;
  IF (SELECT count(*) FROM app.notifications WHERE template='job_hidden_for_review') <> 2 THEN RAISE EXCEPTION 'E5 FAIL applicants not notified (got %)', (SELECT count(*) FROM app.notifications WHERE template='job_hidden_for_review'); END IF;
  IF (SELECT count(*) FROM app.applications WHERE job_id='a2000000-0000-0000-0000-000000000001' AND status='under_review') <> 2 THEN RAISE EXCEPTION 'E5 FAIL applications touched'; END IF;
  IF EXISTS (SELECT 1 FROM app.public_job_list() WHERE id='a2000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'E5 FAIL still public'; END IF;
  IF (SELECT response_due_at FROM app.job_hide_events LIMIT 1) <= now() THEN RAISE EXCEPTION 'E5 FAIL response due'; END IF;
  RAISE NOTICE 'PASS E5 3 distinct reporters hide the job, event + audit + applicants notified, applications intact';
END $$;
SET ROLE tester;

-- الشركة ماتشوفش هوية المبلّغين، والمبلّغ يشوف بلاغاته بس
BEGIN; SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.complaints) THEN RAISE EXCEPTION 'E6 FAIL company sees candidate reports'; END IF;
  RAISE NOTICE 'PASS E6 company cannot read candidate reports';
END $$;
SELECT app.expect_error($$INSERT INTO app.complaints(from_kind,from_id,body) VALUES ('candidate','c0000000-0000-0000-0000-000000000001','x')$$, 'permission denied', 'E6b no direct INSERT on complaints');
COMMIT;
BEGIN; SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.complaints) <> 1 THEN RAISE EXCEPTION 'E7 FAIL reporter sees %', (SELECT count(*) FROM app.complaints); END IF;
  RAISE NOTICE 'PASS E7 reporter sees only own reports';
END $$;
COMMIT;

-- رد الشركة: صاحبها بس
BEGIN; SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.job_hide_events) THEN RAISE EXCEPTION 'E8 FAIL hide events leak'; END IF;
END $$;
COMMIT;
RESET ROLE;
CREATE TEMP TABLE _ev AS SELECT id FROM app.job_hide_events LIMIT 1;
GRANT SELECT ON _ev TO tester;
SET ROLE tester;
BEGIN; SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ DECLARE e uuid := (SELECT id FROM _ev); BEGIN
  BEGIN PERFORM app.respond_to_job_hide(e, 'ردّ من شركة غلط تمامًا');
  EXCEPTION WHEN others THEN
    IF SQLERRM ILIKE '%event_not_found%' THEN RAISE NOTICE 'PASS E8 another company cannot answer this hide event'; RETURN; END IF; RAISE;
  END;
  RAISE EXCEPTION 'E8 FAIL other company responded';
END $$;
COMMIT;
BEGIN; SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  PERFORM app.respond_to_job_hide((SELECT id FROM _ev), 'الوظيفة حقيقية وعندنا سجل تجاري');
  IF (SELECT company_response FROM app.job_hide_events) IS NULL THEN RAISE EXCEPTION 'E9 FAIL response not saved'; END IF;
  RAISE NOTICE 'PASS E9 owning company can respond';
END $$;
COMMIT;

-- قرار الأدمن: لازم أدمن، وسبب 10 حروف
BEGIN; SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN PERFORM app.decide_job_hide((SELECT id FROM _ev), 'restored', 'سبب طويل كفاية للقرار');
  EXCEPTION WHEN others THEN IF SQLERRM ILIKE '%forbidden%' THEN RAISE NOTICE 'PASS E10 company cannot decide its own hide event'; RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'E10 FAIL company decided';
END $$;
COMMIT;
BEGIN; SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN PERFORM app.decide_job_hide((SELECT id FROM _ev), 'restored', 'قصير');
  EXCEPTION WHEN others THEN IF SQLERRM ILIKE '%resolution_too_short%' THEN RAISE NOTICE 'PASS E11 decision needs a written reason'; ELSE RAISE; END IF; END;
END $$;
SELECT app.decide_job_hide((SELECT id FROM _ev), 'kept_hidden', 'البلاغات اتأكدت من الأدلة');
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 'hidden' THEN RAISE EXCEPTION 'E12 FAIL kept_hidden changed status'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.admin_actions WHERE action='hide_job' AND target_id='a2000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'E12 FAIL no admin action'; END IF;
  RAISE NOTICE 'PASS E12 admin kept the job hidden with a logged action';
END $$;
DO $$ BEGIN
  BEGIN PERFORM app.decide_job_hide((SELECT id FROM _ev), 'restored', 'محاولة تانية بعد القرار');
  EXCEPTION WHEN others THEN IF SQLERRM ILIKE '%already_decided%' THEN RAISE NOTICE 'PASS E13 a decided event cannot be decided again'; ELSE RAISE; END IF; END;
END $$;
COMMIT;

-- بلاغ الشركة عن مرشح: لازم علاقة، مفيش إجراء تلقائي
BEGIN; SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.report_candidate('c0000000-0000-0000-0000-000000000001','fake_data','x')$$, 'candidate_not_found', 'E14 company cannot report a candidate it never dealt with');
COMMIT;
BEGIN; SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.report_candidate('c0000000-0000-0000-0000-000000000001','fake_data','سيرة مزوّرة');
DO $$ BEGIN
  IF (SELECT count(*) FROM app.complaints) <> 1 THEN RAISE EXCEPTION 'E15 FAIL company sees %', (SELECT count(*) FROM app.complaints); END IF;
  IF (SELECT counts_toward_hide FROM app.complaints) THEN RAISE EXCEPTION 'E15 FAIL candidate report counts toward hide'; END IF;
  RAISE NOTICE 'PASS E15 company-to-candidate report is review-only and visible only to its author company';
END $$;
COMMIT;

-- نفس المرشح بيبلّغ بـ 3 أسباب مختلفة: ده مرشح واحد، مايخفيش الوظيفة
SET ROLE tester;
BEGIN; SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000004';
SELECT app.report_job('a2000000-0000-0000-0000-000000000002','money_request','x');
SELECT app.report_job('a2000000-0000-0000-0000-000000000002','sensitive_data_request','x');
SELECT app.report_job('a2000000-0000-0000-0000-000000000002','fake_job','x');
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000002') <> 'published' THEN RAISE EXCEPTION 'E16 FAIL one reporter hid the job'; END IF;
  RAISE NOTICE 'PASS E16 one candidate with three reasons counts once';
END $$;

-- ============ Part F: إحصائيات القطاع (حد أدنى 10 وظايف) ============
RESET ROLE;
UPDATE jobs SET status='published' WHERE id='a2000000-0000-0000-0000-000000000001';
DO $$ DECLARE r record; BEGIN
  -- شركة A عندها 12 وظيفة social_media ظاهرة فيها مرتب (+ C وظيفة بدون show_salary)
  SELECT * INTO r FROM app.sector_salary_stats('social_media','net');
  IF r.jobs_count <> 12 THEN RAISE EXCEPTION 'F1 FAIL count %', r.jobs_count; END IF;
  -- D-03 / C3: the statistic is the MEDIAN of the minimum and of the maximum, separately. Jobs are 8100..9200 and 12100..13200.
  IF r.salary_min_median <> 8650 OR r.salary_max_median <> 12650 THEN
    RAISE EXCEPTION 'F1 FAIL medians % / %', r.salary_min_median, r.salary_max_median; END IF;
  RAISE NOTICE 'PASS F1 sector stats shown with 12 jobs (median min=%, median max=%)', r.salary_min_median, r.salary_max_median;
  -- an extreme outlier must not move a median (it would move a mean or a high percentile)
  UPDATE app.jobs SET salary_max = 900000 WHERE id='a2000000-0000-0000-0000-000000000012';
  SELECT * INTO r FROM app.sector_salary_stats('social_media','net');
  IF r.salary_max_median <> 12650 THEN RAISE EXCEPTION 'F1b FAIL an outlier moved the median, got %', r.salary_max_median; END IF;
  UPDATE app.jobs SET salary_max = 13200 WHERE id='a2000000-0000-0000-0000-000000000012';
  RAISE NOTICE 'PASS F1b an extreme salary does not move the median';
  IF EXISTS (SELECT 1 FROM app.sector_salary_stats('design','net')) THEN RAISE EXCEPTION 'F2 FAIL stats for empty sector'; END IF;
  UPDATE app.jobs SET show_salary=false WHERE id IN (SELECT id FROM app.jobs WHERE company_id='a0000000-0000-0000-0000-000000000001' AND show_salary LIMIT 3);
  IF EXISTS (SELECT 1 FROM app.sector_salary_stats('social_media','net')) THEN RAISE EXCEPTION 'F2 FAIL stats below min sample (9 jobs)'; END IF;
  RAISE NOTICE 'PASS F2 no stats below 10 jobs';
  IF EXISTS (SELECT 1 FROM app.sector_top_skills('social_media', 5)) THEN RAISE EXCEPTION 'F3 FAIL top skills with no requirements'; END IF;
  RAISE NOTICE 'PASS F3 top skills hidden without enough data';
END $$;

-- ============ Part G: صلاحيات التنفيذ ============
SET ROLE tester;
SELECT app.expect_error($$SELECT app.enforce_subscription_states()$$, 'permission denied', 'G1 app_user cannot run scheduled jobs');
SELECT app.expect_error($$SELECT app.require_admin()$$, 'permission denied', 'G2 internal helper not callable by app_user');
SELECT app.expect_error($$SELECT app.start_trial('a0000000-0000-0000-0000-000000000001')$$, 'forbidden', 'G3 start_trial needs admin context');
SELECT app.expect_error($$SELECT app.set_catalog_approval('skill', gen_random_uuid(), true)$$, 'forbidden', 'G4 catalog approval needs admin');
RESET ROLE;
SET ROLE jobtester;
SELECT app.expect_error($$SELECT * FROM app.company_subscriptions$$, 'permission denied', 'G5 scheduler role has no table access');
SELECT app.expect_error($$SELECT app.activate_subscription('a0000000-0000-0000-0000-000000000001','pro','manual','x','y',0,30)$$, 'permission denied', 'G6 scheduler cannot activate subscriptions');
RESET ROLE;
DO $$ DECLARE bad text; BEGIN
  SELECT string_agg(p.proname, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'app' AND has_function_privilege('public', p.oid, 'EXECUTE')
     AND p.proname IN ('report_job','report_company','report_candidate','decide_complaint','decide_job_hide','respond_to_job_hide','verify_company',
                       'activate_subscription','start_trial','enforce_subscription_states','require_admin','open_company_document');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'G7 FAIL PUBLIC can execute: %', bad; END IF;
  RAISE NOTICE 'PASS G7 no PUBLIC execute on new sensitive functions';
END $$;

-- تنضيف: ملفات الاختبار مش بتسيب أدوار في السيرفر لو اتشغلت على داتابيز اختبار
