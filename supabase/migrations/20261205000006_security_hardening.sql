-- =====================================================================
-- 006_security_hardening.sql — تقفيل ثغرات الصلاحيات
-- بيتشغّل بعد 005. المرجع: docs/audit/PHASE-0-AUDIT.md و docs/architecture/security.md
-- الاختبارات: tests/security_hardening_test.sql
--
-- مافيش أي بيانات بتتمسح أو بتتعدّل. التغيير policies و constraints و triggers بس.
-- لو الداتابيز فيها أصلًا مراجع بين شركتين مختلفتين، القسم 4 هيفشل ويوقف الـ migration.
--
-- قاعدة الـ triggers هنا: الكتابة المباشرة من التطبيق بتتفحص، ودوال SECURITY DEFINER
-- (اللي بتشتغل باسم مالك الجداول) بتعدّي لأنها بتفحص الصلاحية بنفسها.
-- =====================================================================
SET search_path = app, public;

-- ---------------------------------------------------------------------
-- 1) المرشح (S1, S2): الشركة المرتبطة بتقرا بس. التعديل للمرشح نفسه، والإضافة والمسح للأدمن
-- ---------------------------------------------------------------------
DROP POLICY cand_self ON candidates;
CREATE POLICY cand_read ON candidates FOR SELECT
  USING (app.is_admin() OR id = app.current_candidate()
         OR EXISTS (SELECT 1 FROM app.applications a
                     WHERE a.candidate_id = candidates.id AND a.company_id = app.current_company() AND a.status <> 'draft')
         OR EXISTS (SELECT 1 FROM app.talent_pool_entries p
                     WHERE p.candidate_id = candidates.id AND p.company_id = app.current_company()));
CREATE POLICY cand_insert ON candidates FOR INSERT WITH CHECK (app.is_admin());
CREATE POLICY cand_update ON candidates FOR UPDATE
  USING (app.is_admin() OR id = app.current_candidate())
  WITH CHECK (app.is_admin() OR id = app.current_candidate());
CREATE POLICY cand_delete ON candidates FOR DELETE USING (app.is_admin());

-- ---------------------------------------------------------------------
-- 2) بيانات الملف والملفات (S13): نفس الفصل
-- ---------------------------------------------------------------------
DROP POLICY facts_access ON profile_facts;
CREATE POLICY facts_owner ON profile_facts
  USING (app.is_admin() OR candidate_id = app.current_candidate())
  WITH CHECK (app.is_admin() OR candidate_id = app.current_candidate());
CREATE POLICY facts_company_read ON profile_facts FOR SELECT
  USING (EXISTS (SELECT 1 FROM app.applications a
                  WHERE a.candidate_id = profile_facts.candidate_id AND a.company_id = app.current_company() AND a.status <> 'draft')
         OR EXISTS (SELECT 1 FROM app.talent_pool_entries p
                     WHERE p.candidate_id = profile_facts.candidate_id AND p.company_id = app.current_company()));

DROP POLICY files_access ON candidate_files;
CREATE POLICY files_owner ON candidate_files
  USING (app.is_admin() OR candidate_id = app.current_candidate())
  WITH CHECK (app.is_admin() OR candidate_id = app.current_candidate());
CREATE POLICY files_company_read ON candidate_files FOR SELECT
  USING (EXISTS (SELECT 1 FROM app.applications a
                  WHERE a.candidate_id = candidate_files.candidate_id AND a.company_id = app.current_company() AND a.status <> 'draft'));

-- ---------------------------------------------------------------------
-- 3) جداول الأدمن (S3)
-- ---------------------------------------------------------------------
ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY; ALTER TABLE admin_users FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_users_admin ON admin_users USING (app.is_admin()) WITH CHECK (app.is_admin());
ALTER TABLE admin_actions ENABLE ROW LEVEL SECURITY; ALTER TABLE admin_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_actions_admin ON admin_actions USING (app.is_admin()) WITH CHECK (app.is_admin());

-- ---------------------------------------------------------------------
-- 4) المراجع بين الشركات (S4): كل مرجع بين جدولين تابعين لشركة بيتأكد من company_id كمان.
-- المراجع القديمة فاضلة زي ما هي؛ دي قيود إضافية بنفس سلوك المسح.
-- لو company_id في الصف فاضي (موافقة عامة، اعتراض من غير شركة) القيد مابيتطبقش.
-- ---------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['jobs','staff_users','screening_questions','job_requirements','applications','match_results',
    'voice_interviews','voice_answers','decisions','offer_letters','employees','onboarding_items','internships',
    'internship_outcomes','internship_applications','internship_placements','company_subscriptions'] LOOP
    EXECUTE format('ALTER TABLE app.%I ADD CONSTRAINT %I UNIQUE (id, company_id)', t, t || '_id_company_key');
  END LOOP;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    -- (الجدول، العمود، الجدول المشار إليه، سلوك المسح: c=cascade  n=set null  a=no action)
    ('staff_job_access','staff_id','staff_users','c'),
    ('staff_job_access','job_id','jobs','c'),
    ('job_requirements','job_id','jobs','c'),
    ('screening_questions','job_id','jobs','c'),
    ('consents','job_id','jobs','c'),
    ('applications','job_id','jobs','c'),
    ('application_answers','application_id','applications','c'),
    ('application_answers','question_id','screening_questions','c'),
    ('application_status_history','application_id','applications','c'),
    ('match_results','application_id','applications','c'),
    ('requirement_checks','match_result_id','match_results','c'),
    ('requirement_checks','requirement_id','job_requirements','c'),
    ('voice_interviews','application_id','applications','c'),
    ('voice_answers','voice_interview_id','voice_interviews','c'),
    ('voice_answers','question_id','screening_questions','a'),
    ('recording_access_log','voice_answer_id','voice_answers','c'),
    ('task_submissions','application_id','applications','c'),
    ('interviews','application_id','applications','c'),
    ('decisions','application_id','applications','c'),
    ('hire_outcomes','decision_id','decisions','c'),
    ('interest_checks','job_id','jobs','c'),
    ('appeals','application_id','applications','c'),
    ('appeals','target_answer_id','voice_answers','n'),
    ('complaints','job_id','jobs','a'),
    ('job_hide_events','job_id','jobs','c'),
    ('subscription_payments','subscription_id','company_subscriptions','c'),
    ('offer_letters','application_id','applications','c'),
    ('offer_letters','manager_staff_id','staff_users','a'),
    ('employees','application_id','applications','n'),
    ('employees','decision_id','decisions','n'),
    ('employees','offer_id','offer_letters','n'),
    ('employees','manager_staff_id','staff_users','a'),
    ('onboarding_items','employee_id','employees','c'),
    ('employee_document_access_log','item_id','onboarding_items','c'),
    ('probation_reviews','employee_id','employees','c'),
    ('probation_decisions','employee_id','employees','c'),
    ('internships','mentor_staff_id','staff_users','a'),
    ('internship_outcomes','internship_id','internships','c'),
    ('internship_requirements','internship_id','internships','c'),
    ('internship_applications','internship_id','internships','c'),
    ('internship_placements','application_id','internship_applications','c'),
    ('internship_placements','internship_id','internships','c'),
    ('internship_placements','mentor_staff_id','staff_users','a'),
    ('stipend_payments','placement_id','internship_placements','c'),
    ('mentor_reviews','placement_id','internship_placements','c'),
    ('internship_deliverables','placement_id','internship_placements','c'),
    ('internship_deliverables','outcome_id','internship_outcomes','a'),
    ('intern_feedback','placement_id','internship_placements','c')
  ) AS v(child, col, parent, del) LOOP
    EXECUTE format('ALTER TABLE app.%I ADD CONSTRAINT %I FOREIGN KEY (%I, company_id) REFERENCES app.%I (id, company_id)%s',
      r.child, left(r.child || '_' || r.col || '_same_company', 63), r.col, r.parent,
      CASE r.del WHEN 'c' THEN ' ON DELETE CASCADE'
                 WHEN 'n' THEN format(' ON DELETE SET NULL (%I)', r.col)
                 ELSE '' END);
  END LOOP;
END $$;

-- موافقة التسجيل لازم تكون موافقة نفس المرشح على تسجيل نفس الوظيفة
CREATE OR REPLACE FUNCTION app.voice_consent_matches() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NEW.recording_consent_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM app.consents c JOIN app.applications a ON a.id = NEW.application_id
        WHERE c.id = NEW.recording_consent_id AND c.purpose = 'voice_recording'
          AND c.candidate_id = a.candidate_id AND c.job_id = a.job_id) THEN
    RAISE EXCEPTION 'recording_consent_mismatch';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_voice_consent BEFORE INSERT OR UPDATE OF recording_consent_id, application_id ON voice_interviews
  FOR EACH ROW EXECUTE FUNCTION app.voice_consent_matches();

-- ---------------------------------------------------------------------
-- 5) طلبات التقديم (S5, S16)
-- المرشح: يعدّل المسودة، يقدّم، أو يسحب طلب مفتوح. مايغيّرش مرحلته.
-- الشركة: ماتنشئش طلب لحد، ماتنقلش طلب لمرشح أو وظيفة تانية، وماتلمسش المسودة.
-- الاسم بيبدأ بـ trg_app_actor عشان يشتغل قبل باقي triggers الجدول.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.applications_actor_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public AS $$
DECLARE ok boolean;
BEGIN
  IF app.is_admin() OR current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
    RETURN NEW;
  END IF;
  IF app.current_candidate() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      ok := NEW.status IN ('draft','submitted')
            AND NEW.contact_unlocked_at IS NULL AND NEW.first_viewed_at IS NULL AND NEW.final_response_at IS NULL;
    ELSIF OLD.status = 'draft' THEN
      ok := NEW.status IN ('draft','submitted')
            AND (NEW.candidate_id, NEW.job_id, NEW.company_id, NEW.contact_unlocked_at, NEW.first_viewed_at, NEW.final_response_at)
                IS NOT DISTINCT FROM
                (OLD.candidate_id, OLD.job_id, OLD.company_id, OLD.contact_unlocked_at, OLD.first_viewed_at, OLD.final_response_at);
    ELSE
      ok := (to_jsonb(NEW) - 'status' - 'updated_at') = (to_jsonb(OLD) - 'status' - 'updated_at')
            AND (NEW.status = OLD.status
                 OR (NEW.status = 'withdrawn'
                     AND OLD.status IN ('submitted','voice_requested','under_review','shortlisted','interview_scheduled','offer')));
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    ok := false;
  ELSE
    -- علامة فتح التواصل بتتكتب من app.unlock_contact بس. قبل القايمة المختصرة القيد القديم هو اللي بيرفض.
    ok := OLD.status <> 'draft' AND NEW.status <> 'draft'
          AND (NEW.candidate_id, NEW.job_id, NEW.company_id) IS NOT DISTINCT FROM (OLD.candidate_id, OLD.job_id, OLD.company_id)
          AND NOT (NEW.contact_unlocked_at IS DISTINCT FROM OLD.contact_unlocked_at
                   AND NEW.status IN ('shortlisted','interview_scheduled','offer','hired','offer_declined','rejected','withdrawn','job_closed'));
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'application_change_not_allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_app_actor BEFORE INSERT OR UPDATE ON applications
  FOR EACH ROW EXECUTE FUNCTION app.applications_actor_guard();

-- ---------------------------------------------------------------------
-- 6) فريق الشركة (S7): صاحب الشركة بس هو اللي بيضيف ويغيّر الأدوار وتعيين الوظايف.
-- الموظف يقدر يعدّل اسمه وتليفونه بس.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.staff_team_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public AS $$
BEGIN
  IF app.is_admin() OR current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)
     OR app.current_staff_role() = 'company_owner' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'staff_users' AND TG_OP = 'UPDATE' THEN
    IF OLD.id = app.current_user_id()
       AND (to_jsonb(NEW) - 'full_name' - 'phone' - 'last_login_at') = (to_jsonb(OLD) - 'full_name' - 'phone' - 'last_login_at') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'owner_only' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER trg_staff_guard BEFORE INSERT OR UPDATE OR DELETE ON staff_users
  FOR EACH ROW EXECUTE FUNCTION app.staff_team_guard();
CREATE TRIGGER trg_staff_access_guard BEFORE INSERT OR UPDATE OR DELETE ON staff_job_access
  FOR EACH ROW EXECUTE FUNCTION app.staff_team_guard();

-- ---------------------------------------------------------------------
-- 7) سجل المراجعة (S8, S15)
-- كل جلسة بتكتب باسمها وفي شركتها بس. والشركة ماتشوفش مين بلّغ عنها (T-R5).
-- ---------------------------------------------------------------------
DROP POLICY audit_insert ON audit_log;
CREATE POLICY audit_insert ON audit_log FOR INSERT WITH CHECK (
  CASE app.ctx('actor_kind')
    WHEN 'system' THEN actor_kind = 'system'
    WHEN 'admin'  THEN actor_kind = 'admin' AND actor_id = app.current_user_id()
    WHEN 'staff'  THEN actor_kind = 'staff' AND actor_id = app.current_user_id() AND company_id = app.current_company()
    WHEN 'candidate' THEN actor_kind = 'candidate' AND actor_id = app.current_candidate()
         AND (company_id IS NULL OR EXISTS (SELECT 1 FROM app.applications a
                                             WHERE a.company_id = audit_log.company_id AND a.candidate_id = app.current_candidate()))
    ELSE false
  END);

DROP POLICY audit_read ON audit_log;
CREATE POLICY audit_read ON audit_log FOR SELECT
  USING (app.is_admin() OR (company_id = app.current_company()
         AND NOT (actor_kind = 'candidate' AND action LIKE 'report.%')));

-- ---------------------------------------------------------------------
-- 8) الإشعارات والحملات وأكواد الترشيح (S9)
-- ---------------------------------------------------------------------
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY; ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY notifications_admin ON notifications USING (app.is_admin()) WITH CHECK (app.is_admin());
CREATE POLICY notifications_read ON notifications FOR SELECT
  USING (company_id = app.current_company()
         OR (recipient_kind = 'candidate' AND recipient_id = app.current_candidate())
         OR (recipient_kind = 'staff' AND company_id IS NULL AND recipient_id = app.current_user_id()));
-- الشركة بتبعت لموظفيها وللمرشحين اللي تقدر تشوفهم (متقدمين أو في بنك المواهب)
CREATE POLICY notifications_company_send ON notifications FOR INSERT
  WITH CHECK (company_id = app.current_company() AND (
       (recipient_kind = 'staff' AND EXISTS (SELECT 1 FROM app.staff_users s WHERE s.id = recipient_id))
    OR (recipient_kind = 'candidate' AND EXISTS (SELECT 1 FROM app.candidates c WHERE c.id = recipient_id))));
CREATE POLICY notifications_candidate_send ON notifications FOR INSERT
  WITH CHECK ((recipient_kind = 'candidate' AND recipient_id = app.current_candidate() AND company_id IS NULL)
    OR (recipient_kind = 'staff' AND EXISTS (SELECT 1 FROM app.applications a
          WHERE a.candidate_id = app.current_candidate() AND a.company_id = notifications.company_id)));

ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY; ALTER TABLE campaigns FORCE ROW LEVEL SECURITY;
CREATE POLICY campaigns_owner ON campaigns
  USING (app.is_admin() OR company_id = app.current_company())
  WITH CHECK (app.is_admin() OR company_id = app.current_company());
ALTER TABLE referral_codes ENABLE ROW LEVEL SECURITY; ALTER TABLE referral_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY referral_codes_owner ON referral_codes
  USING (app.is_admin() OR company_id = app.current_company())
  WITH CHECK (app.is_admin() OR company_id = app.current_company());

-- ---------------------------------------------------------------------
-- 9) الاعتراضات وطلبات المسح (S10)
-- ---------------------------------------------------------------------
-- المرشح مابيقراش voice_answers مباشرة، فالتأكد إن الإجابة بتاعته بيتم بدالة
CREATE OR REPLACE FUNCTION app.is_my_voice_answer(p_answer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.voice_answers va
                   JOIN app.voice_interviews vi ON vi.id = va.voice_interview_id
                   JOIN app.applications a ON a.id = vi.application_id
                  WHERE va.id = p_answer AND a.candidate_id = app.current_candidate())
$$;

DROP POLICY appeals_access ON appeals;
CREATE POLICY appeals_read ON appeals FOR SELECT
  USING (app.is_admin() OR candidate_id = app.current_candidate() OR company_id = app.current_company());
CREATE POLICY appeals_open ON appeals FOR INSERT WITH CHECK (
  app.is_admin() OR (
    candidate_id = app.current_candidate()
    AND status = 'submitted' AND resolved_by IS NULL AND resolved_by_kind IS NULL
    AND resolution_note IS NULL AND resolved_at IS NULL
    AND (company_id IS NULL OR EXISTS (SELECT 1 FROM app.applications a
           WHERE a.company_id = appeals.company_id AND a.candidate_id = appeals.candidate_id))
    AND (application_id IS NULL OR EXISTS (SELECT 1 FROM app.applications a
           WHERE a.id = appeals.application_id AND a.candidate_id = appeals.candidate_id
             AND (appeals.company_id IS NULL OR a.company_id = appeals.company_id)))
    AND (target_fact_id IS NULL OR EXISTS (SELECT 1 FROM app.profile_facts f
           WHERE f.id = appeals.target_fact_id AND f.candidate_id = appeals.candidate_id))
    AND (evidence_file_id IS NULL OR EXISTS (SELECT 1 FROM app.candidate_files cf
           WHERE cf.id = appeals.evidence_file_id AND cf.candidate_id = appeals.candidate_id))
    AND (target_answer_id IS NULL OR app.is_my_voice_answer(target_answer_id))));
CREATE POLICY appeals_resolve ON appeals FOR UPDATE
  USING (app.is_admin() OR company_id = app.current_company())
  WITH CHECK (app.is_admin() OR company_id = app.current_company());

-- الشركة بتغيّر الحالة والرد بس، باسم اللي رد، ومابتفتحش اعتراض اتقفل
CREATE OR REPLACE FUNCTION app.appeal_resolution_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, public AS $$
BEGIN
  IF app.is_admin() OR current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'resolved_by' - 'resolved_by_kind' - 'resolution_note' - 'resolved_at')
       <> (to_jsonb(OLD) - 'status' - 'resolved_by' - 'resolved_by_kind' - 'resolution_note' - 'resolved_at')
     OR OLD.status IN ('accepted','rejected')
     OR (OLD.status = 'in_review' AND NEW.status = 'submitted')
     OR (NEW.resolved_by IS NOT NULL AND NEW.resolved_by IS DISTINCT FROM app.current_user_id())
     OR (NEW.resolved_by_kind IS NOT NULL AND NEW.resolved_by_kind <> 'staff') THEN
    RAISE EXCEPTION 'appeal_change_not_allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_appeal_resolution BEFORE UPDATE ON appeals
  FOR EACH ROW EXECUTE FUNCTION app.appeal_resolution_guard();

DROP POLICY del_access ON deletion_requests;
CREATE POLICY deletion_read ON deletion_requests FOR SELECT
  USING (app.is_admin() OR candidate_id = app.current_candidate());
CREATE POLICY deletion_open ON deletion_requests FOR INSERT
  WITH CHECK (app.is_admin() OR (candidate_id = app.current_candidate()
              AND status = 'open' AND done_at IS NULL AND handled_by IS NULL));
CREATE POLICY deletion_handle ON deletion_requests FOR UPDATE
  USING (app.is_admin()) WITH CHECK (app.is_admin());

-- ---------------------------------------------------------------------
-- 10) مدير القسم (S14): الوظايف المتعيّن عليها بس، والموظفين اللي هو مديرهم بس
-- RESTRICTIVE = شرط إضافي فوق عزل الشركة، ومابيأثرش على أي دور تاني.
-- الإخفاء بيوصل لبيانات المرشحين لوحده لأن policies المرشح بتقرا من applications و talent_pool_entries.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.dept_manager_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT id FROM app.staff_users
   WHERE id = app.current_user_id() AND company_id = app.current_company() AND role = 'dept_manager'
$$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('jobs',                'id IN (SELECT s.job_id FROM app.staff_job_access s WHERE s.staff_id = (SELECT app.dept_manager_id()))'),
    ('job_requirements',    'job_id IN (SELECT s.job_id FROM app.staff_job_access s WHERE s.staff_id = (SELECT app.dept_manager_id()))'),
    ('screening_questions', 'job_id IN (SELECT s.job_id FROM app.staff_job_access s WHERE s.staff_id = (SELECT app.dept_manager_id()))'),
    ('applications',        'job_id IN (SELECT s.job_id FROM app.staff_job_access s WHERE s.staff_id = (SELECT app.dept_manager_id()))'),
    ('application_answers',        'EXISTS (SELECT 1 FROM app.applications a WHERE a.id = application_answers.application_id)'),
    ('application_status_history', 'EXISTS (SELECT 1 FROM app.applications a WHERE a.id = application_status_history.application_id)'),
    ('match_results',              'EXISTS (SELECT 1 FROM app.applications a WHERE a.id = match_results.application_id)'),
    ('voice_interviews',           'EXISTS (SELECT 1 FROM app.applications a WHERE a.id = voice_interviews.application_id)'),
    ('interviews',                 'EXISTS (SELECT 1 FROM app.applications a WHERE a.id = interviews.application_id)'),
    ('task_submissions',           'EXISTS (SELECT 1 FROM app.applications a WHERE a.id = task_submissions.application_id)'),
    ('decisions',                  'EXISTS (SELECT 1 FROM app.applications a WHERE a.id = decisions.application_id)'),
    ('requirement_checks',         'EXISTS (SELECT 1 FROM app.match_results m WHERE m.id = requirement_checks.match_result_id)'),
    ('voice_answers',              'EXISTS (SELECT 1 FROM app.voice_interviews v WHERE v.id = voice_answers.voice_interview_id)'),
    ('recording_access_log',       'EXISTS (SELECT 1 FROM app.voice_answers v WHERE v.id = recording_access_log.voice_answer_id)'),
    ('hire_outcomes',              'EXISTS (SELECT 1 FROM app.decisions d WHERE d.id = hire_outcomes.decision_id)'),
    ('employees',                  'manager_staff_id = (SELECT app.dept_manager_id())'),
    ('onboarding_items',           'EXISTS (SELECT 1 FROM app.employees e WHERE e.id = onboarding_items.employee_id)'),
    ('probation_decisions',        'EXISTS (SELECT 1 FROM app.employees e WHERE e.id = probation_decisions.employee_id)'),
    ('employee_document_access_log','EXISTS (SELECT 1 FROM app.onboarding_items i WHERE i.id = employee_document_access_log.item_id)'),
    ('offer_letters',       'false'),
    ('talent_pool_entries', 'false'),
    ('interest_checks',     'false'),
    ('appeals',             'false')
  ) AS v(tbl, cond) LOOP
    EXECUTE format('CREATE POLICY dept_scope ON app.%I AS RESTRICTIVE USING ((SELECT app.dept_manager_id()) IS NULL OR %s)',
                   r.tbl, r.cond);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- 11) بيانات التواصل (S6, T6)
-- الصلاحيات في PostgreSQL على الدور، وكل المستخدمين بيدخلوا بـ app_user، فالعمودين مقفولين
-- على الكل وبيتقروا من دوال بتفحص مين بيسأل.
-- مهم: أي عمود جديد في candidates لازم يتمنح SELECT باسمه، وإلا التطبيق مش هيقراه.
-- ---------------------------------------------------------------------
REVOKE SELECT ON candidates FROM app_user;
GRANT SELECT (id, full_name, phone_verified_at, city, area, job_search_status, original_acquisition_source, original_utm,
              data_updated_at, deletion_requested_at, anonymized_at, created_at, updated_at) ON candidates TO app_user;

CREATE OR REPLACE FUNCTION app.my_contact() RETURNS TABLE (phone_e164 text, email citext)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT c.phone_e164, c.email FROM app.candidates c WHERE c.id = app.current_candidate()
$$;

-- POST /company/applications/{id}/contact : صاحب الشركة ومسؤول التوظيف، من القايمة المختصرة وبعدها، وكل فتح بيتسجل
CREATE OR REPLACE FUNCTION app.unlock_contact(p_application uuid) RETURNS TABLE (phone_e164 text, email citext)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.applications;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff'
     OR coalesce(app.current_staff_role() NOT IN ('company_owner','recruiter'), true) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO a FROM app.applications WHERE id = p_application AND company_id = app.current_company() FOR UPDATE;
  IF a.id IS NULL
     OR EXISTS (SELECT 1 FROM app.candidates c WHERE c.id = a.candidate_id AND c.anonymized_at IS NOT NULL) THEN
    RAISE EXCEPTION 'application_not_found';
  END IF;
  IF a.status NOT IN ('shortlisted','interview_scheduled','offer','hired') THEN RAISE EXCEPTION 'contact_locked'; END IF;
  UPDATE app.applications SET contact_unlocked_at = now() WHERE id = a.id AND contact_unlocked_at IS NULL;
  -- entity = المرشح عشان يظهر له في «مين شاف بياناتي» (my_data_access)
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), a.company_id, 'contact.unlock', 'candidate', a.candidate_id);
  RETURN QUERY SELECT c.phone_e164, c.email FROM app.candidates c WHERE c.id = a.candidate_id;
END $$;

CREATE OR REPLACE FUNCTION app.admin_candidate_contact(p_candidate uuid, p_reason text DEFAULT NULL)
RETURNS TABLE (phone_e164 text, email citext)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin();
BEGIN
  INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id, reason)
  VALUES ('admin', adm, 'contact.unlock', 'candidate', p_candidate, p_reason);
  RETURN QUERY SELECT c.phone_e164, c.email FROM app.candidates c WHERE c.id = p_candidate;
END $$;

-- اللي بيبعت الرسايل (queue/cron بسياق system) بياخد عنوان رسالة واحدة موجودة لمرشح، مش أي مرشح
CREATE OR REPLACE FUNCTION app.notification_contact(p_notification uuid) RETURNS TABLE (phone_e164 text, email citext)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'system' THEN RAISE EXCEPTION 'forbidden'; END IF;
  RETURN QUERY SELECT c.phone_e164, c.email
    FROM app.notifications n JOIN app.candidates c ON c.id = n.recipient_id
   WHERE n.id = p_notification AND n.recipient_kind = 'candidate' AND c.anonymized_at IS NULL;
END $$;

-- ---------------------------------------------------------------------
-- صلاحيات التنفيذ
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.dept_manager_id(), app.is_my_voice_answer(uuid), app.my_contact(), app.unlock_contact(uuid),
      app.admin_candidate_contact(uuid, text), app.notification_contact(uuid) TO app_user;
