-- =====================================================================
-- اختبارات التدريب المدفوع — لازم كلها تعدّي قبل الإطلاق
-- التشغيل على داتابيز فاضية:
--   psql -v ON_ERROR_STOP=1 -f schema.sql -f 002_post_hire.sql -f 003_internships.sql -f tests/internships_test.sql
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
CREATE TABLE IF NOT EXISTS public.t_ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON public.t_ids TO tester;

-- ---------- seed (owner) ----------
INSERT INTO consent_texts(purpose, version, body_ar) VALUES ('application_processing','1.0','...') ON CONFLICT DO NOTHING;
-- migration 015: an admin context counts only for an existing, active admin
INSERT INTO admin_users(id,full_name,email) VALUES ('ad000000-0000-0000-0000-000000000001','Admin One','admin1@intern.test');
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-0000000000a1','Agency A','active','verified'),
 ('b0000000-0000-0000-0000-0000000000b2','Brand B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','HR A','hr@a.i','recruiter'),
 ('a1000000-0000-0000-0000-0000000000a2','a0000000-0000-0000-0000-0000000000a1','Mentor A','mentor@a.i','dept_manager'),
 ('a1000000-0000-0000-0000-0000000000a3','a0000000-0000-0000-0000-0000000000a1','Other Mgr A','other@a.i','dept_manager'),
 ('b1000000-0000-0000-0000-0000000000b1','b0000000-0000-0000-0000-0000000000b2','HR B','hr@b.i','recruiter');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-0000000000c1','Grad One','+201200000001',now()),
 ('c0000000-0000-0000-0000-0000000000c2','Grad Two','+201200000002',now()),
 ('c0000000-0000-0000-0000-0000000000c3','Grad NoConsent','+201200000003',now());
INSERT INTO consents(candidate_id,purpose,text_version) VALUES
 ('c0000000-0000-0000-0000-0000000000c1','application_processing','1.0'),
 ('c0000000-0000-0000-0000-0000000000c2','application_processing','1.0');
INSERT INTO internship_programs(id,slug,title,category,starts_on,weeks,max_companies,max_interns,shared_session,status) VALUES
 ('90000000-0000-0000-0000-000000000001','ai-content-2027-01','دفعة صناع المحتوى بالـ AI','content',current_date + 14,8,3,12,'كل حد 7 م أونلاين','recruiting'),
 ('90000000-0000-0000-0000-000000000002','ai-content-2027-04','دفعة صناع المحتوى بالـ AI — 2','content',current_date + 120,8,3,12,NULL,'recruiting');

SET ROLE tester;

-- ---------- I1: creation rules + publish gate ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a1';
SELECT app.expect_error($$INSERT INTO app.internships(company_id,program_id,category,title,description,workplace,hours_per_week,starts_on,weeks,stipend_monthly,stipend_method,mentor_staff_id,mentor_hours_per_week,mentor_background,entry_task,entry_task_minutes,created_by)
  VALUES ('a0000000-0000-0000-0000-0000000000a1','90000000-0000-0000-0000-000000000001','content','X','...','hybrid',25,current_date+14,8,0,'instapay','a1000000-0000-0000-0000-0000000000a2',3,'5 years running content for FMCG brands','t',30,'a1000000-0000-0000-0000-0000000000a1')$$,
  'stipend_monthly_check', 'I1a unpaid internship rejected (stipend must be > 0)');
INSERT INTO internships(id,company_id,program_id,category,title,description,city,workplace,hours_per_week,starts_on,weeks,seats,stipend_monthly,stipend_method,mentor_staff_id,mentor_hours_per_week,mentor_background,entry_task,entry_task_minutes,created_by)
VALUES ('91000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000a1','90000000-0000-0000-0000-000000000001','content','متدرب صناعة محتوى بالـ AI','...','Cairo','hybrid',25,current_date+14,8,2,4000,'instapay','a1000000-0000-0000-0000-0000000000a2',3,'5 years running content for FMCG brands','اكتب 3 أفكار بوست لمنتج',30,'a1000000-0000-0000-0000-0000000000a1');
SELECT app.expect_error($$INSERT INTO app.internship_requirements(internship_id,company_id,kind,fact_type,text) VALUES ('91000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000a1','must','experience','سنتين خبرة')$$,
  'no_experience_requirement', 'I1b experience requirement forbidden in internships');
SELECT app.expect_error($$UPDATE app.internships SET status='published' WHERE id='91000000-0000-0000-0000-000000000001'$$, 'company_commitment_required', 'I1c publish needs company commitment');
UPDATE internships SET company_commitment_at = now() WHERE id='91000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.internships SET status='published' WHERE id='91000000-0000-0000-0000-000000000001'$$, 'learning_plan_needs_3_outcomes', 'I1d publish needs a measurable learning plan');
INSERT INTO internship_outcomes(internship_id,company_id,week_from,week_to,title,deliverable) VALUES
 ('91000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000a1',1,2,'فهم الجمهور','Persona + تحليل 3 منافسين'),
 ('91000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000a1',3,4,'Content Calendar','خطة محتوى شهر كامل'),
 ('91000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000a1',5,8,'حملة ومشروع نهائي','حملة متعددة الصيغ + Portfolio');
UPDATE internships SET status='published' WHERE id='91000000-0000-0000-0000-000000000001';
DO $$ BEGIN RAISE NOTICE 'PASS I1e publishes once commitment + mentor + 3 outcomes exist'; END $$;
-- open internship (no program) is off by default
INSERT INTO internships(id,company_id,category,title,description,workplace,hours_per_week,starts_on,weeks,stipend_monthly,stipend_method,mentor_staff_id,mentor_hours_per_week,mentor_background,entry_task,entry_task_minutes,created_by,company_commitment_at)
VALUES ('91000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-0000000000a1','design','Open design','...','onsite',20,current_date+30,6,3000,'bank_transfer','a1000000-0000-0000-0000-0000000000a2',2,'Senior designer, 6 years in agencies','t',20,'a1000000-0000-0000-0000-0000000000a1',now());
INSERT INTO internship_outcomes(internship_id,company_id,week_from,week_to,title,deliverable)
SELECT '91000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-0000000000a1',g,g,'o'||g,'deliverable number '||g FROM generate_series(1,3) g;
SELECT app.expect_error($$UPDATE app.internships SET status='published' WHERE id='91000000-0000-0000-0000-000000000002'$$, 'open_internships_not_enabled', 'I1f start with cohorts: open internships disabled');
COMMIT;

-- dept manager cannot create internships
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a2';
SELECT app.expect_error($$UPDATE app.internships SET title='x' WHERE id='91000000-0000-0000-0000-000000000001'$$, 'row-level security', 'I1g dept manager cannot edit internships');
COMMIT;

-- ---------- I2: isolation + public list ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.internship_programs) THEN RAISE EXCEPTION 'I2 FAIL programs visible to candidates before launch'; END IF;
  IF app.internships_launched() THEN RAISE EXCEPTION 'I2 FAIL launched by default'; END IF;
  RAISE NOTICE 'PASS I2a0 before launch: no cohort is visible to candidates/public (API returns 404 not_launched)';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-0000000000b2'; SET LOCAL app.user_id='b1000000-0000-0000-0000-0000000000b1';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.internships) OR EXISTS (SELECT 1 FROM app.internship_outcomes) THEN RAISE EXCEPTION 'I2 FAIL internship leak'; END IF;
  RAISE NOTICE 'PASS I2a internships isolated between companies';
END $$;
COMMIT;
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.public_internship_list()) THEN RAISE EXCEPTION 'I2 FAIL shown before launch flag'; END IF;
  RAISE NOTICE 'PASS I2b nothing public before the launch flag';
END $$;
COMMIT;
RESET ROLE;
UPDATE app.platform_settings SET value = 'true' WHERE key = 'internships_public_enabled';
SET ROLE tester;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.public_internship_list()) THEN RAISE EXCEPTION 'I2 FAIL program shown with 1 company (min 2)'; END IF;
  RAISE NOTICE 'PASS I2c a cohort is not public until enough real companies are published';
END $$;
RESET ROLE;
UPDATE app.platform_settings SET value = '1' WHERE key = 'program_min_published_to_show';
SET ROLE tester;
DO $$ BEGIN
  IF (SELECT count(*) FROM app.public_internship_list()) <> 1 THEN RAISE EXCEPTION 'I2 FAIL public list should show 1 published'; END IF;
  IF (SELECT seats_left FROM app.public_internship_list()) <> 2 THEN RAISE EXCEPTION 'I2 FAIL seats'; END IF;
  IF (SELECT stipend_total FROM app.public_internship_list()) <> 4000 + round(4000 * 26 / 30.0, 2) THEN RAISE EXCEPTION 'I2 FAIL total stipend'; END IF;
  IF (SELECT stipend_basis FROM app.public_internship_list()) <> 'net' THEN RAISE EXCEPTION 'I2 FAIL net'; END IF;
  RAISE NOTICE 'PASS I2d public list shows published only, with net stipend and total for the whole internship';
END $$;

-- ---------- I3: applying ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c3';
SELECT app.expect_error($$INSERT INTO app.internship_applications(internship_id,company_id,candidate_id,motivation)
  VALUES ('91000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000c3','x')$$, 'consent_required', 'I3a apply needs processing consent');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
INSERT INTO internship_applications(id,internship_id,company_id,candidate_id,motivation,entry_task_answer,entry_task_submitted_at)
VALUES ('92000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-0000000000b2','c0000000-0000-0000-0000-0000000000c1','بحب المحتوى','3 أفكار',now());
DO $$ BEGIN
  IF (SELECT company_id FROM app.internship_applications WHERE id='92000000-0000-0000-0000-000000000001') <> 'a0000000-0000-0000-0000-0000000000a1' THEN
    RAISE EXCEPTION 'I3 FAIL company_id not synced from internship'; END IF;
  RAISE NOTICE 'PASS I3b candidate applies; company comes from the internship, not the client';
END $$;
SELECT app.expect_error($$UPDATE app.internship_applications SET status='accepted' WHERE id='92000000-0000-0000-0000-000000000001'$$, 'use_accept_intern', 'I3c candidate cannot self-accept');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c2';
INSERT INTO internship_applications(id,internship_id,company_id,candidate_id) VALUES ('92000000-0000-0000-0000-000000000002','91000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000c2');
DO $$ BEGIN
  IF (SELECT count(*) FROM app.internship_applications) <> 1 THEN RAISE EXCEPTION 'I3 FAIL candidate sees others'' applications'; END IF;
  RAISE NOTICE 'PASS I3d candidate sees only own internship applications';
END $$;
COMMIT;

-- ---------- I4: accept → placement, stipend schedule, mentor reviews ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a2';
SELECT app.expect_error($$SELECT app.accept_intern('92000000-0000-0000-0000-000000000001')$$, 'application_not_found', 'I4a dept manager cannot accept interns');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a1';
INSERT INTO public.t_ids VALUES ('p1', app.accept_intern('92000000-0000-0000-0000-000000000001'));
DO $$ DECLARE p uuid := (SELECT v FROM public.t_ids WHERE k='p1'); BEGIN
  IF (SELECT status FROM app.internship_placements WHERE id=p) <> 'pending_terms' THEN RAISE EXCEPTION 'I4 FAIL status'; END IF;
  IF (SELECT count(*) FROM app.stipend_payments WHERE placement_id=p) <> 2 THEN RAISE EXCEPTION 'I4 FAIL 8 weeks → 2 stipend periods'; END IF;
  IF (SELECT max(due_on) FROM app.stipend_payments WHERE placement_id=p) > (SELECT ends_on FROM app.internship_placements WHERE id=p) THEN RAISE EXCEPTION 'I4 FAIL payment after end'; END IF;
  IF (SELECT array_agg(week_no ORDER BY week_no) FROM app.mentor_reviews WHERE placement_id=p) <> '{2,4,6,8}' THEN RAISE EXCEPTION 'I4 FAIL biweekly reviews'; END IF;
  RAISE NOTICE 'PASS I4b accept → placement awaiting intern terms, stipends + biweekly mentor reviews scheduled';
END $$;
COMMIT;
-- intern accepts terms
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c2';
SELECT app.expect_error($$SELECT app.intern_accept_terms((SELECT v FROM public.t_ids WHERE k='p1'))$$, 'placement_not_found', 'I4c another candidate cannot accept the terms');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
SELECT app.intern_accept_terms((SELECT v FROM public.t_ids WHERE k='p1'));
DO $$ BEGIN
  IF (SELECT status FROM app.internship_placements WHERE id=(SELECT v FROM public.t_ids WHERE k='p1')) <> 'active' THEN RAISE EXCEPTION 'I4 FAIL active'; END IF;
  RAISE NOTICE 'PASS I4d intern sees stipend/schedule and accepts → active';
END $$;
COMMIT;

-- ---------- I5: mentor scope ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a3';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.internship_placements) OR EXISTS (SELECT 1 FROM app.mentor_reviews) THEN RAISE EXCEPTION 'I5 FAIL non-mentor manager sees intern'; END IF;
  RAISE NOTICE 'PASS I5a a manager who is not the mentor sees no placement';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a2';
UPDATE mentor_reviews SET rating='on_track', note='بداية كويسة في البحث', reviewer_id='a1000000-0000-0000-0000-0000000000a2', submitted_at=now()
 WHERE placement_id=(SELECT v FROM public.t_ids WHERE k='p1') AND week_no=2;
SELECT app.expect_error($$UPDATE app.mentor_reviews SET rating='on_track', note='signed as someone else', reviewer_id='a1000000-0000-0000-0000-0000000000a1', submitted_at=now() WHERE week_no=4$$,
  'row-level security', 'I5b mentor review cannot be signed in someone else''s name');
DO $$ BEGIN RAISE NOTICE 'PASS I5c mentor writes biweekly review'; END $$;
COMMIT;

-- ---------- I6: deliverables ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c2';
SELECT app.expect_error($$SELECT app.intern_submit_deliverable((SELECT v FROM public.t_ids WHERE k='p1'),'x','y')$$, 'placement_not_found', 'I6a other candidate cannot submit deliverables');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
INSERT INTO public.t_ids VALUES ('d1', app.intern_submit_deliverable((SELECT v FROM public.t_ids WHERE k='p1'), 'Content Calendar — شهر', 'https://example.com/cal',
  (SELECT id FROM app.internship_outcomes WHERE title='Content Calendar'), 'training'));
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a2';
UPDATE internship_deliverables SET accepted=true, mentor_feedback='تقسيم الأعمدة ممتاز', reviewed_by='a1000000-0000-0000-0000-0000000000a2', reviewed_at=now(), portfolio_allowed=true
 WHERE id=(SELECT v FROM public.t_ids WHERE k='d1');
DO $$ BEGIN RAISE NOTICE 'PASS I6b intern submits against the plan; mentor accepts and allows portfolio'; END $$;
COMMIT;

-- ---------- I7: stipend accountability + hold ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a1';
SELECT app.company_mark_stipend_paid((SELECT id FROM app.stipend_payments WHERE period_no=1), 'proofs/transfer-1.png');
SELECT app.expect_error($$UPDATE app.stipend_payments SET status='confirmed'$$, 'permission denied', 'I7a company cannot confirm on the intern''s behalf');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
SELECT app.intern_confirm_stipend((SELECT id FROM app.stipend_payments WHERE period_no=1), true);
SELECT app.expect_error($$SELECT app.intern_confirm_stipend((SELECT id FROM app.stipend_payments WHERE period_no=2), false, 'لسه')$$, 'payment_not_due_yet', 'I7b cannot dispute before the due date');
COMMIT;
RESET ROLE;
UPDATE app.stipend_payments SET due_on = current_date - 3 WHERE period_no = 2;   -- simulate time passing
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
SELECT app.intern_confirm_stipend((SELECT id FROM app.stipend_payments WHERE period_no=2), false, 'المكافأة ماوصلتش');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a1';
DO $$ BEGIN
  IF (SELECT status FROM app.stipend_payments WHERE period_no=1) <> 'confirmed' THEN RAISE EXCEPTION 'I7 FAIL period 1 confirmed'; END IF;
  IF app.company_on_internship_hold('a0000000-0000-0000-0000-0000000000a1') THEN RAISE EXCEPTION 'I7 FAIL unverified report must not block'; END IF;
  IF (SELECT status FROM app.company_internship_holds) <> 'under_review' THEN RAISE EXCEPTION 'I7 FAIL report status'; END IF;
  RAISE NOTICE 'PASS I7c intern confirms receipt; a report goes under review and blocks nothing yet';
END $$;
SELECT app.expect_error($$SELECT app.admin_decide_internship_report((SELECT id FROM app.company_internship_holds LIMIT 1), true, 'xxxxxxxxxxxx')$$, 'admin_only', 'I7c2 company cannot decide its own report');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.admin_decide_internship_report((SELECT id FROM app.company_internship_holds LIMIT 1), true, 'قصير')$$, 'company_internship_holds_check', 'I7c3 a decision needs a written reason');
SELECT app.admin_decide_internship_report((SELECT id FROM app.company_internship_holds LIMIT 1), true, 'الشركة ماقدمتش إثبات تحويل خلال 3 أيام');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a1';
SELECT app.expect_error($$UPDATE app.internships SET status='closed' WHERE id='91000000-0000-0000-0000-000000000002'; UPDATE app.internships SET status='published' WHERE id='91000000-0000-0000-0000-000000000002'$$,
  'company_internships_on_hold', 'I7d company on hold cannot publish new internships');
SELECT app.expect_error($$SELECT app.admin_lift_internship_hold((SELECT id FROM app.company_internship_holds LIMIT 1), 'x')$$, 'admin_only', 'I7e company cannot lift its own hold');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='admin'; SET LOCAL app.user_id='ad000000-0000-0000-0000-000000000001';
SELECT app.admin_lift_internship_hold((SELECT id FROM app.company_internship_holds LIMIT 1), 'الشركة دفعت، والمتدرب أكد');
DO $$ BEGIN
  IF app.company_on_internship_hold('a0000000-0000-0000-0000-0000000000a1') THEN RAISE EXCEPTION 'I7 FAIL lift'; END IF;
  IF (SELECT interns FROM app.admin_internship_company_signals() WHERE company_id='a0000000-0000-0000-0000-0000000000a1') <> 1 THEN RAISE EXCEPTION 'I7 FAIL signals'; END IF;
  RAISE NOTICE 'PASS I7f admin reviews and lifts the hold; signals are aggregated';
END $$;
COMMIT;

-- ---------- I8: intern feedback privacy ----------
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
SELECT app.intern_submit_feedback((SELECT v FROM public.t_ids WHERE k='p1'), 5, 'partly', 4, 5, 'اتعلمت كتير');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a1';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.intern_feedback) THEN RAISE EXCEPTION 'I8 FAIL company reads individual feedback'; END IF;
  IF EXISTS (SELECT 1 FROM app.my_internship_feedback_summary()) THEN RAISE EXCEPTION 'I8 FAIL summary shown under 3 responses'; END IF;
  RAISE NOTICE 'PASS I8 individual feedback hidden; no summary under 3 responses';
END $$;
COMMIT;

-- ---------- I9: completion → verified evidence ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a3';
SELECT app.expect_error($$SELECT app.complete_placement((SELECT v FROM public.t_ids WHERE k='p1'), 'recommendation', 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')$$, 'placement_not_found', 'I9a non-mentor manager cannot complete');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a2';
SELECT app.expect_error($$SELECT app.complete_placement((SELECT v FROM public.t_ids WHERE k='p1'), 'recommendation', 'short')$$, 'internship_placements_check', 'I9b recommendation must be substantive');
SELECT app.complete_placement((SELECT v FROM public.t_ids WHERE k='p1'), 'recommendation', 'التزام عالي، وخطة المحتوى بتاعتها كانت أحسن حاجة في الدفعة');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
DO $$ BEGIN
  IF (SELECT count(*) FROM app.profile_facts WHERE source='internship' AND status='verified') <> 2 THEN RAISE EXCEPTION 'I9 FAIL evidence facts'; END IF;
  RAISE NOTICE 'PASS I9c completion adds verified internship + portfolio evidence to the profile';
END $$;
COMMIT;

-- ---------- I10: repeat rule ----------
RESET ROLE;
UPDATE app.internships SET status='closed' WHERE id='91000000-0000-0000-0000-000000000001';
INSERT INTO app.internships(id,company_id,program_id,category,title,description,workplace,hours_per_week,starts_on,weeks,seats,stipend_monthly,stipend_method,mentor_staff_id,mentor_hours_per_week,mentor_background,entry_task,entry_task_minutes,created_by,company_commitment_at)
VALUES ('91000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-0000000000a1','90000000-0000-0000-0000-000000000002','content','دفعة 2','...','hybrid',25,current_date+120,8,2,4500,'instapay','a1000000-0000-0000-0000-0000000000a2',3,'5 years running content for FMCG brands','t',30,'a1000000-0000-0000-0000-0000000000a1',now());
INSERT INTO app.internship_outcomes(internship_id,company_id,week_from,week_to,title,deliverable)
SELECT '91000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-0000000000a1',g,g,'o'||g,'deliverable number '||g FROM generate_series(1,3) g;
UPDATE app.internships SET status='published' WHERE id='91000000-0000-0000-0000-000000000003';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-0000000000c1';
INSERT INTO internship_applications(id,internship_id,company_id,candidate_id) VALUES ('92000000-0000-0000-0000-000000000003','91000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000c1');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-0000000000a1'; SET LOCAL app.user_id='a1000000-0000-0000-0000-0000000000a1';
SELECT app.expect_error($$SELECT app.accept_intern('92000000-0000-0000-0000-000000000003')$$, 'repeat_internship_needs_admin_exception', 'I10 same company + same field again needs an admin exception (not a blanket ban)');
COMMIT;

-- ---------- I11: no PUBLIC execute ----------
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.routine_privileges WHERE routine_schema='app' AND grantee='PUBLIC') THEN
    RAISE EXCEPTION 'I11 FAIL PUBLIC execute'; END IF;
  RAISE NOTICE 'PASS I11 no app function executable by PUBLIC';
END $$;

RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL INTERNSHIP TESTS PASSED'; END $$;
