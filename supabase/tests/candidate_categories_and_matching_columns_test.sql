-- =====================================================================
-- Phase 2, migration 010: candidate categories (C4), job experience and filter columns (C6, C7), requirement origin (C6).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/candidate_categories_and_matching_columns_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test (DEVELOPER-HANDOFF section 4):
--   C4  two main categories, changeable once per 30 days; one exploration category for 14 days that uses the same weekly quota;
--       afterwards the candidate returns to the main two or lets the exploration category replace one of them.
--   C6  experience is a warning for the company, never a lock: jobs get experience_min_months, experience_max_months and
--       match_threshold; requirements get origin and is_uncertain.
--   C7  the company can change match_threshold after publishing, in both directions (it is a filter, not a lock).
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
INSERT INTO companies(id,name,status,verification) VALUES
 ('a0000000-0000-0000-0000-000000000001','Company A','active','verified'),
 ('b0000000-0000-0000-0000-000000000002','Company B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES
 ('c0000000-0000-0000-0000-000000000001','Cat Cand 1','+201200000001',now()),
 ('c0000000-0000-0000-0000-000000000002','Cat Cand 2','+201200000002',now());
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,show_salary,status,published_at,created_by)
VALUES ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','m-job-1','social_media','M1','...','Cairo','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,8000,12000,'net',true,'published',now(),'a1000000-0000-0000-0000-000000000001');
INSERT INTO job_requirements(id,job_id,company_id,kind,text) VALUES
 ('a3000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','must','Plain requirement');

-- ============ Part CAT: the two main categories (C4) ============
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
INSERT INTO app.candidate_preferred_categories(candidate_id, category, position)
VALUES ('c0000000-0000-0000-0000-000000000001','social_media',1), ('c0000000-0000-0000-0000-000000000001','content',2);
DO $$ DECLARE s record; BEGIN
  SELECT * INTO s FROM app.my_category_state();
  IF s.categories_changed_at IS NULL THEN RAISE EXCEPTION 'CAT1 FAIL no change date recorded'; END IF;
  IF s.can_change_at <= now() + interval '29 days' THEN RAISE EXCEPTION 'CAT1 FAIL next change is not about 30 days away: %', s.can_change_at; END IF;
  RAISE NOTICE 'PASS CAT1 setting the two main categories records the date, next change in 30 days';
END $$;
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.candidate_preferred_categories SET category='design' WHERE candidate_id='c0000000-0000-0000-0000-000000000001' AND position=2$$,
  'category_change_locked', 'CAT2 changing a main category inside 30 days is refused');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$DELETE FROM app.candidate_preferred_categories WHERE candidate_id='c0000000-0000-0000-0000-000000000001' AND position=2$$,
  'category_change_locked', 'CAT2b removing a main category inside 30 days is refused');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.set_main_categories('design','content')$$, 'category_change_locked', 'CAT2c replacing both categories inside 30 days is refused');
COMMIT;

-- 31 days later both can be replaced with set_main_categories
RESET ROLE;
UPDATE candidate_category_state SET categories_changed_at = now() - interval '31 days' WHERE candidate_id='c0000000-0000-0000-0000-000000000001';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.set_main_categories('design','design')$$, 'categories_must_differ', 'CAT3a the two main categories must differ');
SELECT app.set_main_categories('design','performance_marketing');
DO $$ BEGIN
  IF (SELECT array_agg(category::text ORDER BY position) FROM app.candidate_preferred_categories WHERE candidate_id='c0000000-0000-0000-0000-000000000001') <> ARRAY['design','performance_marketing'] THEN
    RAISE EXCEPTION 'CAT3 FAIL categories not replaced'; END IF;
  IF (SELECT can_change_at FROM app.my_category_state()) <= now() + interval '29 days' THEN RAISE EXCEPTION 'CAT3 FAIL the 30 days did not restart'; END IF;
  RAISE NOTICE 'PASS CAT3 after 31 days both categories can be replaced together, and the 30 days restart';
END $$;
COMMIT;

-- a candidate sees only their own state
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.candidate_category_state) THEN RAISE EXCEPTION 'CAT4 FAIL candidate 2 can see another state row'; END IF;
  IF (SELECT categories_changed_at FROM app.my_category_state()) IS NOT NULL THEN RAISE EXCEPTION 'CAT4 FAIL candidate 2 has a date'; END IF;
  RAISE NOTICE 'PASS CAT4 state is private to its candidate; a new candidate has no change date';
END $$;
SELECT app.expect_error($$UPDATE app.candidate_category_state SET categories_changed_at = NULL$$, 'permission denied', 'CAT5 the lock date cannot be written directly');
COMMIT;

-- the 30 days never block erasing a person: deleting a candidate inside the window works
RESET ROLE;
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('c0000000-0000-0000-0000-000000000003','Erase Me','+201200000003',now());
INSERT INTO candidate_preferred_categories(candidate_id, category, position) VALUES ('c0000000-0000-0000-0000-000000000003','design',1),('c0000000-0000-0000-0000-000000000003','content',2);
DELETE FROM candidates WHERE id='c0000000-0000-0000-0000-000000000003';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM candidate_category_state WHERE candidate_id='c0000000-0000-0000-0000-000000000003')
     OR EXISTS (SELECT 1 FROM candidate_preferred_categories WHERE candidate_id='c0000000-0000-0000-0000-000000000003') THEN RAISE EXCEPTION 'CAT6 FAIL data left after erasure'; END IF;
  RAISE NOTICE 'PASS CAT6 deleting a candidate inside the 30-day window works and leaves nothing behind';
END $$;
SET ROLE tester;

-- ============ Part EXP: the exploration category (C4) ============
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.start_exploration('design')$$, 'exploration_category_is_main', 'EXP1 the exploration category must differ from the main two');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
DO $$ DECLARE ends timestamptz; s record; BEGIN
  ends := app.start_exploration('content');
  IF ends < now() + interval '13 days 23 hours' OR ends > now() + interval '14 days 1 hour' THEN RAISE EXCEPTION 'EXP2 FAIL ends_at is not 14 days away: %', ends; END IF;
  SELECT * INTO s FROM app.my_category_state();
  IF s.exploration_category <> 'content' OR s.exploration_ends_at IS DISTINCT FROM ends THEN RAISE EXCEPTION 'EXP2 FAIL state does not show the exploration'; END IF;
  RAISE NOTICE 'PASS EXP2 exploration starts and lasts 14 days';
END $$;
SELECT app.expect_error($$SELECT app.start_exploration('ai_automation')$$, 'exploration_in_progress', 'EXP3 only one exploration at a time');
COMMIT;

BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.end_exploration(2::smallint)$$, 'exploration_not_finished', 'EXP4 an exploration cannot become main before its 14 days are over');
COMMIT;

-- returning early is always allowed and changes nothing in the main two
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.end_exploration(NULL);
DO $$ BEGIN
  IF (SELECT exploration_category FROM app.my_category_state()) IS NOT NULL THEN RAISE EXCEPTION 'EXP5 FAIL exploration not cleared'; END IF;
  IF (SELECT array_agg(category::text ORDER BY position) FROM app.candidate_preferred_categories WHERE candidate_id='c0000000-0000-0000-0000-000000000001') <> ARRAY['design','performance_marketing'] THEN
    RAISE EXCEPTION 'EXP5 FAIL main categories changed'; END IF;
  RAISE NOTICE 'PASS EXP5 returning from an exploration clears it and leaves the main two alone';
END $$;
COMMIT;

-- a finished exploration can replace one main category, but only when the 30-day change window is open
RESET ROLE;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.start_exploration('content');
COMMIT;
RESET ROLE;
UPDATE candidate_category_state SET exploration_started_at = now() - interval '15 days' WHERE candidate_id='c0000000-0000-0000-0000-000000000001';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.end_exploration(2::smallint)$$, 'category_change_locked', 'EXP6 promoting counts as a main-category change and respects the 30 days');
COMMIT;
RESET ROLE;
UPDATE candidate_category_state SET categories_changed_at = now() - interval '31 days' WHERE candidate_id='c0000000-0000-0000-0000-000000000001';
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.end_exploration(2::smallint);
DO $$ BEGIN
  IF (SELECT array_agg(category::text ORDER BY position) FROM app.candidate_preferred_categories WHERE candidate_id='c0000000-0000-0000-0000-000000000001') <> ARRAY['design','content'] THEN
    RAISE EXCEPTION 'EXP7 FAIL exploration did not replace position 2'; END IF;
  IF (SELECT exploration_category FROM app.my_category_state()) IS NOT NULL THEN RAISE EXCEPTION 'EXP7 FAIL exploration not cleared'; END IF;
  RAISE NOTICE 'PASS EXP7 after 14 days and with the window open the exploration replaces the chosen main category';
END $$;
SELECT app.expect_error($$SELECT app.end_exploration(NULL)$$, 'no_exploration', 'EXP8 ending an exploration that does not exist is an error');
COMMIT;

-- ============ Part JOB: experience and filter columns (C6, C7) ============
RESET ROLE;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
UPDATE app.jobs SET experience_min_months = 12, experience_max_months = 60, match_threshold = 70 WHERE id='a2000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT experience_min_months FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 12 THEN RAISE EXCEPTION 'JOB1 FAIL'; END IF;
  RAISE NOTICE 'PASS JOB1 a company sets minimum and maximum experience and a filter threshold on its job';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.jobs SET experience_max_months = 6 WHERE id='a2000000-0000-0000-0000-000000000001'$$, 'violates check constraint', 'JOB2 maximum experience below the minimum is refused');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$UPDATE app.jobs SET match_threshold = 101 WHERE id='a2000000-0000-0000-0000-000000000001'$$, 'violates check constraint', 'JOB3 a threshold above 100 is refused');
SELECT app.expect_error($$UPDATE app.jobs SET experience_min_months = -1 WHERE id='a2000000-0000-0000-0000-000000000001'$$, 'violates check constraint', 'JOB3b negative experience is refused');
COMMIT;
-- C7: after publishing the company moves the threshold up and down
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT status FROM app.jobs WHERE id='a2000000-0000-0000-0000-000000000001') <> 'published' THEN RAISE EXCEPTION 'JOB4 FAIL setup: job is not published'; END IF;
  UPDATE app.jobs SET match_threshold = 90 WHERE id='a2000000-0000-0000-0000-000000000001';
  UPDATE app.jobs SET match_threshold = 40 WHERE id='a2000000-0000-0000-0000-000000000001';
  UPDATE app.jobs SET match_threshold = NULL WHERE id='a2000000-0000-0000-0000-000000000001';
  RAISE NOTICE 'PASS JOB4 the threshold of a published job changes in both directions and can be cleared';
END $$;
COMMIT;
-- another company cannot touch it
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
DO $$ DECLARE n int; BEGIN
  UPDATE app.jobs SET match_threshold = 10 WHERE id='a2000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'JOB5 FAIL company B updated company A job'; END IF;
  RAISE NOTICE 'PASS JOB5 another company cannot change the threshold';
END $$;
COMMIT;

-- requirement origin and uncertainty
RESET ROLE;
DO $$ BEGIN
  IF (SELECT origin FROM job_requirements WHERE id='a3000000-0000-0000-0000-000000000001') <> 'company' THEN RAISE EXCEPTION 'REQ1 FAIL default origin'; END IF;
  IF (SELECT is_uncertain FROM job_requirements WHERE id='a3000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'REQ1 FAIL default is_uncertain'; END IF;
  RAISE NOTICE 'PASS REQ1 a requirement defaults to origin company and not uncertain';
END $$;
SELECT app.expect_error($$UPDATE job_requirements SET origin = 'robot' WHERE id='a3000000-0000-0000-0000-000000000001'$$, 'violates check constraint', 'REQ2 unknown origin is refused');
UPDATE job_requirements SET origin = 'extracted', is_uncertain = true WHERE id='a3000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF NOT (SELECT is_uncertain FROM job_requirements WHERE id='a3000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'REQ3 FAIL'; END IF;
  RAISE NOTICE 'PASS REQ3 a requirement can be marked extracted and uncertain';
END $$;
