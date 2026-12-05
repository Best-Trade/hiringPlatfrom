-- =====================================================================
-- اختبارات وحدة «من التعيين لأول 90 يوم» — لازم كلها تعدّي قبل الإطلاق
-- التشغيل على داتابيز فاضية:
--   psql -v ON_ERROR_STOP=1 -f schema.sql -f 002_post_hire.sql -f tests/post_hire_test.sql
-- بيطبع PASS لكل اختبار، وأي فشل بيوقف الملف بـ EXCEPTION.
-- =====================================================================
SET search_path = app, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tester') THEN
    CREATE ROLE tester LOGIN; GRANT app_user TO tester;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'jobtester') THEN
    CREATE ROLE jobtester LOGIN; GRANT app_jobs TO jobtester;
  END IF;
END $$;

-- مساعد: لازم الجملة تفشل برسالة فيها النص المتوقع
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
GRANT EXECUTE ON FUNCTION app.expect_error(text,text,text) TO app_user, app_jobs;

CREATE TABLE IF NOT EXISTS public.t_tokens (k text PRIMARY KEY, v text);
GRANT ALL ON public.t_tokens TO tester, jobtester;

-- ---------- seed (as owner) ----------
INSERT INTO consent_texts(purpose, version, body_ar) VALUES ('application_processing','1.0','...') ON CONFLICT DO NOTHING;
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Recruiter A','ra@a.test','recruiter'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Manager A','ma@a.test','dept_manager'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Recruiter B','rb@b.test','recruiter');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','acc-a','accounting','Accountant','...','Cairo','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,9000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Cand One','+201100000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Cand Two','+201100000002',now());
INSERT INTO consents(candidate_id,purpose,text_version) VALUES
 ('c0000000-0000-0000-0000-000000000001','application_processing','1.0'),
 ('c0000000-0000-0000-0000-000000000002','application_processing','1.0');
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source,submitted_at) VALUES
 ('d0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','cv','shortlisted','search',now()),
 ('d0000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','cv','shortlisted','search',now());
INSERT INTO onboarding_template_items(company_id,kind,title,assignee,sensitive,sort_order) VALUES
 ('a0000000-0000-0000-0000-000000000001','document','صورة البطاقة','employee',true,1),
 ('a0000000-0000-0000-0000-000000000001','document','شهادة المؤهل','employee',false,2),
 ('a0000000-0000-0000-0000-000000000001','task','تجهيز اللابتوب','company',false,3);

SET ROLE tester;

-- ---------- H1: recruiter A creates & sends an offer ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
INSERT INTO offer_letters(id,company_id,application_id,title,start_date,salary_amount,salary_basis,schedule_text,probation_months,manager_staff_id,targets_text,created_by)
VALUES ('f0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001',
        'Accountant',current_date + 7,10000,'net','Sat-Thu 9-5',3,'a1000000-0000-0000-0000-000000000002','Close books by day 5','a1000000-0000-0000-0000-000000000001');
INSERT INTO public.t_tokens VALUES ('t1', app.send_offer('f0000000-0000-0000-0000-000000000001'));
DO $$ BEGIN
  IF (SELECT status FROM app.applications WHERE id='d0000000-0000-0000-0000-000000000001') <> 'offer' THEN RAISE EXCEPTION 'H1 FAIL app status'; END IF;
  IF (SELECT status FROM app.offer_letters WHERE id='f0000000-0000-0000-0000-000000000001') <> 'sent' THEN RAISE EXCEPTION 'H1 FAIL offer status'; END IF;
  RAISE NOTICE 'PASS H1 send offer → application status offer';
END $$;
SELECT app.expect_error($$SELECT token_hash FROM app.offer_letters$$, 'permission denied', 'H1b token_hash not readable by app');
SELECT app.expect_error($$UPDATE app.offer_letters SET status='accepted'$$, 'permission denied', 'H1c staff cannot set offer status directly');
SELECT app.expect_error($$INSERT INTO app.offer_letters(company_id,application_id,title,start_date,salary_amount,salary_basis,schedule_text,probation_months,created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000002','X',current_date,1,'net','x',4,'a1000000-0000-0000-0000-000000000001')$$,
  'probation_months', 'H1d probation > 3 months rejected (labor law)');
COMMIT;

-- ---------- H2: company B can't see or send A's offer ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.offer_letters) THEN RAISE EXCEPTION 'H2 FAIL offer leak'; END IF;
  RAISE NOTICE 'PASS H2 offers isolated between companies';
END $$;
SELECT app.expect_error($$SELECT app.withdraw_offer('f0000000-0000-0000-0000-000000000001')$$, 'offer_not_found', 'H2b company B cannot withdraw A''s offer');
COMMIT;

-- ---------- H3: candidate opens the SMS link (no login) and accepts ----------
BEGIN;
DO $$ DECLARE tok text := (SELECT v FROM public.t_tokens WHERE k='t1'); e uuid; BEGIN
  IF (SELECT status FROM app.offer_by_token(tok)) <> 'sent' THEN RAISE EXCEPTION 'H3 FAIL offer_by_token'; END IF;
  IF EXISTS (SELECT 1 FROM app.offer_by_token('wrong-token')) THEN RAISE EXCEPTION 'H3 FAIL wrong token shows offer'; END IF;
  e := app.respond_offer(tok, true);
  IF e IS NULL THEN RAISE EXCEPTION 'H3 FAIL no employee'; END IF;
  RAISE NOTICE 'PASS H3 offer accepted from link';
END $$;
SELECT app.expect_error($$SELECT app.respond_offer((SELECT v FROM public.t_tokens WHERE k='t1'), false)$$, 'offer_already_closed', 'H3b link cannot be used twice');
COMMIT;

-- ---------- H4: acceptance side-effects (company A view) ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ DECLARE e app.employees; BEGIN
  SELECT * INTO e FROM app.employees WHERE application_id='d0000000-0000-0000-0000-000000000001';
  IF e.source <> 'platform' OR e.status <> 'onboarding' THEN RAISE EXCEPTION 'H4 FAIL employee %/%', e.source, e.status; END IF;
  IF e.probation_end_date <> (e.start_date + interval '3 months' - interval '1 day')::date THEN RAISE EXCEPTION 'H4 FAIL probation end (last day inclusive)'; END IF;
  IF EXISTS (SELECT 1 FROM app.probation_reviews WHERE employee_id=e.id AND due_on > e.probation_end_date) THEN RAISE EXCEPTION 'H4 FAIL review after probation end'; END IF;
  IF (SELECT decision FROM app.decisions WHERE id=e.decision_id) <> 'hired' THEN RAISE EXCEPTION 'H4 FAIL decision'; END IF;
  IF (SELECT due_at FROM app.hire_outcomes WHERE decision_id=e.decision_id) <> e.start_date + 90 THEN RAISE EXCEPTION 'H4 FAIL hire_outcome due'; END IF;
  IF (SELECT status FROM app.applications WHERE id=e.application_id) <> 'hired' THEN RAISE EXCEPTION 'H4 FAIL app hired'; END IF;
  IF (SELECT count(*) FROM app.onboarding_items WHERE employee_id=e.id) <> 3 THEN RAISE EXCEPTION 'H4 FAIL onboarding items'; END IF;
  IF (SELECT array_agg(day_no ORDER BY day_no) FROM app.probation_reviews WHERE employee_id=e.id) <> '{30,60,90}' THEN RAISE EXCEPTION 'H4 FAIL reviews'; END IF;
  RAISE NOTICE 'PASS H4 accept → decision + hire_outcome + employee + onboarding + reviews 30/60/90';
END $$;
SELECT app.expect_error($$UPDATE app.offer_letters SET salary_amount = 1 WHERE id='f0000000-0000-0000-0000-000000000001'$$, 'offer_locked_after_send', 'H4b accepted offer is locked');
COMMIT;

-- ---------- H5: company B sees nothing of A's employees ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.employees) OR EXISTS (SELECT 1 FROM app.probation_reviews)
     OR EXISTS (SELECT id FROM app.onboarding_items) THEN RAISE EXCEPTION 'H5 FAIL employee data leak'; END IF;
  RAISE NOTICE 'PASS H5 employee data isolated between companies';
END $$;
COMMIT;

-- ---------- H6: employee uploads; another candidate can't ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.employee_upload_document((SELECT item_id FROM app.my_onboarding() LIMIT 1), 'x')$$, 'item_not_found', 'H6a other candidate cannot upload');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE r record; BEGIN
  IF (SELECT count(*) FROM app.my_onboarding()) <> 2 THEN RAISE EXCEPTION 'H6 FAIL my_onboarding should list 2 employee docs'; END IF;
  FOR r IN SELECT item_id, title FROM app.my_onboarding() LOOP
    PERFORM app.employee_upload_document(r.item_id, 'enc/' || r.item_id);
  END LOOP;
  RAISE NOTICE 'PASS H6 employee uploads own documents';
END $$;
COMMIT;

-- ---------- H7: dept manager can't see sensitive docs; HR opens with log ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF EXISTS (SELECT id FROM app.onboarding_items WHERE sensitive) THEN RAISE EXCEPTION 'H7 FAIL manager sees sensitive doc'; END IF;
  IF NOT EXISTS (SELECT id FROM app.onboarding_items WHERE NOT sensitive) THEN RAISE EXCEPTION 'H7 FAIL manager should see normal items'; END IF;
  IF (SELECT count(*) FROM app.probation_reviews) <> 3 THEN RAISE EXCEPTION 'H7 FAIL manager should see own report reviews'; END IF;
  RAISE NOTICE 'PASS H7a dept manager: no sensitive docs, sees own report reviews';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
INSERT INTO public.t_tokens SELECT 'sens', id::text FROM app.onboarding_items WHERE sensitive;
SELECT app.expect_error($$SELECT storage_key FROM app.onboarding_items$$, 'permission denied', 'H7c storage_key not selectable directly');
DO $$ DECLARE sk text; BEGIN
  sk := app.open_employee_document((SELECT v::uuid FROM public.t_tokens WHERE k='sens'));
  IF sk IS NULL OR (SELECT count(*) FROM app.employee_document_access_log) <> 1 THEN RAISE EXCEPTION 'H7 FAIL open/log'; END IF;
  RAISE NOTICE 'PASS H7d recruiter opens sensitive doc and the open is logged';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$SELECT app.open_employee_document((SELECT v::uuid FROM public.t_tokens WHERE k='sens'))$$, 'not_allowed_sensitive_document', 'H7e dept manager cannot open sensitive doc');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.open_employee_document((SELECT v::uuid FROM public.t_tokens WHERE k='sens'))$$, 'item_not_found', 'H7f other company cannot open doc');
COMMIT;

-- ---------- H8: finishing onboarding moves employee to probation ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.onboarding_items SET status='uploaded' WHERE kind='task'$$, 'violates check constraint', 'H8a task cannot be marked uploaded');
UPDATE onboarding_items SET status='accepted' WHERE kind='document';
UPDATE onboarding_items SET status='done' WHERE kind='task';
DO $$ BEGIN
  IF (SELECT status FROM app.employees WHERE application_id='d0000000-0000-0000-0000-000000000001') <> 'probation' THEN RAISE EXCEPTION 'H8 FAIL not in probation'; END IF;
  IF EXISTS (SELECT 1 FROM app.onboarding_items WHERE kind='document' AND purge_after IS NULL) THEN RAISE EXCEPTION 'H8 FAIL purge_after not set'; END IF;
  RAISE NOTICE 'PASS H8 onboarding complete → probation; documents get a purge date';
END $$;
COMMIT;

-- ---------- H9: reviews, visibility to employee ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
UPDATE probation_reviews SET rating='on_track', note='ok', reviewer_id='a1000000-0000-0000-0000-000000000002', submitted_at=now() WHERE day_no=30;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.my_probation_reviews()) THEN RAISE EXCEPTION 'H9 FAIL reviews visible by default'; END IF;
  RAISE NOTICE 'PASS H9a reviews hidden from employee by default';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
INSERT INTO company_h90_settings(company_id, reviews_visible_to_employee) VALUES ('a0000000-0000-0000-0000-000000000001', true);
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.my_probation_reviews()) <> 1 THEN RAISE EXCEPTION 'H9 FAIL reviews should be visible after opt-in'; END IF;
  RAISE NOTICE 'PASS H9b reviews visible only when the company enables it';
END $$;
COMMIT;

-- ---------- H10: confirm decision fills hire_outcomes; one decision only ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
INSERT INTO probation_decisions(company_id, employee_id, outcome, targets_met, decided_by)
SELECT company_id, id, 'confirm', 'yes', 'a1000000-0000-0000-0000-000000000001' FROM employees WHERE application_id='d0000000-0000-0000-0000-000000000001';
DO $$ DECLARE h app.hire_outcomes; e app.employees; BEGIN
  SELECT * INTO e FROM app.employees WHERE application_id='d0000000-0000-0000-0000-000000000001';
  SELECT * INTO h FROM app.hire_outcomes WHERE decision_id=e.decision_id;
  IF e.status <> 'confirmed' THEN RAISE EXCEPTION 'H10 FAIL employee status'; END IF;
  IF h.submitted_at IS NULL OR h.still_employed IS NOT TRUE OR h.passed_probation <> 'yes' OR h.met_targets <> 'yes' THEN
    RAISE EXCEPTION 'H10 FAIL hire_outcome not filled'; END IF;
  RAISE NOTICE 'PASS H10 confirm → employee confirmed + 90-day outcome filled automatically';
END $$;
SELECT app.expect_error($$INSERT INTO app.probation_decisions(company_id, employee_id, outcome, targets_met, decided_by)
  SELECT company_id, id, 'end', 'no', 'a1000000-0000-0000-0000-000000000001' FROM app.employees WHERE application_id='d0000000-0000-0000-0000-000000000001'$$,
  'end_needs_reason', 'H10b end without reason rejected');
SELECT app.expect_error($$INSERT INTO app.probation_decisions(company_id, employee_id, outcome, end_reason, targets_met, decided_by)
  SELECT company_id, id, 'end', 'performance', 'no', 'a1000000-0000-0000-0000-000000000001' FROM app.employees WHERE application_id='d0000000-0000-0000-0000-000000000001'$$,
  'duplicate key', 'H10c probation decided once only (no extension / second probation)');
SELECT app.expect_error($$UPDATE app.probation_decisions SET outcome='end'$$, 'permission denied', 'H10d decision cannot be edited');
COMMIT;

-- ---------- H11: decline flow ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
INSERT INTO offer_letters(id,company_id,application_id,title,start_date,salary_amount,salary_basis,schedule_text,probation_months,created_by)
VALUES ('f0000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000002',
        'Accountant',current_date + 7,9000,'net','Sat-Thu 9-5',3,'a1000000-0000-0000-0000-000000000001');
INSERT INTO public.t_tokens VALUES ('t2', app.send_offer('f0000000-0000-0000-0000-000000000002'));
COMMIT;
BEGIN;
DO $$ BEGIN
  IF app.respond_offer((SELECT v FROM public.t_tokens WHERE k='t2'), false, 'salary') IS NOT NULL THEN RAISE EXCEPTION 'H11 FAIL'; END IF;
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT status FROM app.applications WHERE id='d0000000-0000-0000-0000-000000000002') <> 'offer_declined' THEN RAISE EXCEPTION 'H11 FAIL app status'; END IF;
  IF (SELECT decision FROM app.decisions WHERE application_id='d0000000-0000-0000-0000-000000000002') <> 'offer_declined' THEN RAISE EXCEPTION 'H11 FAIL decision'; END IF;
  IF EXISTS (SELECT 1 FROM app.employees WHERE application_id='d0000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'H11 FAIL employee created'; END IF;
  RAISE NOTICE 'PASS H11 decline → offer_declined, no employee';
END $$;
COMMIT;

-- ---------- H12: external employees: limit + excluded from outcomes ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.employees(company_id, source, application_id, full_name, job_title, start_date, probation_months)
  VALUES ('a0000000-0000-0000-0000-000000000001','external','d0000000-0000-0000-0000-000000000002','X','Clerk',current_date,3)$$, 'external_not_linked', 'H12b external employee cannot link to an application');
UPDATE company_h90_settings SET external_employee_limit = 1;
INSERT INTO employees(company_id, source, full_name, job_title, start_date, probation_months)
VALUES ('a0000000-0000-0000-0000-000000000001','external','Ext One','Clerk',current_date,3);
SELECT app.expect_error($$INSERT INTO app.employees(company_id, source, full_name, job_title, start_date, probation_months)
  VALUES ('a0000000-0000-0000-0000-000000000001','external','Ext Two','Clerk',current_date,3)$$, 'external_employee_limit_reached', 'H12a free external-employee limit enforced');
DO $$ DECLARE before int; BEGIN
  SELECT count(*) INTO before FROM app.hire_outcomes WHERE submitted_at IS NOT NULL;
  IF (SELECT count(*) FROM app.onboarding_items i JOIN app.employees e ON e.id=i.employee_id WHERE e.full_name='Ext One') <> 3
     OR (SELECT count(*) FROM app.probation_reviews r JOIN app.employees e ON e.id=r.employee_id WHERE e.full_name='Ext One') <> 3 THEN
    RAISE EXCEPTION 'H12 FAIL external onboarding not created automatically'; END IF;
  INSERT INTO app.probation_decisions(company_id, employee_id, outcome, end_reason, targets_met, decided_by)
  SELECT company_id, id, 'end', 'attendance', 'no', 'a1000000-0000-0000-0000-000000000001' FROM app.employees WHERE full_name='Ext One';
  IF (SELECT count(*) FROM app.hire_outcomes WHERE submitted_at IS NOT NULL) <> before THEN RAISE EXCEPTION 'H12 FAIL external touched outcomes'; END IF;
  IF (SELECT status FROM app.employees WHERE full_name='Ext One') <> 'ended' THEN RAISE EXCEPTION 'H12 FAIL external status'; END IF;
  RAISE NOTICE 'PASS H12c external employee tracked but excluded from hiring outcomes';
END $$;
COMMIT;

-- ---------- H13: retention purge ----------
RESET ROLE;
UPDATE app.onboarding_items SET purge_after = current_date - 1 WHERE kind='document' AND status='accepted';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='system';   -- حتى لو التطبيق زوّر السياق
SELECT app.expect_error($$SELECT app.purge_expired_employee_documents()$$, 'permission denied', 'H13a app_user cannot run the purge job');
COMMIT;
RESET ROLE;
SET ROLE jobtester;
DO $$ BEGIN
  IF app.purge_expired_employee_documents() <> 2 THEN RAISE EXCEPTION 'H13 FAIL purge count'; END IF;
  RAISE NOTICE 'PASS H13b jobs role runs the purge';
END $$;
RESET ROLE;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.open_employee_document((SELECT v::uuid FROM public.t_tokens WHERE k='sens'))$$, 'document_not_available', 'H13 purged document can no longer be opened');
COMMIT;

-- ---------- H14: append-only document access log ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$DELETE FROM app.employee_document_access_log$$, 'permission denied', 'H14a access log cannot be deleted');
SELECT app.expect_error($$INSERT INTO app.employee_document_access_log(company_id,item_id,actor_kind,purpose) SELECT company_id,id,'staff','view' FROM app.onboarding_items LIMIT 1$$, 'permission denied', 'H14b access log written by function only');
COMMIT;

-- ---------- H15: no general EXECUTE on internal functions ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.create_onboarding((SELECT id FROM app.employees LIMIT 1))$$, 'permission denied', 'H15a app_user cannot call create_onboarding');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.routine_privileges WHERE routine_schema='app' AND grantee='PUBLIC') THEN
    RAISE EXCEPTION 'H15 FAIL some app function is executable by PUBLIC'; END IF;
  RAISE NOTICE 'PASS H15b no app function executable by PUBLIC';
END $$;
COMMIT;

-- ---------- H16: probation decision only by owner/recruiter, in their own name ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
INSERT INTO employees(id, company_id, source, full_name, job_title, manager_staff_id, start_date, probation_months)
VALUES ('e0000000-0000-0000-0000-000000000016','a0000000-0000-0000-0000-000000000001','external','Ext Sixteen','Clerk','a1000000-0000-0000-0000-000000000002',current_date,3);
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000002';
SELECT app.expect_error($$INSERT INTO app.probation_decisions(company_id, employee_id, outcome, targets_met, decided_by)
  VALUES ('a0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000016','confirm','yes','a1000000-0000-0000-0000-000000000002')$$,
  'row-level security', 'H16a dept manager cannot record the probation decision');
SELECT app.expect_error($$UPDATE app.probation_reviews SET rating='on_track', reviewer_id='a1000000-0000-0000-0000-000000000001', submitted_at=now()
  WHERE employee_id='e0000000-0000-0000-0000-000000000016' AND day_no=30$$, 'row-level security', 'H16b review cannot be signed in someone else''s name');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$INSERT INTO app.probation_decisions(company_id, employee_id, outcome, targets_met, decided_by)
  VALUES ('a0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000016','confirm','yes','a1000000-0000-0000-0000-000000000002')$$,
  'row-level security', 'H16c recruiter cannot record a decision in another user''s name');
COMMIT;

-- ---------- H17: calendar-month edge cases (company B, default limit) ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
INSERT INTO employees(id, company_id, source, full_name, job_title, start_date, probation_months) VALUES
 ('e0000000-0000-0000-0000-000000000171','b0000000-0000-0000-0000-000000000002','external','Edge Jan31','Clerk','2027-01-31',1),
 ('e0000000-0000-0000-0000-000000000172','b0000000-0000-0000-0000-000000000002','external','Edge Feb1','Clerk','2027-02-01',3),
 ('e0000000-0000-0000-0000-000000000173','b0000000-0000-0000-0000-000000000002','external','No probation','Clerk','2027-02-01',0);
DO $$ BEGIN
  IF (SELECT probation_end_date FROM app.employees WHERE id='e0000000-0000-0000-0000-000000000171') <> '2027-02-27' THEN RAISE EXCEPTION 'H17 FAIL Jan31+1m'; END IF;
  IF (SELECT array_agg(due_on ORDER BY day_no) FROM app.probation_reviews WHERE employee_id='e0000000-0000-0000-0000-000000000171') <> '{2027-02-27}' THEN RAISE EXCEPTION 'H17 FAIL Jan31 review capped'; END IF;
  IF (SELECT probation_end_date FROM app.employees WHERE id='e0000000-0000-0000-0000-000000000172') <> '2027-04-30' THEN RAISE EXCEPTION 'H17 FAIL Feb1+3m'; END IF;
  IF (SELECT due_on FROM app.probation_reviews WHERE employee_id='e0000000-0000-0000-0000-000000000172' AND day_no=90) <> '2027-04-30' THEN RAISE EXCEPTION 'H17 FAIL day-90 review capped to last day'; END IF;
  IF (SELECT probation_end_date FROM app.employees WHERE id='e0000000-0000-0000-0000-000000000173') IS NOT NULL
     OR EXISTS (SELECT 1 FROM app.probation_reviews WHERE employee_id='e0000000-0000-0000-0000-000000000173') THEN RAISE EXCEPTION 'H17 FAIL no-probation'; END IF;
  IF (SELECT status FROM app.employees WHERE id='e0000000-0000-0000-0000-000000000173') <> 'confirmed' THEN RAISE EXCEPTION 'H17 FAIL no-probation status (empty template)'; END IF;
  RAISE NOTICE 'PASS H17 probation end = last calendar day; reviews never fall after it';
END $$;
SELECT app.expect_error($$INSERT INTO app.probation_decisions(company_id, employee_id, outcome, targets_met, decided_by)
  VALUES ('b0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000173','confirm','yes','b1000000-0000-0000-0000-000000000001')$$,
  'no_probation_for_employee', 'H17b no decision for an employee without probation');
COMMIT;

-- ---------- H18: one definition of hire success (retained ≠ successful) ----------
DO $$ BEGIN
  IF app.hire_result(NULL, NULL, NULL, NULL, NULL) <> 'pending' THEN RAISE EXCEPTION 'H18 FAIL pending'; END IF;
  IF app.hire_result(now(), false, 'no', 'no', NULL) <> 'not_retained' THEN RAISE EXCEPTION 'H18 FAIL not_retained'; END IF;
  IF app.hire_result(now(), true, 'yes', 'yes', NULL) <> 'retained_successful' THEN RAISE EXCEPTION 'H18 FAIL successful'; END IF;
  IF app.hire_result(now(), true, 'no_probation', 'partially', '{"overall":4}') <> 'retained_successful' THEN RAISE EXCEPTION 'H18 FAIL partial success'; END IF;
  IF app.hire_result(now(), true, 'yes', 'no', NULL) <> 'retained_not_successful' THEN RAISE EXCEPTION 'H18 FAIL stayed but missed targets'; END IF;
  IF app.hire_result(now(), true, 'yes', 'yes', '{"overall":2}') <> 'retained_not_successful' THEN RAISE EXCEPTION 'H18 FAIL low manager rating'; END IF;
  IF app.hire_result(now(), true, 'yes', 'no_targets', NULL) <> 'not_measurable' THEN RAISE EXCEPTION 'H18 FAIL no targets'; END IF;
  IF app.hire_result(now(), true, NULL, NULL, NULL) <> 'not_measurable' THEN RAISE EXCEPTION 'H18 FAIL missing data'; END IF;
  RAISE NOTICE 'PASS H18a hire_result: 5 states; staying 90 days alone is never "successful"';
END $$;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT result FROM app.hire_outcome_results LIMIT 1) <> 'retained_successful' THEN RAISE EXCEPTION 'H18 FAIL view result from probation decision'; END IF;
  RAISE NOTICE 'PASS H18b the confirmed hire shows as retained_successful through the shared view';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.hire_outcome_results) THEN RAISE EXCEPTION 'H18 FAIL view leaks across companies'; END IF;
  RAISE NOTICE 'PASS H18c the results view respects company isolation';
END $$;
COMMIT;

RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL POST-HIRE TESTS PASSED'; END $$;
