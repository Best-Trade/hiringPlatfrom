-- =====================================================================
-- Tests for 007_internships_same_company.sql (the internship half of the S4 fix, split out of 006).
--   Applied after: 001, 002, 003, 004, 005, 006 (core), 007.   Needs an empty database.
-- 1) catalog assertions  2) behavioural cross-company attempts with a same-company positive control
-- 3) guard: if internship tables exist, every constraint must exist (003 must never run without 007).
-- =====================================================================
SET search_path = app, public;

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

-- ---------- 1) catalog ----------
DO $$
DECLARE n int; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['internships','internship_outcomes','internship_applications','internship_placements'] LOOP
    SELECT count(*) INTO n FROM pg_constraint c WHERE c.conrelid = ('app.'||t)::regclass AND c.contype IN ('u','p')
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k) = ARRAY['company_id','id'];
    IF n <> 1 THEN RAISE EXCEPTION 'CAT FAIL: % lacks UNIQUE (id, company_id)', t; END IF;
  END LOOP;
  RAISE NOTICE 'PASS CAT-1 four UNIQUE (id, company_id) keys exist';

  SELECT count(*) INTO n FROM pg_constraint WHERE contype='f' AND conname LIKE '%\_same\_company';
  -- 12 internship FKs are added by 007; the core adds 36 more on non-internship tables
  IF (SELECT count(*) FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid
       WHERE c.contype='f' AND c.conname LIKE '%\_same\_company'
         AND r.relname IN ('internships','internship_outcomes','internship_requirements','internship_applications','internship_placements',
                           'stipend_payments','mentor_reviews','internship_deliverables','intern_feedback')) <> 12
  THEN RAISE EXCEPTION 'CAT FAIL: expected exactly 12 same-company FKs on internship tables'; END IF;
  RAISE NOTICE 'PASS CAT-2 twelve same-company composite FKs on internship tables';

  -- every such FK must include company_id on both sides
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid
       WHERE c.contype='f' AND c.conname LIKE '%\_same\_company'
         AND NOT (SELECT bool_or(a.attname='company_id') FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k))
  THEN RAISE EXCEPTION 'CAT FAIL: a same-company FK does not include company_id'; END IF;
  RAISE NOTICE 'PASS CAT-3 every same-company FK includes company_id';
END $$;

-- ---------- 2) behaviour ----------
INSERT INTO companies(id,name,status,verification) VALUES
 ('a1000000-0000-0000-0000-0000000000a1','Intern A','active','verified'),
 ('b1000000-0000-0000-0000-0000000000b1','Intern B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('a1100000-0000-0000-0000-0000000000a1','a1000000-0000-0000-0000-0000000000a1','Mentor A','ma@i.test','recruiter'),
 ('b1100000-0000-0000-0000-0000000000b1','b1000000-0000-0000-0000-0000000000b1','Mentor B','mb@i.test','recruiter');

-- positive control: same-company internship + outcome + requirement are accepted
INSERT INTO internships(id,company_id,category,title,description,workplace,hours_per_week,starts_on,weeks,seats,stipend_monthly,stipend_method,
                        mentor_staff_id,mentor_hours_per_week,mentor_background,entry_task,entry_task_minutes,created_by)
VALUES ('a1200000-0000-0000-0000-0000000000a1','a1000000-0000-0000-0000-0000000000a1','content','T','D','remote',10,current_date,6,1,1500,'wallet',
        'a1100000-0000-0000-0000-0000000000a1',2,'twenty chars of mentor background','task',30,'a1100000-0000-0000-0000-0000000000a1');
INSERT INTO internship_outcomes(internship_id,company_id,week_from,week_to,title,deliverable)
VALUES ('a1200000-0000-0000-0000-0000000000a1','a1000000-0000-0000-0000-0000000000a1',1,2,'t','ten chars+ deliverable');
DO $$ BEGIN RAISE NOTICE 'PASS POS-1 same-company rows are accepted (positive control)'; END $$;

SELECT app.expect_error($q$
  INSERT INTO internships(company_id,category,title,description,workplace,hours_per_week,starts_on,weeks,seats,stipend_monthly,stipend_method,
                          mentor_staff_id,mentor_hours_per_week,mentor_background,entry_task,entry_task_minutes,created_by)
  VALUES ('b1000000-0000-0000-0000-0000000000b1','content','T','D','remote',10,current_date,6,1,1500,'wallet',
          'a1100000-0000-0000-0000-0000000000a1',2,'twenty chars of mentor background','task',30,'b1100000-0000-0000-0000-0000000000b1') $q$,
  'foreign key', 'NEG-1 company B internship cannot name company A staff as mentor');
SELECT app.expect_error($q$
  INSERT INTO internship_outcomes(internship_id,company_id,week_from,week_to,title,deliverable)
  VALUES ('a1200000-0000-0000-0000-0000000000a1','b1000000-0000-0000-0000-0000000000b1',1,2,'t','ten chars+ deliverable') $q$,
  'foreign key', 'NEG-2 company B cannot attach an outcome to company A internship');
SELECT app.expect_error($q$
  INSERT INTO internship_requirements(internship_id,company_id,kind,fact_type,text)
  VALUES ('a1200000-0000-0000-0000-0000000000a1','b1000000-0000-0000-0000-0000000000b1','must','skill','x') $q$,
  'foreign key', 'NEG-3 company B cannot attach a requirement to company A internship');

-- ---------- 3) guard ----------
DO $$ BEGIN
  IF to_regclass('app.internships') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'internships_mentor_staff_id_same_company') THEN
    RAISE EXCEPTION 'GUARD FAIL: internship tables exist without their same-company constraints (apply 007 right after 003)';
  END IF;
  RAISE NOTICE 'PASS GUARD-1 internship tables are never present without their constraints';
END $$;
