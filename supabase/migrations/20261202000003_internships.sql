-- =====================================================================
-- 003_internships.sql — التدريب المدفوع (Blueprint v1.6 القسم 10-هـ)
-- بيتشغل بعد schema.sql و 002_post_hire.sql. PostgreSQL 16.
--
-- القواعد اللي الملف ده بيفرضها:
--  * التدريب كيان مستقل عن الوظيفة (internships ≠ jobs)، بس بيستخدم نفس ملف المرشح والموافقات.
--  * التدريب مدفوع دايمًا: مكافأة > 0. الحد الأدنى بالرقم (internship_min_stipend) فاضي لحد
--    ما الدراسة القانونية والسوقية تخلص.
--  * البداية بالدفعات: تدريب من غير دفعة مقفول لحد ما الأدمن يفعّل open_internships_enabled.
--  * مايتنشرش من غير: مدرب حقيقي من الشركة بساعات أسبوعية، و3 مخرجات تعلّم قابلة للقياس
--    على الأقل، والتزام الشركة بالمكافأة، ومفيش إيقاف على الشركة.
--  * ممنوع شرط «سنين خبرة» في التدريب.
--  * الشركة بتدفع للمتدرب مباشرة. المنصة بتسجّل: الشركة تعلّم «اتدفع» (+ إثبات اختياري)،
--    والمتدرب يأكد أو يبلّغ. البلاغ تحت المراجعة مابيوقفش حاجة؛ الإيقاف بقرار أدمن مسبّب بس.
--  * مفيش عرض للجمهور قبل الإطلاق (internships_public_enabled) ولا لدفعة قبل ما يبقى فيها شركات منشورة.
--  * تكرار التدريب: ممنوع نفس الدفعة مرتين، وممنوع تدريب تاني في نفس الشركة ونفس القطاع
--    إلا باستثناء من الأدمن. (مش منع مطلق)
--  * تقييم المتدرب للتدريب مايتشافش فردي من الشركة؛ ملخص بس لما يبقى فيه 3 تقييمات أو أكتر.
--  * نهاية التدريب الكويسة بتتحول لدليل متحقق منه في ملف المرشح (fact_source = 'internship').
--  * التعيين نتيجة محتملة، مش وعد.
-- =====================================================================
SET search_path = app, public;

INSERT INTO platform_settings(key, value) VALUES
  ('open_internships_enabled',        'false'),
  ('internship_min_stipend',          'null'),   -- [بعد الدراسة القانونية والسوقية]
  ('intern_feedback_min_count',       '3'),
  ('internship_max_weeks',            '12'),
  ('internships_public_enabled',      'false'),  -- مايتعرضش للجمهور قبل تأكيد أول دفعة
  ('program_min_published_to_show',   '2')       -- الدفعة بتظهر لما يبقى فيها شركتين منشورين على الأقل
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app.setting_json(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT value FROM app.platform_settings WHERE key = p_key
$$;

-- الإطلاق العام للتدريب. قبله: مفيش دفعات ولا تدريبات ظاهرة لأي حد غير الأدمن وموظفي الشركات
-- (والـ API بيرجّع 404 not_launched لصفحات التدريب العامة).
CREATE OR REPLACE FUNCTION app.internships_launched() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT coalesce((app.setting_json('internships_public_enabled') #>> '{}')::boolean, false)
$$;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
CREATE TYPE program_status        AS ENUM ('draft','recruiting','running','completed','cancelled');
CREATE TYPE internship_status     AS ENUM ('draft','published','closed','cancelled');
CREATE TYPE intern_app_status     AS ENUM ('submitted','shortlisted','accepted','rejected','withdrawn');
CREATE TYPE placement_status      AS ENUM ('pending_terms','active','completed','ended_early');
CREATE TYPE placement_outcome     AS ENUM ('job_offer','recommendation','completed_no_offer','ended_early');
CREATE TYPE stipend_status        AS ENUM ('due','marked_paid','confirmed','disputed','resolved');
CREATE TYPE deliverable_kind      AS ENUM ('training','commercial');
CREATE TYPE stipend_method        AS ENUM ('bank_transfer','instapay','wallet','cash');

-- ---------------------------------------------------------------------
-- Programs (الدفعات) — المنصة بتديرها
-- ---------------------------------------------------------------------
CREATE TABLE internship_programs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             text NOT NULL UNIQUE,
  title            text NOT NULL,                         -- مثال: دفعة صناع المحتوى بالـ AI
  category         job_category NOT NULL,
  starts_on        date NOT NULL,
  weeks            smallint NOT NULL CHECK (weeks BETWEEN 4 AND 12),
  max_companies    smallint NOT NULL CHECK (max_companies BETWEEN 1 AND 20),
  max_interns      smallint NOT NULL CHECK (max_interns BETWEEN 1 AND 100),
  shared_session   text,                                  -- الجلسة الأسبوعية المشتركة
  status           program_status NOT NULL DEFAULT 'draft',
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Internships
-- ---------------------------------------------------------------------
CREATE TABLE internships (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  program_id              uuid REFERENCES internship_programs(id),
  category                job_category NOT NULL,
  title                   text NOT NULL,
  description             text NOT NULL,
  city                    text,
  workplace               workplace_type NOT NULL,
  hours_per_week          smallint NOT NULL CHECK (hours_per_week BETWEEN 5 AND 48),
  starts_on               date NOT NULL,
  weeks                   smallint NOT NULL CHECK (weeks BETWEEN 4 AND 12),
  seats                   smallint NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 10),
  stipend_monthly         numeric(10,2) NOT NULL CHECK (stipend_monthly > 0),   -- مفيش تدريب ببلاش
  stipend_basis           salary_basis NOT NULL DEFAULT 'net',                  -- المتدرب بيشوف الصافي
  stipend_method          stipend_method NOT NULL,
  mentor_staff_id         uuid NOT NULL REFERENCES staff_users(id),
  mentor_hours_per_week   numeric(4,1) NOT NULL CHECK (mentor_hours_per_week >= 1),
  mentor_background       text NOT NULL CHECK (length(mentor_background) >= 20),  -- خبرته في التخصص
  entry_task              text NOT NULL,                  -- مهمة دخول قصيرة ومش تجارية
  entry_task_minutes      smallint NOT NULL CHECK (entry_task_minutes BETWEEN 10 AND 90),
  company_commitment_at   timestamptz,                    -- موافقة الشركة على التزام المكافأة والإشراف
  status                  internship_status NOT NULL DEFAULT 'draft',
  published_at            timestamptz,
  created_by              uuid NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON internships(company_id, status);
CREATE INDEX ON internships(program_id);
CREATE TRIGGER trg_internships_upd BEFORE UPDATE ON internships FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- خطة التعلّم: مخرجات قابلة للقياس
CREATE TABLE internship_outcomes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  internship_id   uuid NOT NULL REFERENCES internships(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  week_from       smallint NOT NULL CHECK (week_from >= 1),
  week_to         smallint NOT NULL,
  title           text NOT NULL,                          -- مثال: Content Calendar لشهر
  deliverable     text NOT NULL CHECK (length(deliverable) >= 10),   -- هيتسلّم إيه بالظبط
  CHECK (week_to >= week_from)
);
CREATE INDEX ON internship_outcomes(internship_id);

-- شروط التدريب: مفيش «خبرة»
CREATE TABLE internship_requirements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  internship_id   uuid NOT NULL REFERENCES internships(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind            requirement_kind NOT NULL,
  fact_type       fact_type NOT NULL CONSTRAINT no_experience_requirement CHECK (fact_type <> 'experience'),
  text            text NOT NULL
);

-- إيقاف نشر التدريبات لشركة (شكوى مكافأة / مراجعة استغلال / أدمن)
CREATE TABLE company_internship_holds (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  reason       text NOT NULL CHECK (reason IN ('stipend_dispute','exploitation_review','admin')),
  -- البلاغ مابيوقفش حاجة لوحده: under_review ← قرار أدمن مسبّب (active = إيقاف، dismissed = مرفوض)
  status       text NOT NULL DEFAULT 'under_review' CHECK (status IN ('under_review','active','dismissed')),
  source_id    uuid,
  note         text,
  decided_by   uuid,
  decided_at   timestamptz,
  decision_note text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  lifted_at    timestamptz,
  lifted_by    uuid,
  lift_note    text,
  CHECK (lifted_at IS NULL OR (lifted_by IS NOT NULL AND lift_note IS NOT NULL)),
  CHECK (status = 'under_review' OR (decided_by IS NOT NULL AND length(coalesce(decision_note,'')) >= 10))
);
CREATE INDEX ON company_internship_holds(company_id) WHERE lifted_at IS NULL;

CREATE OR REPLACE FUNCTION app.company_on_internship_hold(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.company_internship_holds WHERE company_id = p_company AND status = 'active' AND lifted_at IS NULL)
$$;

-- بوابة النشر
CREATE OR REPLACE FUNCTION app.internship_publish_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE minv jsonb; pr app.internship_programs;
BEGIN
  IF NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published' THEN
    IF app.company_on_internship_hold(NEW.company_id) THEN RAISE EXCEPTION 'company_internships_on_hold'; END IF;
    IF NEW.company_commitment_at IS NULL THEN RAISE EXCEPTION 'company_commitment_required'; END IF;
    IF (SELECT count(*) FROM app.internship_outcomes WHERE internship_id = NEW.id) < 3 THEN
      RAISE EXCEPTION 'learning_plan_needs_3_outcomes';
    END IF;
    IF EXISTS (SELECT 1 FROM app.internship_outcomes WHERE internship_id = NEW.id AND week_to > NEW.weeks) THEN
      RAISE EXCEPTION 'learning_outcome_outside_duration';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.staff_users WHERE id = NEW.mentor_staff_id AND company_id = NEW.company_id AND status = 'active') THEN
      RAISE EXCEPTION 'mentor_must_be_active_company_staff';
    END IF;
    minv := app.setting_json('internship_min_stipend');
    IF minv IS NOT NULL AND jsonb_typeof(minv) = 'number' AND NEW.stipend_monthly < (minv #>> '{}')::numeric THEN
      RAISE EXCEPTION 'stipend_below_platform_minimum';
    END IF;
    IF NEW.program_id IS NULL THEN
      IF coalesce((app.setting_json('open_internships_enabled') #>> '{}')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'open_internships_not_enabled';
      END IF;
    ELSE
      SELECT * INTO pr FROM app.internship_programs WHERE id = NEW.program_id;
      IF pr.status <> 'recruiting' THEN RAISE EXCEPTION 'program_not_recruiting'; END IF;
      IF NEW.category <> pr.category OR NEW.weeks <> pr.weeks OR NEW.starts_on <> pr.starts_on THEN
        RAISE EXCEPTION 'internship_must_match_program';
      END IF;
      IF (SELECT count(DISTINCT company_id) FROM app.internships
           WHERE program_id = pr.id AND status = 'published' AND company_id <> NEW.company_id) >= pr.max_companies THEN
        RAISE EXCEPTION 'program_full';
      END IF;
    END IF;
    NEW.published_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_internship_publish BEFORE UPDATE OF status ON internships FOR EACH ROW EXECUTE FUNCTION app.internship_publish_gate();
CREATE TRIGGER trg_internship_publish_ins BEFORE INSERT ON internships FOR EACH ROW
  WHEN (NEW.status <> 'draft') EXECUTE FUNCTION app.internship_publish_gate();

-- ---------------------------------------------------------------------
-- Applications
-- ---------------------------------------------------------------------
CREATE TABLE internship_applications (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  internship_id            uuid NOT NULL REFERENCES internships(id) ON DELETE CASCADE,
  company_id               uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  candidate_id             uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  status                   intern_app_status NOT NULL DEFAULT 'submitted',
  motivation               text,                           -- ليه التدريب ده
  entry_task_answer        text,
  entry_task_submitted_at  timestamptz,
  decided_by               uuid,
  reason_code              text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, internship_id),
  CHECK (status <> 'rejected' OR (decided_by IS NOT NULL AND reason_code IS NOT NULL))
);
CREATE INDEX ON internship_applications(company_id, status);
CREATE TRIGGER trg_intern_apps_upd BEFORE UPDATE ON internship_applications FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE OR REPLACE FUNCTION app.intern_app_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE i app.internships;
BEGIN
  SELECT * INTO i FROM app.internships WHERE id = NEW.internship_id;
  NEW.company_id := i.company_id;
  IF TG_OP = 'INSERT' THEN
    IF i.status <> 'published' THEN RAISE EXCEPTION 'internship_not_open'; END IF;
    IF NOT app.has_consent(NEW.candidate_id, 'application_processing') THEN RAISE EXCEPTION 'consent_required'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_intern_app_rules BEFORE INSERT ON internship_applications FOR EACH ROW EXECUTE FUNCTION app.intern_app_rules();

-- ---------------------------------------------------------------------
-- Placements (المتدرب اتقبل)
-- ---------------------------------------------------------------------
CREATE TABLE internship_placements (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id           uuid NOT NULL UNIQUE REFERENCES internship_applications(id) ON DELETE CASCADE,
  internship_id            uuid NOT NULL REFERENCES internships(id) ON DELETE CASCADE,
  program_id               uuid REFERENCES internship_programs(id),
  company_id               uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  candidate_id             uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  category                 job_category NOT NULL,
  mentor_staff_id          uuid NOT NULL REFERENCES staff_users(id),
  starts_on                date NOT NULL,
  ends_on                  date NOT NULL,                  -- آخر يوم (شامل)
  stipend_monthly          numeric(10,2) NOT NULL CHECK (stipend_monthly > 0),
  status                   placement_status NOT NULL DEFAULT 'pending_terms',
  terms_accepted_at        timestamptz,                    -- المتدرب شاف المكافأة والمواعيد ووافق
  outcome                  placement_outcome,
  recommendation           text,
  outcome_note             text,
  completed_by             uuid,
  completed_at             timestamptz,
  repeat_exception_by      uuid,                           -- استثناء تكرار من الأدمن
  repeat_exception_note    text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on > starts_on),
  CHECK (status = 'pending_terms' OR terms_accepted_at IS NOT NULL),
  CHECK ((status IN ('completed','ended_early')) = (outcome IS NOT NULL)),
  CHECK (outcome IS DISTINCT FROM 'recommendation' OR length(coalesce(recommendation,'')) >= 30),
  CHECK (repeat_exception_by IS NULL OR repeat_exception_note IS NOT NULL)
);
CREATE INDEX ON internship_placements(company_id, status);
CREATE INDEX ON internship_placements(candidate_id);
-- نفس الدفعة مرة واحدة بس
CREATE UNIQUE INDEX placement_once_per_program ON internship_placements(candidate_id, program_id) WHERE program_id IS NOT NULL;

CREATE OR REPLACE FUNCTION app.placement_repeat_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NEW.repeat_exception_by IS NULL AND EXISTS (
       SELECT 1 FROM app.internship_placements p
        WHERE p.candidate_id = NEW.candidate_id AND p.company_id = NEW.company_id
          AND p.category = NEW.category AND p.id <> NEW.id) THEN
    RAISE EXCEPTION 'repeat_internship_needs_admin_exception';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_placement_repeat BEFORE INSERT ON internship_placements FOR EACH ROW EXECUTE FUNCTION app.placement_repeat_rule();

-- ---------------------------------------------------------------------
-- Stipend accountability
-- ---------------------------------------------------------------------
CREATE TABLE stipend_payments (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  placement_id           uuid NOT NULL REFERENCES internship_placements(id) ON DELETE CASCADE,
  company_id             uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  candidate_id           uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  period_no              smallint NOT NULL,
  amount                 numeric(10,2) NOT NULL CHECK (amount > 0),
  due_on                 date NOT NULL,
  status                 stipend_status NOT NULL DEFAULT 'due',
  company_marked_paid_at timestamptz,
  company_marked_by      uuid,
  proof_storage_key      text,                            -- إثبات تحويل (اختياري)
  intern_confirmed_at    timestamptz,
  disputed_at            timestamptz,
  dispute_note           text,
  resolved_by            uuid,
  resolved_at            timestamptz,
  resolution_note        text,
  UNIQUE (placement_id, period_no),
  CHECK (status <> 'confirmed' OR intern_confirmed_at IS NOT NULL),
  CHECK (status <> 'disputed' OR (disputed_at IS NOT NULL AND dispute_note IS NOT NULL)),
  CHECK (status <> 'resolved' OR (resolved_by IS NOT NULL AND resolution_note IS NOT NULL))
);
CREATE INDEX ON stipend_payments(due_on) WHERE status IN ('due','marked_paid');

-- ---------------------------------------------------------------------
-- Mentor reviews (كل أسبوعين) + deliverables + intern feedback
-- ---------------------------------------------------------------------
CREATE TABLE mentor_reviews (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  placement_id   uuid NOT NULL REFERENCES internship_placements(id) ON DELETE CASCADE,
  company_id     uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  week_no        smallint NOT NULL,
  due_on         date NOT NULL,
  rating         probation_rating,
  note           text,
  reviewer_id    uuid,
  submitted_at   timestamptz,
  UNIQUE (placement_id, week_no),
  CHECK ((submitted_at IS NULL) = (rating IS NULL)),
  CHECK (submitted_at IS NULL OR (reviewer_id IS NOT NULL AND length(coalesce(note,'')) >= 10))
);

CREATE TABLE internship_deliverables (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  placement_id         uuid NOT NULL REFERENCES internship_placements(id) ON DELETE CASCADE,
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  candidate_id         uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  outcome_id           uuid REFERENCES internship_outcomes(id),
  title                text NOT NULL,
  kind                 deliverable_kind NOT NULL DEFAULT 'training',   -- تدريبي ولا شغل تجاري للشركة
  link_or_key          text NOT NULL,
  submitted_at         timestamptz NOT NULL DEFAULT now(),
  mentor_feedback      text,
  accepted             boolean,
  reviewed_by          uuid,
  reviewed_at          timestamptz,
  portfolio_allowed    boolean NOT NULL DEFAULT false,  -- إذن الشركة إنه يظهر في البورتفوليو
  CHECK (accepted IS NULL OR (reviewed_by IS NOT NULL AND mentor_feedback IS NOT NULL))
);
CREATE INDEX ON internship_deliverables(placement_id);

CREATE TABLE intern_feedback (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  placement_id         uuid NOT NULL UNIQUE REFERENCES internship_placements(id) ON DELETE CASCADE,
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  candidate_id         uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  learned              smallint NOT NULL CHECK (learned BETWEEN 1 AND 5),
  paid_on_time         text NOT NULL CHECK (paid_on_time IN ('yes','partly','no')),
  mentor_available     smallint NOT NULL CHECK (mentor_available BETWEEN 1 AND 5),
  tasks_matched_plan   smallint NOT NULL CHECK (tasks_matched_plan BETWEEN 1 AND 5),
  comment              text,
  submitted_at         timestamptz NOT NULL DEFAULT now()
);

-- جدول المكافآت: دفعة كل 30 يوم من البداية، والأخيرة بالنسبة، ومفيش دفعة بعد آخر يوم
CREATE OR REPLACE FUNCTION app.stipend_schedule(p_starts date, p_weeks int, p_monthly numeric)
RETURNS TABLE (period_no int, amount numeric, due_on date)
LANGUAGE sql IMMUTABLE AS $$
  WITH n AS (SELECT ceil(p_weeks * 7 / 30.0)::int AS n)
  SELECT k, CASE WHEN k < n.n THEN p_monthly
                 ELSE round(p_monthly * least(1.0, (p_weeks * 7 - (n.n - 1) * 30) / 30.0), 2) END,
         least(p_starts + 30 * k - 1, p_starts + p_weeks * 7 - 1)
  FROM n, generate_series(1, n.n) k
$$;

-- ---------------------------------------------------------------------
-- Functions: company side
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.can_manage_placement(p_placement uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT app.is_admin() OR EXISTS (
    SELECT 1 FROM app.internship_placements p
     WHERE p.id = p_placement AND p.company_id = app.current_company()
       AND (app.current_staff_role() IN ('company_owner','recruiter') OR p.mentor_staff_id = app.current_user_id()))
$$;

CREATE OR REPLACE FUNCTION app.accept_intern(p_application uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a app.internship_applications; i app.internships; pl uuid; n int; k int; w int; ends date;
BEGIN
  SELECT * INTO a FROM app.internship_applications WHERE id = p_application FOR UPDATE;
  IF a.id IS NULL OR a.company_id IS DISTINCT FROM app.current_company()
     OR app.current_staff_role() NOT IN ('company_owner','recruiter') THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF a.status NOT IN ('submitted','shortlisted') THEN RAISE EXCEPTION 'application_not_acceptable (%)', a.status; END IF;
  SELECT * INTO i FROM app.internships WHERE id = a.internship_id;
  IF (SELECT count(*) FROM app.internship_placements WHERE internship_id = i.id) >= i.seats THEN RAISE EXCEPTION 'no_seats_left'; END IF;
  ends := i.starts_on + i.weeks * 7 - 1;
  UPDATE app.internship_applications SET status = 'accepted', decided_by = app.current_user_id() WHERE id = a.id;
  INSERT INTO app.internship_placements(application_id, internship_id, program_id, company_id, candidate_id, category,
                                        mentor_staff_id, starts_on, ends_on, stipend_monthly)
  VALUES (a.id, i.id, i.program_id, i.company_id, a.candidate_id, i.category, i.mentor_staff_id, i.starts_on, ends, i.stipend_monthly)
  RETURNING id INTO pl;
  -- المكافأة: دفعة كل شهر من البداية، وعددها = الشهور اللي التدريب بيغطيها
  INSERT INTO app.stipend_payments(placement_id, company_id, candidate_id, period_no, amount, due_on)
  SELECT pl, i.company_id, a.candidate_id, sc.period_no, sc.amount, sc.due_on
  FROM app.stipend_schedule(i.starts_on, i.weeks, i.stipend_monthly) sc;
  -- تقييم المدرب كل أسبوعين
  w := 2;
  WHILE w <= i.weeks LOOP
    INSERT INTO app.mentor_reviews(placement_id, company_id, week_no, due_on) VALUES (pl, i.company_id, w, i.starts_on + w * 7 - 1);
    w := w + 2;
  END LOOP;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), i.company_id, 'intern.accept', 'internship_placement', pl);
  RETURN pl;
END $$;

CREATE OR REPLACE FUNCTION app.company_mark_stipend_paid(p_payment uuid, p_proof_key text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE s app.stipend_payments;
BEGIN
  SELECT * INTO s FROM app.stipend_payments WHERE id = p_payment FOR UPDATE;
  IF s.id IS NULL OR s.company_id IS DISTINCT FROM app.current_company()
     OR app.current_staff_role() NOT IN ('company_owner','recruiter') THEN RAISE EXCEPTION 'payment_not_found'; END IF;
  IF s.status NOT IN ('due','disputed') THEN RAISE EXCEPTION 'payment_not_markable (%)', s.status; END IF;
  UPDATE app.stipend_payments SET status = 'marked_paid', company_marked_paid_at = now(),
         company_marked_by = app.current_user_id(), proof_storage_key = coalesce(p_proof_key, proof_storage_key)
   WHERE id = s.id;
END $$;

CREATE OR REPLACE FUNCTION app.complete_placement(p_placement uuid, p_outcome placement_outcome,
                                                  p_recommendation text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE p app.internship_placements; i app.internships; d record;
BEGIN
  IF NOT app.can_manage_placement(p_placement) THEN RAISE EXCEPTION 'placement_not_found'; END IF;
  SELECT * INTO p FROM app.internship_placements WHERE id = p_placement FOR UPDATE;
  IF p.status <> 'active' THEN RAISE EXCEPTION 'placement_not_active (%)', p.status; END IF;
  SELECT * INTO i FROM app.internships WHERE id = p.internship_id;
  UPDATE app.internship_placements
     SET status = CASE WHEN p_outcome = 'ended_early' THEN 'ended_early'::placement_status ELSE 'completed'::placement_status END,
         outcome = p_outcome, recommendation = p_recommendation, outcome_note = p_note,
         completed_by = app.current_user_id(), completed_at = now()
   WHERE id = p.id;
  -- الدليل في ملف المرشح (متحقق منه من المدرب)
  IF p_outcome IN ('job_offer','recommendation','completed_no_offer') THEN
    INSERT INTO app.profile_facts(candidate_id, fact_type, value, source, status, verifiable)
    VALUES (p.candidate_id, 'other',
            jsonb_build_object('kind','internship','title', i.title, 'company_id', p.company_id,
                               'weeks', i.weeks, 'outcome', p_outcome, 'recommendation', p_recommendation),
            'internship', 'verified', true);
    FOR d IN SELECT * FROM app.internship_deliverables WHERE placement_id = p.id AND accepted AND portfolio_allowed LOOP
      INSERT INTO app.profile_facts(candidate_id, fact_type, value, source, status, verifiable)
      VALUES (p.candidate_id, 'skill',
              jsonb_build_object('kind','internship_deliverable','title', d.title, 'deliverable_kind', d.kind,
                                 'link', d.link_or_key, 'mentor_feedback', d.mentor_feedback),
              'internship', 'verified', true);
    END LOOP;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- Functions: intern side (candidate session)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.intern_accept_terms(p_placement uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE p app.internship_placements;
BEGIN
  SELECT * INTO p FROM app.internship_placements WHERE id = p_placement FOR UPDATE;
  IF p.id IS NULL OR app.current_candidate() IS NULL OR p.candidate_id IS DISTINCT FROM app.current_candidate() THEN
    RAISE EXCEPTION 'placement_not_found'; END IF;
  IF p.status <> 'pending_terms' THEN RAISE EXCEPTION 'terms_already_handled'; END IF;
  UPDATE app.internship_placements SET status = 'active', terms_accepted_at = now() WHERE id = p.id;
END $$;

CREATE OR REPLACE FUNCTION app.intern_confirm_stipend(p_payment uuid, p_received boolean, p_note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE s app.stipend_payments;
BEGIN
  SELECT * INTO s FROM app.stipend_payments WHERE id = p_payment FOR UPDATE;
  IF s.id IS NULL OR app.current_candidate() IS NULL OR s.candidate_id IS DISTINCT FROM app.current_candidate() THEN
    RAISE EXCEPTION 'payment_not_found'; END IF;
  IF s.status NOT IN ('due','marked_paid') THEN RAISE EXCEPTION 'payment_already_closed (%)', s.status; END IF;
  IF p_received THEN
    UPDATE app.stipend_payments SET status = 'confirmed', intern_confirmed_at = now() WHERE id = s.id;
  ELSE
    IF s.due_on > current_date AND s.status = 'due' THEN RAISE EXCEPTION 'payment_not_due_yet'; END IF;
    UPDATE app.stipend_payments SET status = 'disputed', disputed_at = now(),
           dispute_note = coalesce(nullif(p_note,''), 'لم تصل المكافأة') WHERE id = s.id;
    -- بلاغ تحت المراجعة: مابيوقفش الشركة لحد قرار أدمن مسبّب
    INSERT INTO app.company_internship_holds(company_id, reason, status, source_id, note)
    VALUES (s.company_id, 'stipend_dispute', 'under_review', s.id, 'بلاغ عدم وصول مكافأة');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.intern_submit_deliverable(p_placement uuid, p_title text, p_link text,
                                                         p_outcome uuid DEFAULT NULL, p_kind deliverable_kind DEFAULT 'training') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE p app.internship_placements; id_ uuid;
BEGIN
  SELECT * INTO p FROM app.internship_placements WHERE id = p_placement;
  IF p.id IS NULL OR app.current_candidate() IS NULL OR p.candidate_id IS DISTINCT FROM app.current_candidate() THEN
    RAISE EXCEPTION 'placement_not_found'; END IF;
  IF p.status <> 'active' THEN RAISE EXCEPTION 'placement_not_active'; END IF;
  IF p_outcome IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.internship_outcomes WHERE id = p_outcome AND internship_id = p.internship_id) THEN
    RAISE EXCEPTION 'outcome_not_in_plan'; END IF;
  INSERT INTO app.internship_deliverables(placement_id, company_id, candidate_id, outcome_id, title, kind, link_or_key)
  VALUES (p.id, p.company_id, p.candidate_id, p_outcome, p_title, p_kind, p_link) RETURNING id INTO id_;
  RETURN id_;
END $$;

CREATE OR REPLACE FUNCTION app.intern_submit_feedback(p_placement uuid, p_learned int, p_paid_on_time text,
                                                      p_mentor_available int, p_tasks_matched_plan int, p_comment text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE p app.internship_placements;
BEGIN
  SELECT * INTO p FROM app.internship_placements WHERE id = p_placement;
  IF p.id IS NULL OR app.current_candidate() IS NULL OR p.candidate_id IS DISTINCT FROM app.current_candidate() THEN
    RAISE EXCEPTION 'placement_not_found'; END IF;
  IF p.status = 'pending_terms' THEN RAISE EXCEPTION 'placement_not_started'; END IF;
  INSERT INTO app.intern_feedback(placement_id, company_id, candidate_id, learned, paid_on_time, mentor_available, tasks_matched_plan, comment)
  VALUES (p.id, p.company_id, p.candidate_id, p_learned, p_paid_on_time, p_mentor_available, p_tasks_matched_plan, p_comment);
END $$;

-- ملخص التقييمات للشركة: أرقام مجمعة بس، ومن 3 تقييمات أو أكتر
CREATE OR REPLACE FUNCTION app.my_internship_feedback_summary()
RETURNS TABLE (responses int, learned_avg numeric, mentor_available_avg numeric, tasks_matched_avg numeric, paid_on_time_pct numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT count(*)::int, round(avg(learned),1), round(avg(mentor_available),1), round(avg(tasks_matched_plan),1),
         round(100.0 * avg((paid_on_time = 'yes')::int), 0)
  FROM app.intern_feedback
  WHERE company_id = app.current_company() AND app.current_company() IS NOT NULL
  HAVING count(*) >= app.setting_int('intern_feedback_min_count', 3)
$$;

-- لوحة إشارات الأدمن (مؤشرات مجمعة؛ مفيش مؤشر لوحده بيحكم)
CREATE OR REPLACE FUNCTION app.admin_internship_company_signals()
RETURNS TABLE (company_id uuid, interns int, stipends_due int, stipends_confirmed int, stipend_disputes int,
               mentor_reviews_due int, mentor_reviews_done int, feedback_n int, learned_avg numeric,
               job_offers int, open_holds int, reports_under_review int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NOT app.is_admin() THEN RAISE EXCEPTION 'admin_only'; END IF;
  RETURN QUERY
  SELECT c.id,
    (SELECT count(*)::int FROM app.internship_placements p WHERE p.company_id = c.id),
    (SELECT count(*)::int FROM app.stipend_payments s WHERE s.company_id = c.id AND s.due_on <= current_date),
    (SELECT count(*)::int FROM app.stipend_payments s WHERE s.company_id = c.id AND s.status = 'confirmed'),
    (SELECT count(*)::int FROM app.stipend_payments s WHERE s.company_id = c.id AND s.disputed_at IS NOT NULL),
    (SELECT count(*)::int FROM app.mentor_reviews m WHERE m.company_id = c.id AND m.due_on <= current_date),
    (SELECT count(*)::int FROM app.mentor_reviews m WHERE m.company_id = c.id AND m.submitted_at IS NOT NULL),
    (SELECT count(*)::int FROM app.intern_feedback f WHERE f.company_id = c.id),
    (SELECT round(avg(f.learned),1) FROM app.intern_feedback f WHERE f.company_id = c.id),
    (SELECT count(*)::int FROM app.internship_placements p WHERE p.company_id = c.id AND p.outcome = 'job_offer'),
    (SELECT count(*)::int FROM app.company_internship_holds h WHERE h.company_id = c.id AND h.status = 'active' AND h.lifted_at IS NULL),
    (SELECT count(*)::int FROM app.company_internship_holds h WHERE h.company_id = c.id AND h.status = 'under_review')
  FROM app.companies c
  WHERE EXISTS (SELECT 1 FROM app.internships i WHERE i.company_id = c.id);
END $$;

CREATE OR REPLACE FUNCTION app.admin_decide_internship_report(p_hold uuid, p_uphold boolean, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NOT app.is_admin() THEN RAISE EXCEPTION 'admin_only'; END IF;
  UPDATE app.company_internship_holds
     SET status = CASE WHEN p_uphold THEN 'active' ELSE 'dismissed' END,
         decided_by = app.current_user_id(), decided_at = now(), decision_note = p_note
   WHERE id = p_hold AND status = 'under_review';
  IF NOT FOUND THEN RAISE EXCEPTION 'report_not_under_review'; END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id, reason)
  VALUES ('admin', app.current_user_id(), CASE WHEN p_uphold THEN 'internship_report.uphold' ELSE 'internship_report.dismiss' END,
          'company_internship_hold', p_hold, p_note);
END $$;

CREATE OR REPLACE FUNCTION app.admin_lift_internship_hold(p_hold uuid, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NOT app.is_admin() THEN RAISE EXCEPTION 'admin_only'; END IF;
  UPDATE app.company_internship_holds SET lifted_at = now(), lifted_by = app.current_user_id(), lift_note = p_note
   WHERE id = p_hold AND status = 'active' AND lifted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'hold_not_active'; END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id, reason)
  VALUES ('admin', app.current_user_id(), 'internship_hold.lift', 'company_internship_hold', p_hold, p_note);
END $$;

-- الدفعات والتدريبات المنشورة للعامة (من غير حقول الشركة الخاصة)
CREATE OR REPLACE FUNCTION app.public_internship_list()
RETURNS TABLE (id uuid, program_slug text, program_title text, category job_category, title text, description text,
               city text, workplace workplace_type, hours_per_week smallint, starts_on date, weeks smallint,
               stipend_monthly numeric, stipend_basis salary_basis, stipend_total numeric, seats_left int,
               company_name text, entry_task_minutes smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT i.id, pr.slug, pr.title, i.category, i.title, i.description, i.city, i.workplace, i.hours_per_week,
         i.starts_on, i.weeks, i.stipend_monthly, i.stipend_basis,
         (SELECT sum(amount) FROM app.stipend_schedule(i.starts_on, i.weeks, i.stipend_monthly)),
         (i.seats - (SELECT count(*) FROM app.internship_placements p WHERE p.internship_id = i.id))::int,
         c.name, i.entry_task_minutes
  FROM app.internships i JOIN app.companies c ON c.id = i.company_id
  LEFT JOIN app.internship_programs pr ON pr.id = i.program_id
  WHERE i.status = 'published' AND c.status = 'active'
    -- مفيش عرض للجمهور قبل الإطلاق، والدفعة بتظهر لما يبقى فيها شركات حقيقية منشورة
    AND app.internships_launched()
    AND (i.program_id IS NULL OR (SELECT count(DISTINCT x.company_id) FROM app.internships x
                                   WHERE x.program_id = i.program_id AND x.status = 'published')
                                  >= app.setting_int('program_min_published_to_show', 2))
$$;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
ALTER TABLE internship_programs ENABLE ROW LEVEL SECURITY; ALTER TABLE internship_programs FORCE ROW LEVEL SECURITY;
CREATE POLICY programs_read ON internship_programs FOR SELECT
  USING (app.is_admin() OR app.current_company() IS NOT NULL OR app.internships_launched());
CREATE POLICY programs_admin ON internship_programs FOR ALL USING (app.is_admin()) WITH CHECK (app.is_admin());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['internships','internship_outcomes','internship_requirements'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY company_isolation ON app.%I
                     USING (app.is_admin() OR company_id = app.current_company())
                     WITH CHECK (app.is_admin() OR (company_id = app.current_company()
                                 AND app.current_staff_role() IN ('company_owner','recruiter')))$p$, t);
  END LOOP;
END $$;

ALTER TABLE company_internship_holds ENABLE ROW LEVEL SECURITY; ALTER TABLE company_internship_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY holds_read ON company_internship_holds FOR SELECT USING (app.is_admin() OR company_id = app.current_company());

ALTER TABLE internship_applications ENABLE ROW LEVEL SECURITY; ALTER TABLE internship_applications FORCE ROW LEVEL SECURITY;
CREATE POLICY intern_apps_access ON internship_applications
  USING (app.is_admin() OR company_id = app.current_company() OR candidate_id = app.current_candidate())
  WITH CHECK (app.is_admin() OR candidate_id = app.current_candidate()
              OR (company_id = app.current_company() AND app.current_staff_role() IN ('company_owner','recruiter')));

-- المتدرب + الشركة (صاحب الشركة/التوظيف كله، والمدرب للي بيدرّبهم بس)
ALTER TABLE internship_placements ENABLE ROW LEVEL SECURITY; ALTER TABLE internship_placements FORCE ROW LEVEL SECURITY;
CREATE POLICY placements_read ON internship_placements FOR SELECT USING (
  app.is_admin() OR candidate_id = app.current_candidate()
  OR (company_id = app.current_company() AND (app.current_staff_role() IN ('company_owner','recruiter') OR mentor_staff_id = app.current_user_id())));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stipend_payments','internship_deliverables'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY read_access ON app.%I FOR SELECT USING (
       app.is_admin() OR candidate_id = app.current_candidate() OR app.can_manage_placement(placement_id))$p$, t);
  END LOOP;
END $$;
-- المدرب/HR بيراجعوا التسليمات
CREATE POLICY deliverables_review ON internship_deliverables FOR UPDATE
  USING (app.can_manage_placement(placement_id))
  WITH CHECK (app.can_manage_placement(placement_id) AND (reviewed_by IS NULL OR reviewed_by = app.current_user_id()));

ALTER TABLE mentor_reviews ENABLE ROW LEVEL SECURITY; ALTER TABLE mentor_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY mentor_reviews_read ON mentor_reviews FOR SELECT USING (
  app.is_admin() OR app.can_manage_placement(placement_id)
  OR EXISTS (SELECT 1 FROM app.internship_placements p WHERE p.id = mentor_reviews.placement_id AND p.candidate_id = app.current_candidate()));
CREATE POLICY mentor_reviews_write ON mentor_reviews FOR UPDATE
  USING (app.can_manage_placement(placement_id))
  WITH CHECK (app.can_manage_placement(placement_id) AND (reviewer_id IS NULL OR reviewer_id = app.current_user_id()));

-- تقييم المتدرب: الشركة مابتشوفش الصفوف خالص (ملخص من دالة بس)
ALTER TABLE intern_feedback ENABLE ROW LEVEL SECURITY; ALTER TABLE intern_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY feedback_read ON intern_feedback FOR SELECT USING (app.is_admin() OR candidate_id = app.current_candidate());

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
GRANT SELECT ON internship_programs TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON internships, internship_outcomes, internship_requirements TO app_user;
GRANT SELECT ON company_internship_holds, internship_placements, stipend_payments, mentor_reviews, intern_feedback TO app_user;
GRANT UPDATE (rating, note, reviewer_id, submitted_at) ON mentor_reviews TO app_user;
GRANT SELECT ON internship_deliverables TO app_user;
GRANT UPDATE (mentor_feedback, accepted, reviewed_by, reviewed_at, portfolio_allowed) ON internship_deliverables TO app_user;
GRANT SELECT, INSERT ON internship_applications TO app_user;
GRANT UPDATE (status, decided_by, reason_code, motivation, entry_task_answer, entry_task_submitted_at) ON internship_applications TO app_user;
-- الحالة 'accepted' بتتعمل من accept_intern بس
CREATE OR REPLACE FUNCTION app.intern_app_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'accepted' AND OLD.status <> 'accepted' AND current_user NOT IN
     (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'app.internship_applications'::regclass) THEN
    RAISE EXCEPTION 'use_accept_intern';
  END IF;
  IF NEW.status = 'withdrawn' AND app.current_candidate() IS DISTINCT FROM NEW.candidate_id THEN
    RAISE EXCEPTION 'only_candidate_can_withdraw';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_intern_app_status BEFORE UPDATE OF status ON internship_applications FOR EACH ROW EXECUTE FUNCTION app.intern_app_status_guard();

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.setting_json(text), app.company_on_internship_hold(uuid), app.can_manage_placement(uuid),
      app.accept_intern(uuid), app.company_mark_stipend_paid(uuid, text), app.complete_placement(uuid, placement_outcome, text, text),
      app.intern_accept_terms(uuid), app.intern_confirm_stipend(uuid, boolean, text),
      app.intern_submit_deliverable(uuid, text, text, uuid, deliverable_kind),
      app.intern_submit_feedback(uuid, int, text, int, int, text),
      app.my_internship_feedback_summary(), app.admin_internship_company_signals(),
      app.admin_lift_internship_hold(uuid, text), app.admin_decide_internship_report(uuid, boolean, text),
      app.public_internship_list(), app.stipend_schedule(date, int, numeric), app.internships_launched() TO app_user;
