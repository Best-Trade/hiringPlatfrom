-- The company owner's team: list it and invite to it (GET and POST /v1/company/team).
-- Setup tokens and credentials are closed to app_user, and issuing a setup token was the admin's alone, so both need
-- a SECURITY DEFINER function. Each one checks that the caller is an owner and acts on the caller's own company only.

CREATE FUNCTION app.team_members()
RETURNS TABLE (id uuid, full_name text, email text, role text, status text, has_password boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT s.id, s.full_name, s.email::text, s.role::text, s.status::text,
         EXISTS (SELECT 1 FROM app.staff_credentials c WHERE c.staff_id = s.id)
    FROM app.staff_users s
   WHERE app.ctx('actor_kind') = 'staff' AND app.current_staff_role() = 'company_owner' AND s.company_id = app.current_company()
   ORDER BY s.created_at, s.id
$$;

-- Invites a recruiter or a department manager and returns their id. The caller made the setup token and sends its hash.
-- Inviting again someone of the company who never set a password replaces their link (a lost link is not a dead end);
-- it never touches an account that already has a password.
CREATE FUNCTION app.invite_team_member(p_email text, p_role text, p_jobs uuid[], p_token_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_company(); s app.staff_users; sid uuid;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_staff_role() IS DISTINCT FROM 'company_owner' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_role NOT IN ('recruiter','dept_manager') OR p_email IS NULL OR p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token_hash'; END IF;

  SELECT * INTO s FROM app.staff_users WHERE email = p_email::citext;
  IF s.id IS NOT NULL THEN
    IF s.company_id <> cid OR s.role = 'company_owner' OR s.status <> 'active'
       OR EXISTS (SELECT 1 FROM app.staff_credentials c WHERE c.staff_id = s.id) THEN
      RAISE EXCEPTION 'email_taken';
    END IF;
    sid := s.id;
    UPDATE app.staff_users SET role = p_role::app.staff_role WHERE id = sid;
    DELETE FROM app.staff_job_access WHERE staff_id = sid;  -- allow-destructive: replaced just below for the same invitee
    UPDATE app.staff_setup_tokens SET used_at = now() WHERE staff_id = sid AND used_at IS NULL;
  ELSE
    -- The plan's team limit is enforced by the trigger on this insert (plan_team_limit).
    INSERT INTO app.staff_users(company_id, full_name, email, role)
    VALUES (cid, split_part(p_email, '@', 1), p_email, p_role::app.staff_role)
    RETURNING id INTO sid;
  END IF;

  IF p_role = 'dept_manager' THEN
    INSERT INTO app.staff_job_access(staff_id, job_id, company_id)
    SELECT sid, j.id, cid FROM app.jobs j WHERE j.id = ANY(coalesce(p_jobs, '{}')) AND j.company_id = cid;
  END IF;
  INSERT INTO app.staff_setup_tokens(staff_id, token_hash, created_by, expires_at)
  VALUES (sid, p_token_hash, app.current_user_id(), now() + interval '72 hours');
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('staff', app.current_user_id(), cid, 'staff.invite', 'staff_user', sid, jsonb_build_object('role', p_role));
  RETURN sid;
END $$;

REVOKE EXECUTE ON FUNCTION app.team_members(), app.invite_team_member(text, text, uuid[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.team_members(), app.invite_team_member(text, text, uuid[], text) TO app_user;
