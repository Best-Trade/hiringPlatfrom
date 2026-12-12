-- "Forgot my password" for the company's team: the owner makes a new one-time password link for a recruiter or a
-- department manager (POST /v1/company/team/{id}/setup-link). The owner's own link stays the admin's to make.
CREATE FUNCTION app.team_password_link(p_staff uuid, p_token_hash text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_company(); exp timestamptz := now() + interval '72 hours';
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_staff_role() IS DISTINCT FROM 'company_owner' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token_hash'; END IF;
  -- Another company's person, an owner or a disabled account all answer the same: not found.
  IF NOT EXISTS (SELECT 1 FROM app.staff_users
                  WHERE id = p_staff AND company_id = cid AND role <> 'company_owner' AND status = 'active') THEN
    RAISE EXCEPTION 'staff_not_found';
  END IF;
  UPDATE app.staff_setup_tokens SET used_at = now() WHERE staff_id = p_staff AND used_at IS NULL;
  INSERT INTO app.staff_setup_tokens(staff_id, token_hash, created_by, expires_at)
  VALUES (p_staff, p_token_hash, app.current_user_id(), exp);
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), cid, 'staff.setup_link', 'staff_user', p_staff);
  RETURN exp;
END $$;

REVOKE EXECUTE ON FUNCTION app.team_password_link(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.team_password_link(uuid, text) TO app_user;
