-- Phase 2, first reconciliation of the specifications with the database (PROJECT-AUDIT D-01 and D-03, owner decisions C2 and C3).
-- New migration: applied migrations are never edited. Tests first: supabase/tests/growth_trust_test.sql (Q1-Q3, F1, F1b).
--
-- 1. The weekly application quota is 5, not 10 (C2, v5). The setting is changed, and so is the fallback inside the two
--    functions that read it, so a missing setting row can never mean "10" again.
-- 2. The sector salary statistic is the MEDIAN of the minimum and of the maximum, separately (C3), instead of p10 and p90.
--    The return columns change, so the function is dropped and created again, with the same grants as before.

UPDATE app.platform_settings SET value = '5', updated_at = now() WHERE key = 'weekly_application_limit';

CREATE OR REPLACE FUNCTION app.application_delivery_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE j app.jobs; used int; lim int; leaving_draft boolean;
BEGIN
  leaving_draft := NEW.status <> 'draft' AND (TG_OP = 'INSERT' OR OLD.status = 'draft');
  IF TG_OP = 'UPDATE' AND OLD.delivered_at IS NOT NULL THEN NEW.delivered_at := OLD.delivered_at;   -- مايتعدلش
  ELSIF TG_OP = 'INSERT' AND NEW.status = 'draft' THEN NEW.delivered_at := NULL;
  END IF;
  IF NOT leaving_draft THEN RETURN NEW; END IF;

  IF app.ctx('actor_kind') = 'candidate' THEN
    SELECT * INTO j FROM app.jobs WHERE id = NEW.job_id;
    IF j.id IS NULL OR j.status <> 'published' OR (j.expires_at IS NOT NULL AND j.expires_at <= now())
       OR NOT app.subscription_allows_activity(j.company_id) THEN
      RAISE EXCEPTION 'job_not_open';
    END IF;
    lim := app.setting_int('weekly_application_limit', 5);
    SELECT count(*) INTO used FROM app.application_deliveries
     WHERE candidate_id = NEW.candidate_id AND delivered_at >= app.quota_week_start(now());
    IF used >= lim THEN RAISE EXCEPTION 'weekly_application_limit_reached'; END IF;                   -- S1
  END IF;
  NEW.delivered_at := now();
  INSERT INTO app.application_deliveries(candidate_id, job_id, application_id) VALUES (NEW.candidate_id, NEW.job_id, NEW.id);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app.my_application_quota() RETURNS TABLE (used int, weekly_limit int, resets_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT (SELECT count(*)::int FROM app.application_deliveries d
           WHERE d.candidate_id = app.current_candidate() AND d.delivered_at >= app.quota_week_start(now())),
         app.setting_int('weekly_application_limit', 5),
         app.quota_week_start(now()) + interval '7 days'
  WHERE app.current_candidate() IS NOT NULL
$$;


-- allow-destructive: replaces a function whose return columns change; it has no data and no dependants (re-granted below)
DROP FUNCTION app.sector_salary_stats(app.job_category, app.salary_basis);

-- Median salary statistic (C3): from the published jobs that show a salary, net and gross separately, shown only when the sample is
-- large enough (G10). No company data is in it.
CREATE FUNCTION app.sector_salary_stats(p_category app.job_category, p_basis app.salary_basis DEFAULT 'net')
RETURNS TABLE (jobs_count int, salary_min_median numeric, salary_max_median numeric, includes_commission boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT count(*)::int,
         round(percentile_cont(0.5) WITHIN GROUP (ORDER BY j.salary_min)::numeric, 2),
         round(percentile_cont(0.5) WITHIN GROUP (ORDER BY j.salary_max)::numeric, 2),
         coalesce(bool_or(j.salary_structure = 'fixed_plus_commission'), false)
  FROM app.jobs j JOIN app.companies c ON c.id = j.company_id
  WHERE j.category = p_category AND j.show_salary AND j.salary_basis = p_basis
    AND j.status IN ('published','closed','expired') AND c.status = 'active'
    AND j.published_at >= now() - make_interval(days => app.setting_int('stats_window_days', 90))
  HAVING count(*) >= app.setting_int('stats_min_sample', 10)
$$;
REVOKE EXECUTE ON FUNCTION app.sector_salary_stats(app.job_category, app.salary_basis) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sector_salary_stats(app.job_category, app.salary_basis) TO app_user;
