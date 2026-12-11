-- Admins open internship programs through the API (POST /v1/admin/internship-programs).
-- Migration 003 gave app_user read access only. The policy programs_admin already limits every write to an admin
-- (USING and WITH CHECK app.is_admin()), so the grant lets nobody else write.
GRANT INSERT ON app.internship_programs TO app_user;
