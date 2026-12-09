-- Phase 3, batch 8: rule-based matching (docs/phase-3/BATCH-8-MATCHING.md, MT1-MT10). New migration: applied migrations are never
-- edited. Tests first: supabase/tests/matching_test.sql.
--
-- Owner decision, 9 Dec 2026: clear rules now, no AI; AI later, behind the same tables (model_version tells them apart).
-- * Each requirement of the job gets one check, from the first rule that has evidence:
--     1. the candidate's own yes/no to that requirement (asked for "not sure" requirements, C6): yes = met with LOW confidence
--        (a claim), no = not_met with high confidence (an admission);
--     2. a profile fact of the requirement's fact_type (not disputed): met if verified by a person, otherwise partial;
--     3. nothing: unverified (left out of the match, and lowers coverage). Never not_met for lack of evidence.
-- * The scores use the TECH-SPEC v0.6 formulas (decision 3): match on evidenced requirements only, coverage = evidenced weight,
--   confidence = weighted mean of the five factors per check; below coverage_threshold_pct the state is insufficient_evidence.
-- * Matching never changes a stage (G5/T5). It runs as the cron task refresh_matches (every 15 minutes): open applications with
--   no current result, or whose candidate's facts changed since (evidence fingerprint). Old results stay, not current. Nobody else writes scores.

-- ---------------------------------------------------------------------
-- 1. Only the system writes scores (a company could otherwise write its own)
-- ---------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON app.match_results, app.requirement_checks FROM app_user;

-- The evidence a result was computed from, as a fingerprint of the candidate's facts. A result is stale when the fingerprint of the
-- facts now differs (a timestamp compare could miss a fact committed while a run was in progress).
ALTER TABLE app.match_results ADD COLUMN evidence_hash text;

CREATE FUNCTION app.evidence_hash(p_candidate uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT md5(coalesce(string_agg(concat_ws('|', p.id, p.fact_type, p.status, p.source, p.value::text, p.source_excerpt, p.fact_date),
                                 ',' ORDER BY p.id), ''))
    FROM app.profile_facts p WHERE p.candidate_id = p_candidate
$$;
REVOKE EXECUTE ON FUNCTION app.evidence_hash(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------
-- 2. One application
-- ---------------------------------------------------------------------
CREATE FUNCTION app.compute_match(p_application uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.applications; r record; f app.profile_facts; ans boolean;
        res check_result; val numeric; src fact_source; txt text; fid uuid;
        fr numeric; fs numeric; fv numeric; frc numeric; fc numeric; conf numeric; lvl confidence_level;
        w_all numeric := 0; w_ev numeric := 0; w_val numeric := 0; w_conf numeric := 0; m_met int := 0; m_total int := 0;
        thr numeric := app.setting_int('coverage_threshold_pct', 60); cov numeric; mscore numeric; ev_conf numeric; mid uuid;
        checks jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO a FROM app.applications WHERE id = p_application FOR UPDATE;
  IF a.id IS NULL OR a.status = 'draft' THEN RAISE EXCEPTION 'application_not_found'; END IF;

  FOR r IN SELECT * FROM app.job_requirements WHERE job_id = a.job_id ORDER BY kind, position, id LOOP
    res := 'unverified'; val := NULL; src := NULL; txt := NULL; fid := NULL; conf := NULL; lvl := NULL;
    fr := NULL; fs := NULL; fv := NULL; frc := NULL; fc := NULL;
    SELECT x.answer INTO ans FROM app.application_requirement_answers x WHERE x.application_id = a.id AND x.requirement_id = r.id;
    IF FOUND AND ans IS NOT NULL THEN
      src := 'manual';
      IF ans THEN res := 'met'; val := 1; txt := 'المرشح أكّد: أيوه';  fr := 1; fs := 0.3; fv := 0;   frc := 0.3; fc := 0.3;
      ELSE        res := 'not_met'; val := 0; txt := 'المرشح قال: لأ'; fr := 1; fs := 0.8; fv := 0.8; frc := 1;   fc := 0.8;
      END IF;
    ELSIF r.fact_type IS NOT NULL THEN
      SELECT * INTO f FROM app.profile_facts p
       WHERE p.candidate_id = a.candidate_id AND p.fact_type = r.fact_type AND p.status <> 'disputed'
       ORDER BY (p.status = 'verified' OR p.source = 'human_verified') DESC, p.fact_date DESC NULLS LAST, p.updated_at DESC, p.id
       LIMIT 1;
      IF f.id IS NOT NULL THEN
        IF f.status = 'verified' OR f.source = 'human_verified' THEN res := 'met'; val := 1; ELSE res := 'partial'; val := 0.5; END IF;
        src := f.source; fid := f.id; txt := left(coalesce(f.source_excerpt, f.value::text), 300);
        fr := 0.6;
        fs := CASE WHEN f.source_excerpt IS NOT NULL THEN 0.7 ELSE 0.4 END;
        fv := CASE WHEN f.status = 'verified' OR f.source IN ('human_verified', 'document') THEN 1 WHEN f.source = 'cv' THEN 0.5 ELSE 0.3 END;
        frc := CASE WHEN f.fact_date IS NULL THEN 0.5 WHEN f.fact_date >= current_date - 730 THEN 1
                    WHEN f.fact_date >= current_date - 1825 THEN 0.6 ELSE 0.3 END;
        fc := 0.7;
      END IF;
    END IF;

    w_all := w_all + r.weight;
    IF r.kind = 'must' THEN m_total := m_total + 1; IF res = 'met' THEN m_met := m_met + 1; END IF; END IF;
    IF res <> 'unverified' THEN
      conf := round((fr + fs + fv + frc + fc) / 5, 2);
      lvl := CASE WHEN conf >= 0.70 THEN 'high' WHEN conf >= 0.40 THEN 'medium' ELSE 'low' END;
      w_ev := w_ev + r.weight; w_val := w_val + r.weight * val; w_conf := w_conf + r.weight * conf;
    END IF;
    checks := checks || jsonb_build_object('requirement_id', r.id, 'result', res, 'text', txt, 'source', src, 'fact', fid, 'conf', lvl,
                                           'fr', fr, 'fs', fs, 'fv', fv, 'frc', frc, 'fc', fc);
  END LOOP;

  cov := CASE WHEN w_all > 0 THEN round(w_ev / w_all * 100, 2) ELSE 0 END;
  mscore := CASE WHEN w_ev > 0 THEN round(w_val / w_ev * 100, 2) END;
  ev_conf := CASE WHEN w_ev > 0 THEN w_conf / w_ev ELSE 0 END;

  UPDATE app.match_results SET is_current = false WHERE application_id = a.id AND is_current;
  INSERT INTO app.match_results(application_id, company_id, match_score, data_coverage, evidence_confidence, coverage_threshold, state,
                                must_met, must_total, model_version, prompt_version, evidence_hash)
  VALUES (a.id, a.company_id, mscore, cov,
          CASE WHEN ev_conf >= 0.70 THEN 'high' WHEN ev_conf >= 0.40 THEN 'medium' ELSE 'low' END::confidence_level,
          thr, CASE WHEN cov >= thr THEN 'ranked' ELSE 'insufficient_evidence' END::match_state,
          m_met, m_total, 'rules-v1', 'none', app.evidence_hash(a.candidate_id))
  RETURNING id INTO mid;
  INSERT INTO app.requirement_checks(match_result_id, company_id, requirement_id, result, evidence_text, evidence_source, evidence_fact_id,
                                     confidence, f_relevance, f_specificity, f_verifiability, f_recency, f_consistency)
  SELECT mid, a.company_id, (c->>'requirement_id')::uuid, (c->>'result')::check_result, c->>'text', (c->>'source')::fact_source,
         (c->>'fact')::uuid, (c->>'conf')::confidence_level,
         (c->>'fr')::numeric, (c->>'fs')::numeric, (c->>'fv')::numeric, (c->>'frc')::numeric, (c->>'fc')::numeric
    FROM jsonb_array_elements(checks) c;
  RETURN mid;
END $$;

-- ---------------------------------------------------------------------
-- 3. The cron task: what is new or whose evidence changed (500 a run)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.refresh_matches() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE aid uuid; n int := 0;
BEGIN
  FOR aid IN
    SELECT a.id FROM app.applications a
      LEFT JOIN app.match_results m ON m.application_id = a.id AND m.is_current
     WHERE a.status IN ('submitted', 'voice_requested', 'under_review', 'shortlisted', 'interview_scheduled')
       AND (m.id IS NULL
            OR m.evidence_hash IS DISTINCT FROM app.evidence_hash(a.candidate_id))
     ORDER BY a.submitted_at
     LIMIT 500
  LOOP
    PERFORM app.compute_match(aid);
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('computed', n);
END $$;

REVOKE EXECUTE ON FUNCTION app.compute_match(uuid), app.refresh_matches() FROM PUBLIC;

-- ---------------------------------------------------------------------
-- 4. run_job learns the new task (same function as migration 023, one more task)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.run_job(p_task text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE rid bigint; res jsonb; err text;
BEGIN
  IF p_task IS NULL OR p_task NOT IN ('expire_jobs', 'queue_interview_reminders', 'queue_subscription_reminders',
                                      'queue_verification_reminders', 'purge_auth_artifacts', 'purge_staff_admin_tokens',
                                      'purge_idempotency_keys', 'purge_expired_employee_documents', 'close_expired_absences',
                                      'escalate_overdue_reports', 'enforce_subscription_states', 'refresh_matches') THEN
    RAISE EXCEPTION 'unknown_task';
  END IF;
  INSERT INTO app.job_runs(task) VALUES (p_task) RETURNING id INTO rid;
  BEGIN
    res := CASE p_task
      WHEN 'expire_jobs'                      THEN app.expire_jobs()
      WHEN 'queue_interview_reminders'        THEN app.queue_interview_reminders()
      WHEN 'queue_subscription_reminders'     THEN app.queue_subscription_reminders()
      WHEN 'queue_verification_reminders'     THEN app.queue_verification_reminders()
      WHEN 'purge_auth_artifacts'             THEN jsonb_build_object('count', app.purge_auth_artifacts())
      WHEN 'purge_staff_admin_tokens'         THEN jsonb_build_object('count', app.purge_staff_admin_tokens())
      WHEN 'purge_idempotency_keys'           THEN jsonb_build_object('count', app.purge_idempotency_keys())
      WHEN 'purge_expired_employee_documents' THEN jsonb_build_object('count', app.purge_expired_employee_documents())
      WHEN 'close_expired_absences'           THEN jsonb_build_object('count', app.close_expired_absences())
      WHEN 'escalate_overdue_reports'         THEN jsonb_build_object('count', app.escalate_overdue_reports())
      WHEN 'enforce_subscription_states'      THEN jsonb_build_object('count', app.enforce_subscription_states())
      WHEN 'refresh_matches'                  THEN app.refresh_matches()
    END;
  EXCEPTION WHEN others THEN
    err := left(SQLSTATE || ' ' || SQLERRM, 300);                 -- the task's own work is rolled back; the run record stays
  END;
  UPDATE app.job_runs SET finished_at = clock_timestamp(), ok = err IS NULL, result = res, error = err WHERE id = rid;
  RETURN jsonb_build_object('task', p_task, 'ok', err IS NULL, 'result', res, 'error', err);
END $$;

