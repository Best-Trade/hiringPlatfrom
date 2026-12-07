-- =====================================================================
-- Phase 2, item 7: the audit log is append-only for everyone, the table owner included.
-- Test: supabase/tests/security_phase2_test.sql (AUD4, AUD6).
--
-- Until now UPDATE, DELETE and TRUNCATE were only not granted to the API and cron roles (migration 001). A SECURITY DEFINER
-- function runs as the table owner, so one careless function could still rewrite history. These triggers refuse it for
-- every role. They are ENABLE ALWAYS, so session_replication_role = replica does not skip them either. INSERT is unchanged.
-- A future retention rule that must remove old entries needs its own migration that says so in the open.
-- =====================================================================
SET search_path = app, public;

CREATE OR REPLACE FUNCTION app.audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_append_only' USING ERRCODE = 'insufficient_privilege',
    DETAIL = format('%s on the audit log is not allowed', TG_OP);
END $$;
REVOKE EXECUTE ON FUNCTION app.audit_log_append_only() FROM PUBLIC;

CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON app.audit_log
  FOR EACH ROW EXECUTE FUNCTION app.audit_log_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON app.audit_log   -- allow-destructive: this trigger blocks TRUNCATE, it does not run one
  FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
ALTER TABLE app.audit_log ENABLE ALWAYS TRIGGER audit_log_no_change;
ALTER TABLE app.audit_log ENABLE ALWAYS TRIGGER audit_log_no_truncate;

COMMENT ON TABLE app.audit_log IS 'Append-only. UPDATE, DELETE and TRUNCATE are refused for every role by triggers (migration 017).'   -- allow-destructive: text only, no TRUNCATE runs
