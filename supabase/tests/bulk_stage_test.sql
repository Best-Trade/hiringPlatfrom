-- =====================================================================
-- Phase 3, migration 022: bulk stage moves with undo (docs/phase-3/BATCH-5-BULK-MOVES.md).
-- Run after every migration:  psql -v ON_ERROR_STOP=1 -f tests/bulk_stage_test.sql
-- Any failure stops the file with an EXCEPTION; every success prints PASS.
-- Rules under test:
--   * only owner or recruiter; 1 to 100 distinct applications of their own company
--   * each application follows the single-move rules (migration 020); one bad application fails alone, with its reason
--   * a rejection needs a reason from the fixed list for the whole batch (T5)
--   * undo within 30 seconds, once, by the same company; it puts back only what is still where the batch left it
--   * every move and every undo writes history and audit
-- =====================================================================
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
UPDATE company_subscriptions SET plan_code = 'pro';
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Owner A','oa@a.test','company_owner'),
 ('a1000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Manager A','ma@a.test','dept_manager'),
 ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','Owner B','ob@b.test','company_owner');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','bs-a1','sales','Sales','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'a1000000-0000-0000-0000-000000000001'),
 ('b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','bs-b1','sales','Sales B','...','Cairo','full_time','onsite','{0,1,2,3,4}',8000,12000,'net','published',now(),'b1000000-0000-0000-0000-000000000001');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at)
SELECT ('c0000000-0000-0000-0000-00000000000' || n)::uuid, 'Cand ' || n, '+20180000000' || n, now() FROM generate_series(1,6) n;
INSERT INTO consent_texts(purpose,version,body_ar,published_at) VALUES ('application_processing','v1','نص', now() - interval '1 day');
INSERT INTO consents(candidate_id,purpose,text_version) SELECT id, 'application_processing', 'v1' FROM candidates;
INSERT INTO applications(id,candidate_id,job_id,company_id,method,status,application_source,submitted_at) VALUES
 ('a4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','under_review','direct',now()),
 ('a4000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','withdrawn','direct',now()),
 ('a4000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-000000000004','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('a4000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-000000000005','a2000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','cv','submitted','direct',now()),
 ('b4000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000006','b2000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','cv','submitted','direct',now());

SET ROLE tester;

-- ---------- who may move, and what ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000001']::uuid[], 'under_review')$$, 'forbidden', 'BS1 a department manager does not move');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='candidate'; SET LOCAL app.candidate_id='c0000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000001']::uuid[], 'under_review')$$, 'forbidden', 'BS1b a candidate does not move');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY[]::uuid[], 'under_review')$$, 'bulk_size_invalid', 'BS2 an empty batch is refused');
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY(SELECT gen_random_uuid() FROM generate_series(1,101)), 'under_review')$$, 'bulk_size_invalid', 'BS2b more than 100 is refused');
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000001','a4000000-0000-0000-0000-000000000001']::uuid[], 'under_review')$$, 'bulk_size_invalid', 'BS2c a repeated id is refused');
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000001']::uuid[], 'rejected')$$, 'reason_required', 'BS3 a bulk rejection needs a reason (T5)');
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000001']::uuid[], 'rejected', 'bored')$$, 'invalid_reason', 'BS3b the reason comes from the fixed list');
SELECT app.expect_error($$SELECT app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000001']::uuid[], 'hired')$$, 'stage_change_not_allowed', 'BS3c bulk moves go only to under_review, shortlisted or rejected');
COMMIT;

-- ---------- a mixed batch: each application stands alone ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ DECLARE r jsonb; m jsonb; BEGIN
  r := app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000001','a4000000-0000-0000-0000-000000000002',
                                   'a4000000-0000-0000-0000-000000000003','b4000000-0000-0000-0000-000000000001',
                                   'a4000000-0000-0000-0000-000000000004']::uuid[], 'rejected', 'stronger_candidates', 'Batch note');
  CREATE TEMP TABLE bs_op ON COMMIT DROP AS SELECT (r->>'operation_id')::uuid AS id;
  SELECT jsonb_object_agg(x->>'application_id', x->>'outcome' || coalesce(':' || (x->>'reason'), '')) INTO m FROM jsonb_array_elements(r->'results') x;
  IF m->>'a4000000-0000-0000-0000-000000000001' <> 'moved' OR m->>'a4000000-0000-0000-0000-000000000002' <> 'moved'
     OR m->>'a4000000-0000-0000-0000-000000000004' <> 'moved' THEN RAISE EXCEPTION 'BS4 FAIL %', r; END IF;
  RAISE NOTICE 'PASS BS4 the allowed applications move';
  IF m->>'a4000000-0000-0000-0000-000000000003' <> 'refused:stage_change_not_allowed' THEN RAISE EXCEPTION 'BS5 FAIL %', m; END IF;
  RAISE NOTICE 'PASS BS5 an application that cannot move fails alone, with its reason';
  IF m->>'b4000000-0000-0000-0000-000000000001' <> 'refused:application_not_found' THEN RAISE EXCEPTION 'BS6 FAIL %', m; END IF;
  RAISE NOTICE 'PASS BS6 another company''s application is not found and not touched';
  IF (r->>'moved')::int <> 3 OR (r->>'undo_expires_at')::timestamptz NOT BETWEEN now() + interval '29 seconds' AND now() + interval '31 seconds' THEN
    RAISE EXCEPTION 'BS7 FAIL %', r; END IF;
  RAISE NOTICE 'PASS BS7 the answer counts the moves and gives 30 seconds to undo';
END $$;
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM applications WHERE id = 'b4000000-0000-0000-0000-000000000001') <> 'submitted' THEN RAISE EXCEPTION 'BS6b FAIL'; END IF;
  IF (SELECT count(*) FROM application_status_history WHERE to_status = 'rejected' AND reason_code = 'stronger_candidates' AND note = 'Batch note') <> 3 THEN
    RAISE EXCEPTION 'BS8 FAIL history'; END IF;
  IF (SELECT count(*) FROM audit_log WHERE action = 'application.stage') <> 3 OR (SELECT count(*) FROM audit_log WHERE action = 'application.bulk_stage') <> 1 THEN
    RAISE EXCEPTION 'BS8 FAIL audit'; END IF;
  RAISE NOTICE 'PASS BS8 each move writes history and audit, and the batch writes one audit row';
END $$;
-- someone moves application 4 again before the undo
UPDATE applications SET status = 'submitted' WHERE id = 'a4000000-0000-0000-0000-000000000004';
UPDATE applications SET status = 'rejected' WHERE id = 'a4000000-0000-0000-0000-000000000004';
UPDATE applications SET status = 'shortlisted' WHERE id = 'a4000000-0000-0000-0000-000000000004';
SET ROLE tester;

-- ---------- undo ----------
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='b0000000-0000-0000-0000-000000000002'; SET LOCAL app.user_id='b1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.undo_bulk_stage((SELECT id FROM app.bulk_stage_operations LIMIT 1))$$, 'bulk_operation_not_found', 'BS9 another company cannot undo (it cannot even see the batch)');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM app.bulk_stage_operations) OR EXISTS (SELECT 1 FROM app.bulk_stage_items) THEN RAISE EXCEPTION 'BS9b FAIL'; END IF;
  RAISE NOTICE 'PASS BS9b company B sees none of A''s batches';
END $$;
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000003';
SELECT app.expect_error($$SELECT app.undo_bulk_stage((SELECT id FROM app.bulk_stage_operations LIMIT 1))$$, 'forbidden', 'BS10 a department manager cannot undo');
COMMIT;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
DO $$ DECLARE r jsonb; m jsonb; BEGIN
  r := app.undo_bulk_stage((SELECT id FROM app.bulk_stage_operations LIMIT 1));
  SELECT jsonb_object_agg(x->>'application_id', x->>'outcome') INTO m FROM jsonb_array_elements(r->'results') x;
  IF m->>'a4000000-0000-0000-0000-000000000001' <> 'restored' OR m->>'a4000000-0000-0000-0000-000000000002' <> 'restored' THEN RAISE EXCEPTION 'BS11 FAIL %', r; END IF;
  IF (SELECT status FROM app.applications WHERE id = 'a4000000-0000-0000-0000-000000000001') <> 'submitted'
     OR (SELECT status FROM app.applications WHERE id = 'a4000000-0000-0000-0000-000000000002') <> 'under_review' THEN RAISE EXCEPTION 'BS11 FAIL status'; END IF;
  RAISE NOTICE 'PASS BS11 undo puts each moved application back where it was';
  IF m->>'a4000000-0000-0000-0000-000000000004' <> 'skipped' OR (SELECT status FROM app.applications WHERE id = 'a4000000-0000-0000-0000-000000000004') <> 'shortlisted' THEN
    RAISE EXCEPTION 'BS12 FAIL %', m; END IF;
  RAISE NOTICE 'PASS BS12 an application moved again since the batch is left alone';
  IF m ? 'a4000000-0000-0000-0000-000000000003' THEN RAISE EXCEPTION 'BS12b FAIL %', m; END IF;
  RAISE NOTICE 'PASS BS12b refused applications are not part of the undo';
END $$;
SELECT app.expect_error($$SELECT app.undo_bulk_stage((SELECT id FROM app.bulk_stage_operations LIMIT 1))$$, 'already_undone', 'BS13 a batch is undone once');
COMMIT;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM application_status_history WHERE from_status = 'rejected' AND changed_by_kind = 'staff' AND note = 'undo') <> 2 THEN RAISE EXCEPTION 'BS14 FAIL history'; END IF;
  IF (SELECT count(*) FROM audit_log WHERE action = 'application.bulk_stage_undo') <> 1 THEN RAISE EXCEPTION 'BS14 FAIL audit'; END IF;
  RAISE NOTICE 'PASS BS14 the undo writes history for each application and one audit row';
END $$;

-- ---------- the 30 seconds ----------
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.bulk_change_stage(ARRAY['a4000000-0000-0000-0000-000000000005']::uuid[], 'shortlisted');
COMMIT;
RESET ROLE;
UPDATE bulk_stage_operations SET undo_expires_at = now() - interval '1 second' WHERE undone_at IS NULL;
SET ROLE tester;
BEGIN;
SET LOCAL app.actor_kind='staff'; SET LOCAL app.company_id='a0000000-0000-0000-0000-000000000001'; SET LOCAL app.user_id='a1000000-0000-0000-0000-000000000001';
SELECT app.expect_error($$SELECT app.undo_bulk_stage((SELECT id FROM app.bulk_stage_operations WHERE undone_at IS NULL))$$, 'undo_expired', 'BS15 after 30 seconds there is no undo');
SELECT app.expect_error($$INSERT INTO app.bulk_stage_operations(company_id, created_by, to_status) VALUES ('a0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'rejected')$$,
  'permission denied', 'BS16 nobody writes the batch tables directly');
COMMIT;
RESET ROLE;
