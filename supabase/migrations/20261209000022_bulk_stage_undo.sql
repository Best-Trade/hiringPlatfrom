-- Phase 3, batch 5: bulk stage moves with undo (docs/phase-3/BATCH-5-BULK-MOVES.md, BM1-BM10). New migration: applied migrations are
-- never edited. Tests first: supabase/tests/bulk_stage_test.sql.
--
-- * app.bulk_change_stage moves up to 100 applications of the caller's company to under_review, shortlisted or rejected. Each one
--   goes through app.change_application_stage (migration 020), so the single-move rules, history and audit hold for every row; an
--   application that cannot move fails alone and is reported with its reason. A rejection needs one reason from the fixed list (T5).
-- * The batch is kept for its undo: app.undo_bulk_stage, within 30 seconds, once, puts back each application that is still where
--   the batch left it. Anything moved since is left alone.
-- * Only these functions write the two tables; staff of the company may read them.

-- ---------------------------------------------------------------------
-- 1. The batch and its rows
-- ---------------------------------------------------------------------
CREATE TABLE app.bulk_stage_operations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
  created_by      uuid NOT NULL,
  to_status       app.application_status NOT NULL,
  reason_code     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  undo_expires_at timestamptz NOT NULL DEFAULT now() + interval '30 seconds',
  undone_at       timestamptz,
  undone_by       uuid,
  UNIQUE (id, company_id)
);
CREATE INDEX ON app.bulk_stage_operations(company_id, created_at DESC);

CREATE TABLE app.bulk_stage_items (
  operation_id   uuid NOT NULL,
  company_id     uuid NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
  application_id uuid NOT NULL,
  from_status    app.application_status,
  outcome        text NOT NULL CONSTRAINT bulk_stage_items_outcome CHECK (outcome IN ('moved', 'unchanged', 'refused')),
  reason         text,
  PRIMARY KEY (operation_id, application_id),
  CONSTRAINT bulk_stage_items_operation_fk FOREIGN KEY (operation_id, company_id)
    REFERENCES app.bulk_stage_operations(id, company_id) ON DELETE CASCADE
);
CREATE INDEX ON app.bulk_stage_items(company_id);
-- No foreign key to applications: a refused row may name an application of another company or one that does not exist,
-- and that must be recorded without revealing anything. Undo only touches applications of the batch's own company.

ALTER TABLE app.bulk_stage_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.bulk_stage_operations FORCE ROW LEVEL SECURITY;
ALTER TABLE app.bulk_stage_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.bulk_stage_items FORCE ROW LEVEL SECURITY;
CREATE POLICY bulk_ops_read ON app.bulk_stage_operations FOR SELECT USING (company_id = app.current_company());
CREATE POLICY bulk_items_read ON app.bulk_stage_items FOR SELECT USING (company_id = app.current_company());
REVOKE ALL ON app.bulk_stage_operations, app.bulk_stage_items FROM app_user;
GRANT SELECT ON app.bulk_stage_operations, app.bulk_stage_items TO app_user;

-- ---------------------------------------------------------------------
-- 2. The bulk move (BM1-BM6)
-- ---------------------------------------------------------------------
CREATE FUNCTION app.bulk_change_stage(p_ids uuid[], p_to app.application_status, p_reason_code text DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE op uuid; cid uuid; aid uuid; cur app.application_status; res app.application_status; err text; moved int := 0;
        results jsonb := '[]'::jsonb; exp timestamptz;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff'
     OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  cid := app.current_company();
  IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 100 OR array_position(p_ids, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT x) FROM unnest(p_ids) x) <> cardinality(p_ids) THEN
    RAISE EXCEPTION 'bulk_size_invalid';
  END IF;
  IF p_to IS NULL OR p_to NOT IN ('under_review','shortlisted','rejected') THEN RAISE EXCEPTION 'stage_change_not_allowed'; END IF;
  -- the batch-wide checks come first, so a bad reason or note refuses the whole batch instead of every row
  IF p_to = 'rejected' AND p_reason_code IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF p_reason_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.rejection_reasons r WHERE r.code = p_reason_code AND r.active) THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN RAISE EXCEPTION 'note_too_long'; END IF;

  INSERT INTO app.bulk_stage_operations(company_id, created_by, to_status, reason_code)
  VALUES (cid, app.current_user_id(), p_to, p_reason_code)
  RETURNING id, undo_expires_at INTO op, exp;

  FOREACH aid IN ARRAY p_ids LOOP
    SELECT status INTO cur FROM app.applications WHERE id = aid AND company_id = cid AND status <> 'draft';
    err := NULL;
    BEGIN
      res := app.change_application_stage(aid, p_to, p_reason_code, p_note);
    EXCEPTION WHEN raise_exception OR insufficient_privilege OR check_violation THEN
      err := split_part(SQLERRM, ' ', 1);
    END;
    INSERT INTO app.bulk_stage_items(operation_id, company_id, application_id, from_status, outcome, reason)
    VALUES (op, cid, aid, CASE WHEN err IS NULL THEN cur END,
            CASE WHEN err IS NOT NULL THEN 'refused' WHEN cur = p_to THEN 'unchanged' ELSE 'moved' END, err);
    IF err IS NULL AND cur IS DISTINCT FROM p_to THEN moved := moved + 1; END IF;
    results := results || jsonb_build_object('application_id', aid,
      'outcome', CASE WHEN err IS NOT NULL THEN 'refused' WHEN cur = p_to THEN 'unchanged' ELSE 'moved' END, 'reason', err);
  END LOOP;

  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('staff', app.current_user_id(), cid, 'application.bulk_stage', 'bulk_stage_operation', op,
          jsonb_build_object('to', p_to, 'reason_code', p_reason_code, 'count', cardinality(p_ids), 'moved', moved));
  RETURN jsonb_build_object('operation_id', op, 'to_status', p_to, 'moved', moved, 'undo_expires_at', exp, 'results', results);
END $$;

-- ---------------------------------------------------------------------
-- 3. Undo (BM7-BM10): 30 seconds, once, same company; only what is still where the batch left it
-- ---------------------------------------------------------------------
CREATE FUNCTION app.undo_bulk_stage(p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE o app.bulk_stage_operations; it app.bulk_stage_items; restored int := 0; results jsonb := '[]'::jsonb; n int;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff'
     OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO o FROM app.bulk_stage_operations WHERE id = p_operation AND company_id = app.current_company() FOR UPDATE;
  IF o.id IS NULL THEN RAISE EXCEPTION 'bulk_operation_not_found'; END IF;
  IF o.undone_at IS NOT NULL THEN RAISE EXCEPTION 'already_undone'; END IF;
  IF now() > o.undo_expires_at THEN RAISE EXCEPTION 'undo_expired'; END IF;

  FOR it IN SELECT * FROM app.bulk_stage_items WHERE operation_id = o.id AND outcome = 'moved' ORDER BY application_id LOOP
    UPDATE app.applications SET status = it.from_status
     WHERE id = it.application_id AND company_id = o.company_id AND status = o.to_status;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 1 THEN
      restored := restored + 1;
      INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by, note)
      VALUES (it.application_id, o.company_id, o.to_status, it.from_status, 'staff', app.current_user_id(), 'undo');
    END IF;
    results := results || jsonb_build_object('application_id', it.application_id, 'outcome', CASE WHEN n = 1 THEN 'restored' ELSE 'skipped' END);
  END LOOP;

  UPDATE app.bulk_stage_operations SET undone_at = now(), undone_by = app.current_user_id() WHERE id = o.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('staff', app.current_user_id(), o.company_id, 'application.bulk_stage_undo', 'bulk_stage_operation', o.id,
          jsonb_build_object('restored', restored));
  RETURN jsonb_build_object('operation_id', o.id, 'restored', restored, 'results', results);
END $$;

REVOKE EXECUTE ON FUNCTION app.bulk_change_stage(uuid[], app.application_status, text, text), app.undo_bulk_stage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.bulk_change_stage(uuid[], app.application_status, text, text), app.undo_bulk_stage(uuid) TO app_user;
