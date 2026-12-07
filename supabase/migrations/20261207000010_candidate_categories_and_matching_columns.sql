-- Phase 2, second reconciliation of the specifications with the database (PROJECT-AUDIT D-04, owner decisions C4, C6, C7).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/candidate_categories_and_matching_columns_test.sql.
--
-- C4  Candidate categories. Two main categories (table candidate_preferred_categories, already there) may be changed once per 30 days.
--     One exploration category lasts 14 days and uses the same weekly application quota (nothing to do: the quota is not per category).
--     After 14 days the candidate returns to the main two, or lets the exploration category replace one of them.
--     Assumption to confirm with the owner: replacing a main category by promotion counts as a change of the main categories, so it
--     respects the 30 days like any other change (the alternative would let people cycle categories without limit).
-- C6  Experience is a warning for the company, never a lock: jobs get experience_min_months, experience_max_months and match_threshold;
--     requirements get origin and is_uncertain. The warning and the apply-time question are built in Phase 3, not here.
-- C7  match_threshold is a filter default; the company changes it after publishing in both directions (no trigger blocks it).

-- ---------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------
INSERT INTO app.platform_settings(key, value) VALUES
  ('category_change_lock_days', '30'),
  ('exploration_days',          '14')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. Category state: when the main categories last changed, and the running exploration. Written only by the functions below.
-- ---------------------------------------------------------------------
CREATE TABLE app.candidate_category_state (
  candidate_id          uuid PRIMARY KEY REFERENCES app.candidates(id) ON DELETE CASCADE,
  categories_changed_at timestamptz,
  exploration_category  app.job_category,
  exploration_started_at timestamptz,
  CONSTRAINT exploration_both_or_neither CHECK ((exploration_category IS NULL) = (exploration_started_at IS NULL))
);
ALTER TABLE app.candidate_category_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.candidate_category_state FORCE ROW LEVEL SECURITY;
CREATE POLICY category_state_self ON app.candidate_category_state FOR SELECT
  USING (app.is_admin() OR candidate_id = app.current_candidate());
GRANT SELECT ON app.candidate_category_state TO app_user;

-- The 30-day rule lives in the database: a change (update or delete) of a main category is refused while the window is closed.
-- Filling an empty slot is never a change; the first fill starts the 30 days. Replacing both categories together goes through
-- app.set_main_categories (below), which opens the guard for its own statements only. When a candidate is being deleted (erasure,
-- cascade) the guard stays out of the way, so the 30 days can never block deleting a person's data.
CREATE FUNCTION app.category_change_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := coalesce(NEW.candidate_id, OLD.candidate_id); changed timestamptz;
BEGIN
  IF current_setting('app.category_bulk', true) = 'on' THEN RETURN coalesce(NEW, OLD); END IF;
  IF NOT EXISTS (SELECT 1 FROM app.candidates WHERE id = cid) THEN RETURN coalesce(NEW, OLD); END IF;
  SELECT categories_changed_at INTO changed FROM app.candidate_category_state WHERE candidate_id = cid;
  IF TG_OP IN ('UPDATE', 'DELETE') AND NOT app.is_admin() AND changed IS NOT NULL
     AND changed + make_interval(days => app.setting_int('category_change_lock_days', 30)) > now() THEN
    RAISE EXCEPTION 'category_change_locked';
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO app.candidate_category_state(candidate_id, categories_changed_at) VALUES (cid, now())
    ON CONFLICT (candidate_id) DO UPDATE SET categories_changed_at = coalesce(app.candidate_category_state.categories_changed_at, now());
  ELSE
    INSERT INTO app.candidate_category_state(candidate_id, categories_changed_at) VALUES (cid, now())
    ON CONFLICT (candidate_id) DO UPDATE SET categories_changed_at = now();
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER trg_category_change_guard BEFORE INSERT OR UPDATE OR DELETE ON app.candidate_preferred_categories
  FOR EACH ROW EXECUTE FUNCTION app.category_change_guard();

-- Sets both main categories at once (first time, or a change when the window is open). The only way to replace both together.
CREATE FUNCTION app.set_main_categories(p_first app.job_category, p_second app.job_category) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); changed timestamptz;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_first = p_second THEN RAISE EXCEPTION 'categories_must_differ'; END IF;
  SELECT categories_changed_at INTO changed FROM app.candidate_category_state WHERE candidate_id = cid;
  IF changed IS NOT NULL AND changed + make_interval(days => app.setting_int('category_change_lock_days', 30)) > now() THEN
    RAISE EXCEPTION 'category_change_locked';
  END IF;
  PERFORM set_config('app.category_bulk', 'on', true);
  DELETE FROM app.candidate_preferred_categories WHERE candidate_id = cid;
  INSERT INTO app.candidate_preferred_categories(candidate_id, category, position) VALUES (cid, p_first, 1), (cid, p_second, 2);
  PERFORM set_config('app.category_bulk', '', true);
  INSERT INTO app.candidate_category_state(candidate_id, categories_changed_at) VALUES (cid, now())
  ON CONFLICT (candidate_id) DO UPDATE SET categories_changed_at = now();
END $$;

-- ---------------------------------------------------------------------
-- 3. What the candidate sees, and the exploration actions
-- ---------------------------------------------------------------------
CREATE FUNCTION app.my_category_state()
RETURNS TABLE (categories_changed_at timestamptz, can_change_at timestamptz, exploration_category app.job_category,
               exploration_started_at timestamptz, exploration_ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT s.categories_changed_at,
         s.categories_changed_at + make_interval(days => app.setting_int('category_change_lock_days', 30)),
         s.exploration_category, s.exploration_started_at,
         s.exploration_started_at + make_interval(days => app.setting_int('exploration_days', 14))
  FROM (SELECT app.current_candidate() AS cid) me
  LEFT JOIN app.candidate_category_state s ON s.candidate_id = me.cid
  WHERE me.cid IS NOT NULL
$$;

-- Starts the exploration category. Returns when it ends.
CREATE FUNCTION app.start_exploration(p_category app.job_category) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); running app.job_category;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF EXISTS (SELECT 1 FROM app.candidate_preferred_categories WHERE candidate_id = cid AND category = p_category) THEN
    RAISE EXCEPTION 'exploration_category_is_main';
  END IF;
  SELECT exploration_category INTO running FROM app.candidate_category_state WHERE candidate_id = cid;
  IF running IS NOT NULL THEN RAISE EXCEPTION 'exploration_in_progress'; END IF;
  INSERT INTO app.candidate_category_state(candidate_id, exploration_category, exploration_started_at) VALUES (cid, p_category, now())
  ON CONFLICT (candidate_id) DO UPDATE SET exploration_category = excluded.exploration_category, exploration_started_at = excluded.exploration_started_at;
  RETURN now() + make_interval(days => app.setting_int('exploration_days', 14));
END $$;

-- Ends the exploration. NULL: go back to the main two (allowed at any time). 1 or 2: the exploration category replaces that main
-- category; only after the exploration period, and the 30-day rule applies (the trigger above raises category_change_locked).
CREATE FUNCTION app.end_exploration(p_promote_position smallint DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_candidate(); st app.candidate_category_state;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  SELECT * INTO st FROM app.candidate_category_state WHERE candidate_id = cid;
  IF st.exploration_category IS NULL THEN RAISE EXCEPTION 'no_exploration'; END IF;
  IF p_promote_position IS NOT NULL THEN
    IF p_promote_position NOT IN (1, 2) THEN RAISE EXCEPTION 'invalid_position'; END IF;
    IF st.exploration_started_at + make_interval(days => app.setting_int('exploration_days', 14)) > now() THEN
      RAISE EXCEPTION 'exploration_not_finished';
    END IF;
    UPDATE app.candidate_preferred_categories SET category = st.exploration_category
     WHERE candidate_id = cid AND position = p_promote_position;
    IF NOT FOUND THEN
      INSERT INTO app.candidate_preferred_categories(candidate_id, category, position) VALUES (cid, st.exploration_category, p_promote_position);
    END IF;
  END IF;
  UPDATE app.candidate_category_state SET exploration_category = NULL, exploration_started_at = NULL WHERE candidate_id = cid;
END $$;

REVOKE EXECUTE ON FUNCTION app.category_change_guard(), app.set_main_categories(app.job_category, app.job_category), app.my_category_state(),
  app.start_exploration(app.job_category), app.end_exploration(smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_main_categories(app.job_category, app.job_category), app.my_category_state(),
  app.start_exploration(app.job_category), app.end_exploration(smallint) TO app_user;

-- ---------------------------------------------------------------------
-- 4. Jobs: experience warning bounds and the company's filter default (C6, C7)
-- ---------------------------------------------------------------------
ALTER TABLE app.jobs
  ADD COLUMN experience_min_months integer CONSTRAINT jobs_experience_min_nonneg CHECK (experience_min_months >= 0),
  ADD COLUMN experience_max_months integer CONSTRAINT jobs_experience_max_nonneg CHECK (experience_max_months >= 0),
  ADD COLUMN match_threshold smallint CONSTRAINT jobs_match_threshold_range CHECK (match_threshold BETWEEN 0 AND 100),
  ADD CONSTRAINT jobs_experience_order CHECK (experience_max_months IS NULL OR experience_min_months IS NULL OR experience_max_months >= experience_min_months);
COMMENT ON COLUMN app.jobs.experience_min_months IS 'C6: a warning for the company (less experience than this), never a lock on applying; counted in the job category only';
COMMENT ON COLUMN app.jobs.match_threshold IS 'C6/C7: default filter in the applicants list, 0-100, changeable after publishing in both directions; never a lock';

-- ---------------------------------------------------------------------
-- 5. Requirements: where it came from, and whether it cannot be checked from the CV (then it becomes a required yes/no question
--    when applying; built in Phase 3)
-- ---------------------------------------------------------------------
ALTER TABLE app.job_requirements
  ADD COLUMN origin text NOT NULL DEFAULT 'company' CONSTRAINT job_requirements_origin_known CHECK (origin IN ('company', 'template', 'extracted')),
  ADD COLUMN is_uncertain boolean NOT NULL DEFAULT false;
