-- =====================================================================
-- 002_post_hire.sql — وحدة «من التعيين لأول 90 يوم» (Hire-to-90) — Blueprint v1.6 القسم 10-د
-- بيتشغل بعد schema.sql. PostgreSQL 16.
--
-- القواعد اللي الملف ده بيفرضها:
--  * بيانات الموظف ملك شركته بس (RLS company_isolation زي باقي الجداول).
--  * خطاب العرض مش عقد عمل. القبول بيتم من لينك SMS من غير تسجيل دخول
--    (app.respond_offer) وبيعمل: decision(hired) + hire_outcomes + employee
--    + قايمة الاستلام + تقييمات التجربة.
--  * التجربة 0..3 شهور ومرة واحدة (قانون العمل 14 لسنة 2025) → مفيش تمديد.
--  * قرار التثبيت/الإنهاء بيملا hire_outcomes أوتوماتيك — للمعيّنين من المنصة بس.
--    الموظفين اللي اتضافوا من بره المنصة (source='external') مابيدخلوش في القياس.
--  * المستندات الحساسة: مدير القسم مابيشوفهاش، ومفتاح التخزين مش متاح للقراءة
--    المباشرة؛ الفتح بيتم من app.open_employee_document() بس وكل فتح بيتسجل.
--  * المستندات بتتمسح من المنصة بعد employee_doc_retention_days من قبولها.
--  * تقييمات التجربة قياس داخلي؛ مابتظهرش للموظف إلا لو الشركة فعّلت ده،
--    ومافيش أي جدول هنا بيتقري من شركة تانية أو بيدخل في ترتيب المرشحين.
-- =====================================================================
SET search_path = app, public;

-- ---------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------
INSERT INTO platform_settings(key, value) VALUES
  ('employee_doc_retention_days',      '90'),   -- [تحددها المراجعة القانونية]
  ('external_employees_free_limit',    '10'),   -- [يتحدد بعد التجربة]
  ('offer_default_expiry_days',        '3')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app.setting_int(p_key text, p_default int) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT coalesce((SELECT (value #>> '{}')::int FROM app.platform_settings WHERE key = p_key), p_default)
$$;

-- دور الموظف الحالي في شركته (للتفرقة بين مدير القسم وHR)
CREATE OR REPLACE FUNCTION app.current_staff_role() RETURNS staff_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT s.role FROM app.staff_users s
  WHERE s.id = app.current_user_id() AND s.company_id = app.current_company() AND s.status = 'active'
$$;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
CREATE TYPE employee_source     AS ENUM ('platform','external');
CREATE TYPE employee_status     AS ENUM ('onboarding','probation','confirmed','ended','left');
CREATE TYPE offer_status        AS ENUM ('draft','sent','accepted','declined','expired','withdrawn');
CREATE TYPE onboarding_kind     AS ENUM ('document','task');
CREATE TYPE onboarding_assignee AS ENUM ('employee','company','manager');
CREATE TYPE onboarding_status   AS ENUM ('pending','uploaded','accepted','rejected','done');
CREATE TYPE probation_rating    AS ENUM ('on_track','partial','off_track');
CREATE TYPE probation_outcome   AS ENUM ('confirm','end');
CREATE TYPE probation_end_reason AS ENUM ('performance','attendance','team_fit','employee_left','other');

-- ---------------------------------------------------------------------
-- Company module settings (freemium + visibility)
-- ---------------------------------------------------------------------
CREATE TABLE company_h90_settings (
  company_id                    uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  reviews_visible_to_employee   boolean NOT NULL DEFAULT false,
  external_employee_limit       integer CHECK (external_employee_limit IS NULL OR external_employee_limit >= 0), -- NULL = حد المنصة الافتراضي
  updated_at                    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onboarding_template_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind        onboarding_kind NOT NULL,
  title       text NOT NULL,
  assignee    onboarding_assignee NOT NULL,
  sensitive   boolean NOT NULL DEFAULT false,
  sort_order  smallint NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  CHECK (kind = 'task' OR assignee = 'employee'),       -- المستندات بيرفعها الموظف
  CHECK (kind = 'document' OR NOT sensitive)
);
CREATE INDEX ON onboarding_template_items(company_id);

-- ---------------------------------------------------------------------
-- Offer letters
-- ---------------------------------------------------------------------
CREATE TABLE offer_letters (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  application_id     uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  title              text NOT NULL,
  start_date         date NOT NULL,
  salary_amount      numeric(12,2) NOT NULL CHECK (salary_amount > 0),
  salary_basis       salary_basis NOT NULL,
  commission_text    text,
  schedule_text      text NOT NULL,
  probation_months   smallint NOT NULL DEFAULT 3 CHECK (probation_months BETWEEN 0 AND 3),
  manager_staff_id   uuid REFERENCES staff_users(id),
  benefits_text      text,
  targets_text       text,
  expires_at         timestamptz,
  status             offer_status NOT NULL DEFAULT 'draft',
  token_hash         bytea UNIQUE,                         -- sha256 للينك الـ SMS؛ الأصل مابيتخزنش
  created_by         uuid NOT NULL,
  sent_at            timestamptz,
  responded_at       timestamptz,
  decline_reason     text CHECK (decline_reason IN ('salary','schedule_location','other_offer','personal')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'draft' OR (sent_at IS NOT NULL AND expires_at IS NOT NULL AND token_hash IS NOT NULL)),
  CHECK (status NOT IN ('accepted','declined') OR responded_at IS NOT NULL)
);
CREATE INDEX ON offer_letters(company_id, status);
-- عرض واحد مفتوح بس لكل طلب
CREATE UNIQUE INDEX offer_one_open ON offer_letters(application_id) WHERE status IN ('draft','sent','accepted');

-- ---------------------------------------------------------------------
-- Employees
-- ---------------------------------------------------------------------
CREATE TABLE employees (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  source             employee_source NOT NULL,
  application_id     uuid UNIQUE REFERENCES applications(id) ON DELETE SET NULL,
  decision_id        uuid UNIQUE REFERENCES decisions(id) ON DELETE SET NULL,
  offer_id           uuid UNIQUE REFERENCES offer_letters(id) ON DELETE SET NULL,
  candidate_id       uuid REFERENCES candidates(id) ON DELETE SET NULL,  -- عشان الموظف يشوف قايمته
  full_name          text NOT NULL,
  phone_e164         text,
  job_title          text NOT NULL,
  manager_staff_id   uuid REFERENCES staff_users(id),
  start_date         date NOT NULL,
  probation_months   smallint NOT NULL CHECK (probation_months BETWEEN 0 AND 3),
  -- آخر يوم في التجربة (شامل) بالشهور التقويمية؛ NULL لو مفيش تجربة. كل مواعيد التقييم بتتقفل عليه.
  probation_end_date date GENERATED ALWAYS AS (CASE WHEN probation_months = 0 THEN NULL
                       ELSE (start_date + make_interval(months => probation_months::int) - interval '1 day')::date END) STORED,
  status             employee_status NOT NULL DEFAULT 'onboarding',
  targets_text       text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- المعيّن من المنصة لازم يكون مربوط بطلب وقرار؛ اللي من بره لأ
  CONSTRAINT external_not_linked CHECK (source = 'platform' OR (application_id IS NULL AND decision_id IS NULL AND candidate_id IS NULL))
);
CREATE INDEX ON employees(company_id, status);
CREATE TRIGGER trg_employees_upd BEFORE UPDATE ON employees FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- حد الموظفين اللي من بره المنصة (الفريميوم)
CREATE OR REPLACE FUNCTION app.enforce_external_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE lim int; n int;
BEGIN
  IF NEW.source <> 'external' THEN RETURN NEW; END IF;
  SELECT coalesce(s.external_employee_limit, app.setting_int('external_employees_free_limit', 10))
    INTO lim FROM (SELECT NEW.company_id AS company_id) x
    LEFT JOIN app.company_h90_settings s ON s.company_id = x.company_id;
  SELECT count(*) INTO n FROM app.employees
   WHERE company_id = NEW.company_id AND source = 'external' AND status NOT IN ('ended','left');
  IF n >= lim THEN
    RAISE EXCEPTION 'external_employee_limit_reached (%)', lim USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_external_limit BEFORE INSERT ON employees FOR EACH ROW EXECUTE FUNCTION app.enforce_external_limit();

-- الموظف من بره المنصة: الاستلام والتقييمات بيتعملوا أوتوماتيك (create_onboarding مش متاحة للتطبيق)
CREATE OR REPLACE FUNCTION app.external_employee_onboarding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NEW.source = 'external' THEN PERFORM app.create_onboarding(NEW.id); END IF;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------
-- Onboarding items
-- ---------------------------------------------------------------------
CREATE TABLE onboarding_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id    uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind           onboarding_kind NOT NULL,
  title          text NOT NULL,
  assignee       onboarding_assignee NOT NULL,
  sensitive      boolean NOT NULL DEFAULT false,
  sort_order     smallint NOT NULL DEFAULT 0,
  status         onboarding_status NOT NULL DEFAULT 'pending',
  storage_key    text,                                     -- مفتاح التخزين المشفّر — مش متاح SELECT مباشر
  uploaded_at    timestamptz,
  reviewed_by    uuid,
  reviewed_at    timestamptz,
  reject_note    text,
  purge_after    date,                                     -- بيتحدد لما المستند يتقبل
  purged_at      timestamptz,
  done_by        uuid,
  done_at        timestamptz,
  CONSTRAINT task_status_valid CHECK (kind = 'document' OR status IN ('pending','done')),
  CHECK (kind = 'task' OR status <> 'done'),
  CHECK (status <> 'uploaded' OR storage_key IS NOT NULL OR purged_at IS NOT NULL),
  CHECK (status <> 'rejected' OR reject_note IS NOT NULL)
);
CREATE INDEX ON onboarding_items(employee_id);
CREATE INDEX ON onboarding_items(purge_after) WHERE purged_at IS NULL AND purge_after IS NOT NULL;

CREATE OR REPLACE FUNCTION app.onboarding_item_rules() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'document' AND NEW.status IN ('accepted','rejected') AND NEW.status <> OLD.status
     AND OLD.status <> 'uploaded' THEN
    RAISE EXCEPTION 'document_not_uploaded_yet';
  END IF;
  IF NEW.kind = 'document' AND NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted' THEN
    NEW.reviewed_at := now();
    NEW.reviewed_by := app.current_user_id();
    NEW.purge_after := current_date + app.setting_int('employee_doc_retention_days', 90);
  END IF;
  IF NEW.kind = 'task' AND NEW.status = 'done' AND OLD.status IS DISTINCT FROM 'done' THEN
    NEW.done_at := now(); NEW.done_by := app.current_user_id();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_onboarding_rules BEFORE UPDATE ON onboarding_items FOR EACH ROW EXECUTE FUNCTION app.onboarding_item_rules();

-- لما كل بنود الاستلام تخلص، الموظف بيدخل فترة التجربة (أو بيتثبّت لو مفيش تجربة)
CREATE OR REPLACE FUNCTION app.advance_after_onboarding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE e app.employees;
BEGIN
  SELECT * INTO e FROM app.employees WHERE id = NEW.employee_id;
  IF e.status = 'onboarding' AND NOT EXISTS (
       SELECT 1 FROM app.onboarding_items
        WHERE employee_id = NEW.employee_id AND status NOT IN ('accepted','done')) THEN
    UPDATE app.employees SET status = CASE WHEN e.probation_months = 0 THEN 'confirmed'::employee_status ELSE 'probation'::employee_status END
     WHERE id = e.id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_advance_onboarding AFTER UPDATE OF status ON onboarding_items FOR EACH ROW EXECUTE FUNCTION app.advance_after_onboarding();

-- سجل فتح المستندات (append-only)
CREATE TABLE employee_document_access_log (
  id           bigserial PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  item_id      uuid NOT NULL REFERENCES onboarding_items(id) ON DELETE CASCADE,
  actor_kind   text NOT NULL CHECK (actor_kind IN ('staff','candidate','admin','system')),
  actor_id     uuid,
  purpose      text NOT NULL CHECK (purpose IN ('review','view','download'))
);
CREATE INDEX ON employee_document_access_log(item_id, at);

-- ---------------------------------------------------------------------
-- Probation
-- ---------------------------------------------------------------------
CREATE TABLE probation_reviews (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id    uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  day_no         smallint NOT NULL CHECK (day_no IN (30,60,90)),
  due_on         date NOT NULL,
  rating         probation_rating,
  note           text,
  reviewer_id    uuid,
  submitted_at   timestamptz,
  UNIQUE (employee_id, day_no),
  CHECK ((submitted_at IS NULL) = (rating IS NULL)),
  CHECK (submitted_at IS NULL OR reviewer_id IS NOT NULL)
);
CREATE INDEX ON probation_reviews(due_on) WHERE submitted_at IS NULL;

CREATE TABLE probation_decisions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id    uuid NOT NULL UNIQUE REFERENCES employees(id) ON DELETE CASCADE,  -- مرة واحدة بس
  outcome        probation_outcome NOT NULL,
  end_reason     probation_end_reason,
  targets_met    text NOT NULL CHECK (targets_met IN ('yes','partially','no','no_targets')),
  note           text,
  decided_by     uuid NOT NULL,
  decided_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT end_needs_reason CHECK ((outcome = 'end') = (end_reason IS NOT NULL))
);

CREATE OR REPLACE FUNCTION app.apply_probation_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE e app.employees;
BEGIN
  SELECT * INTO e FROM app.employees WHERE id = NEW.employee_id FOR UPDATE;
  IF e.company_id <> NEW.company_id THEN RAISE EXCEPTION 'company_mismatch'; END IF;
  IF e.probation_months = 0 THEN RAISE EXCEPTION 'no_probation_for_employee'; END IF;
  IF e.status NOT IN ('onboarding','probation') THEN RAISE EXCEPTION 'employee_not_in_probation (%)', e.status; END IF;
  -- ملحوظة: لو المدة خلصت من غير قرار، الواجهة بتنبّه الشركة إن الموظف بقى مثبّت بحكم القانون.

  UPDATE app.employees
     SET status = CASE WHEN NEW.outcome = 'confirm' THEN 'confirmed'::employee_status
                       WHEN NEW.end_reason = 'employee_left' THEN 'left'::employee_status
                       ELSE 'ended'::employee_status END
   WHERE id = e.id;

  -- تقييم الـ 90 يوم: للمعيّنين من المنصة بس
  IF e.source = 'platform' AND e.decision_id IS NOT NULL THEN
    UPDATE app.hire_outcomes
       SET submitted_at     = now(),
           submitted_by     = NEW.decided_by,
           still_employed   = (NEW.outcome = 'confirm'),
           passed_probation = CASE WHEN NEW.outcome = 'confirm' THEN 'yes' ELSE 'no' END,
           met_targets      = NEW.targets_met,
           left_by          = CASE WHEN NEW.outcome = 'confirm' THEN NULL
                                   WHEN NEW.end_reason = 'employee_left' THEN 'employee' ELSE 'company' END,
           leave_reason     = CASE WHEN NEW.outcome = 'confirm' THEN NULL
                                   WHEN NEW.end_reason = 'performance' THEN 'performance'::leave_reason
                                   WHEN NEW.end_reason = 'employee_left' THEN 'unknown'::leave_reason
                                   ELSE 'other'::leave_reason END,
           note             = coalesce(NEW.note, note)
     WHERE decision_id = e.decision_id AND submitted_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_probation_decision AFTER INSERT ON probation_decisions FOR EACH ROW EXECUTE FUNCTION app.apply_probation_decision();

-- الموظف اللي مالوش فترة تجربة: تقييم الـ 90 يوم بيتملا من شاشة Check-in العادية (V2Checkin)
-- بـ passed_probation = 'no_probation'.

-- ---------------------------------------------------------------------
-- نتيجة التعيين الموحدة (Blueprint v1.6 القسم 11): الاستمرار ≠ النجاح
--   pending                 = لسه ماجاش الميعاد أو ماتسجلش
--   not_retained            = ماستمرش
--   retained_successful     = استمر + عدّى التجربة (أو مالوش تجربة) + الأهداف اتحققت كليًا أو جزئيًا
--                             + تقييم المدير العام (لو اتسجل) 3 من 5 أو أكتر
--   retained_not_successful = استمر، بس مارسبش في التجربة أو ماحققش الأهداف أو تقييم المدير أقل من 3
--   not_measurable          = استمر، بس مفيش أهداف متحددة أو البيانات ناقصة
-- كل التقارير والمؤشرات لازم تستخدم الدالة دي، محدش يحسبها بطريقته.
-- ---------------------------------------------------------------------
CREATE TYPE hire_result AS ENUM ('pending','not_retained','retained_successful','retained_not_successful','not_measurable');

CREATE OR REPLACE FUNCTION app.hire_result(p_submitted_at timestamptz, p_still_employed boolean, p_passed_probation text,
                                           p_met_targets text, p_quality_ratings jsonb) RETURNS hire_result
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_submitted_at IS NULL OR p_still_employed IS NULL THEN 'pending'
    WHEN NOT p_still_employed THEN 'not_retained'
    WHEN p_passed_probation = 'no' OR p_met_targets = 'no'
         OR (p_quality_ratings ? 'overall' AND (p_quality_ratings->>'overall')::numeric < 3) THEN 'retained_not_successful'
    WHEN p_passed_probation IN ('yes','no_probation') AND p_met_targets IN ('yes','partially') THEN 'retained_successful'
    ELSE 'not_measurable'
  END::hire_result
$$;

-- view بصلاحيات المستخدم (RLS بتتطبق): الشركة بتشوف نتايج تعييناتها بس
CREATE VIEW hire_outcome_results WITH (security_invoker = true) AS
  SELECT h.*, app.hire_result(h.submitted_at, h.still_employed, h.passed_probation, h.met_targets, h.quality_ratings) AS result
  FROM app.hire_outcomes h;

-- ---------------------------------------------------------------------
-- Functions: send / respond to offer
-- ---------------------------------------------------------------------
-- بترجع التوكن الخام مرة واحدة عشان يتحط في لينك الـ SMS
CREATE OR REPLACE FUNCTION app.send_offer(p_offer uuid, p_expiry_days int DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE o app.offer_letters; tok text; a app.applications;
BEGIN
  SELECT * INTO o FROM app.offer_letters WHERE id = p_offer FOR UPDATE;
  IF o.id IS NULL OR o.company_id IS DISTINCT FROM app.current_company()
     OR app.current_staff_role() NOT IN ('company_owner','recruiter') THEN
    RAISE EXCEPTION 'offer_not_found';                                   -- شركة تانية أو مدير قسم = مش موجود
  END IF;
  IF o.status <> 'draft' THEN RAISE EXCEPTION 'offer_not_draft'; END IF;
  SELECT * INTO a FROM app.applications WHERE id = o.application_id;
  IF a.status NOT IN ('shortlisted','interview_scheduled','under_review') THEN
    RAISE EXCEPTION 'application_not_ready_for_offer (%)', a.status;
  END IF;
  tok := encode(gen_random_bytes(24), 'hex');
  UPDATE app.offer_letters
     SET status = 'sent', sent_at = now(), token_hash = digest(tok, 'sha256'),
         expires_at = now() + make_interval(days => coalesce(p_expiry_days, app.setting_int('offer_default_expiry_days', 3)))
   WHERE id = o.id;
  UPDATE app.applications SET status = 'offer' WHERE id = a.id;
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by)
  VALUES (a.id, a.company_id, a.status, 'offer', 'staff', app.current_user_id());
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), a.company_id, 'offer.send', 'offer_letter', o.id);
  RETURN tok;
END $$;

-- من لينك الـ SMS، من غير تسجيل دخول. التوكن هو الإثبات.
CREATE OR REPLACE FUNCTION app.respond_offer(p_token text, p_accept boolean, p_decline_reason text DEFAULT NULL)
RETURNS uuid   -- employee_id لو قبول، NULL لو اعتذار
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE o app.offer_letters; a app.applications; c app.candidates; d_id uuid; e_id uuid; dn int;
BEGIN
  SELECT * INTO o FROM app.offer_letters WHERE token_hash = digest(p_token, 'sha256') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer_link_invalid'; END IF;
  IF o.status <> 'sent' THEN RAISE EXCEPTION 'offer_already_closed (%)', o.status; END IF;
  IF o.expires_at <= now() THEN
    UPDATE app.offer_letters SET status = 'expired' WHERE id = o.id;
    RETURN NULL;   -- منتهي: الشركة تقدر تبعت عرض جديد
  END IF;
  SELECT * INTO a FROM app.applications WHERE id = o.application_id FOR UPDATE;
  SELECT * INTO c FROM app.candidates WHERE id = a.candidate_id;

  IF NOT p_accept THEN
    UPDATE app.offer_letters SET status = 'declined', responded_at = now(), decline_reason = p_decline_reason WHERE id = o.id;
    INSERT INTO app.decisions(application_id, company_id, decision, reason_code, decided_by)
    VALUES (a.id, a.company_id, 'offer_declined', p_decline_reason, a.candidate_id);
    UPDATE app.applications SET status = 'offer_declined', final_response_at = coalesce(final_response_at, now()) WHERE id = a.id;
    INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by)
    VALUES (a.id, a.company_id, a.status, 'offer_declined', 'candidate', a.candidate_id);
    RETURN NULL;
  END IF;

  UPDATE app.offer_letters SET status = 'accepted', responded_at = now() WHERE id = o.id;
  INSERT INTO app.decisions(application_id, company_id, decision, decided_by, start_date, targets_agreed)
  VALUES (a.id, a.company_id, 'hired', o.created_by, o.start_date, o.targets_text)
  RETURNING id INTO d_id;
  INSERT INTO app.hire_outcomes(decision_id, company_id, due_at) VALUES (d_id, a.company_id, o.start_date + 90);
  UPDATE app.applications SET status = 'hired', final_response_at = coalesce(final_response_at, now()) WHERE id = a.id;
  INSERT INTO app.application_status_history(application_id, company_id, from_status, to_status, changed_by_kind, changed_by)
  VALUES (a.id, a.company_id, a.status, 'hired', 'candidate', a.candidate_id);

  INSERT INTO app.employees(company_id, source, application_id, decision_id, offer_id, candidate_id, full_name, phone_e164,
                            job_title, manager_staff_id, start_date, probation_months, targets_text)
  VALUES (a.company_id, 'platform', a.id, d_id, o.id, c.id, c.full_name, c.phone_e164,
          o.title, o.manager_staff_id, o.start_date, o.probation_months, o.targets_text)
  RETURNING id INTO e_id;

  PERFORM app.create_onboarding(e_id);
  RETURN e_id;
END $$;

-- قايمة الاستلام من قالب الشركة + تقييمات التجربة جوه المدة
CREATE OR REPLACE FUNCTION app.create_onboarding(p_employee uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE e app.employees; dn int;
BEGIN
  SELECT * INTO e FROM app.employees WHERE id = p_employee;
  -- داخلية: بتتنده من respond_offer أو من trigger الموظف الخارجي بس (مالهاش EXECUTE لـ app_user)
  IF e.id IS NULL THEN RAISE EXCEPTION 'employee_not_found'; END IF;
  INSERT INTO app.onboarding_items(company_id, employee_id, kind, title, assignee, sensitive, sort_order)
  SELECT e.company_id, e.id, t.kind, t.title, t.assignee, t.sensitive, t.sort_order
    FROM app.onboarding_template_items t WHERE t.company_id = e.company_id AND t.active;
  -- التقييمات: يوم 30/60/90 اللي جوه المدة، وميعادها مايعدّيش آخر يوم في التجربة الفعلي
  FOREACH dn IN ARRAY ARRAY[30,60,90] LOOP
    IF e.probation_months > 0 AND dn <= e.probation_months * 30 THEN
      INSERT INTO app.probation_reviews(company_id, employee_id, day_no, due_on)
      VALUES (e.company_id, e.id, dn, least(e.start_date + dn - 1, e.probation_end_date))
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
  -- قالب فاضي = مفيش استلام → على طول للتجربة/التثبيت
  IF NOT EXISTS (SELECT 1 FROM app.onboarding_items WHERE employee_id = e.id) THEN
    UPDATE app.employees SET status = CASE WHEN e.probation_months = 0 THEN 'confirmed'::employee_status ELSE 'probation'::employee_status END WHERE id = e.id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.withdraw_offer(p_offer uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE o app.offer_letters;
BEGIN
  SELECT * INTO o FROM app.offer_letters WHERE id = p_offer FOR UPDATE;
  IF o.id IS NULL OR (NOT app.is_admin() AND o.company_id IS DISTINCT FROM app.current_company()) THEN RAISE EXCEPTION 'offer_not_found'; END IF;
  IF o.status NOT IN ('draft','sent') THEN RAISE EXCEPTION 'offer_not_withdrawable (%)', o.status; END IF;
  UPDATE app.offer_letters SET status = 'withdrawn' WHERE id = o.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), o.company_id, 'offer.withdraw', 'offer_letter', o.id);
END $$;

-- ---------------------------------------------------------------------
-- Documents: upload by employee, open by HR (logged), purge
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.employee_upload_document(p_item uuid, p_storage_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE i app.onboarding_items; e app.employees;
BEGIN
  SELECT * INTO i FROM app.onboarding_items WHERE id = p_item FOR UPDATE;
  SELECT * INTO e FROM app.employees WHERE id = i.employee_id;
  IF i.id IS NULL OR app.current_candidate() IS NULL OR e.candidate_id IS DISTINCT FROM app.current_candidate() THEN
    RAISE EXCEPTION 'item_not_found';
  END IF;
  IF i.kind <> 'document' OR i.status NOT IN ('pending','rejected') THEN RAISE EXCEPTION 'item_not_uploadable'; END IF;
  UPDATE app.onboarding_items SET status = 'uploaded', storage_key = p_storage_key, uploaded_at = now(), reject_note = NULL
   WHERE id = i.id;
END $$;

CREATE OR REPLACE FUNCTION app.open_employee_document(p_item uuid, p_purpose text DEFAULT 'review') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE i app.onboarding_items; r staff_role;
BEGIN
  SELECT * INTO i FROM app.onboarding_items WHERE id = p_item;
  IF i.id IS NULL THEN RAISE EXCEPTION 'item_not_found'; END IF;
  IF NOT app.is_admin() THEN
    IF i.company_id IS DISTINCT FROM app.current_company() THEN RAISE EXCEPTION 'item_not_found'; END IF;
    r := app.current_staff_role();
    IF r IS NULL OR (i.sensitive AND r NOT IN ('company_owner','recruiter')) THEN
      RAISE EXCEPTION 'not_allowed_sensitive_document' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF i.purged_at IS NOT NULL OR i.storage_key IS NULL THEN RAISE EXCEPTION 'document_not_available'; END IF;
  INSERT INTO app.employee_document_access_log(company_id, item_id, actor_kind, actor_id, purpose)
  VALUES (i.company_id, i.id, coalesce(app.ctx('actor_kind'), 'system'), app.current_user_id(), p_purpose);
  RETURN i.storage_key;   -- التطبيق بيعمل منه signed URL قصير العمر
END $$;

-- job يومي (system): بيمسح المفاتيح؛ مسح الملف من الـ storage بيتم بنفس الـ job
CREATE OR REPLACE FUNCTION app.purge_expired_employee_documents() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  UPDATE app.onboarding_items SET storage_key = NULL, purged_at = now()
   WHERE purged_at IS NULL AND purge_after IS NOT NULL AND purge_after <= current_date;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------
-- Employee self-view (candidate session)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.my_onboarding()
RETURNS TABLE (item_id uuid, company_name text, title text, kind onboarding_kind, status onboarding_status, reject_note text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
SELECT i.id, co.name, i.title, i.kind, i.status, i.reject_note
FROM app.onboarding_items i JOIN app.employees e ON e.id = i.employee_id JOIN app.companies co ON co.id = e.company_id
WHERE app.current_candidate() IS NOT NULL AND e.candidate_id = app.current_candidate() AND i.assignee = 'employee'
ORDER BY i.sort_order
$$;

CREATE OR REPLACE FUNCTION app.my_probation_reviews()
RETURNS TABLE (day_no smallint, rating probation_rating, note text, submitted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
SELECT r.day_no, r.rating, r.note, r.submitted_at
FROM app.probation_reviews r JOIN app.employees e ON e.id = r.employee_id
LEFT JOIN app.company_h90_settings s ON s.company_id = e.company_id
WHERE app.current_candidate() IS NOT NULL AND e.candidate_id = app.current_candidate()
  AND r.submitted_at IS NOT NULL AND coalesce(s.reviews_visible_to_employee, false)
ORDER BY r.day_no
$$;

-- ---------------------------------------------------------------------
-- Offer view for the SMS link (no login)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.offer_by_token(p_token text)
RETURNS TABLE (company_name text, title text, start_date date, salary_amount numeric, salary_basis salary_basis,
               commission_text text, schedule_text text, probation_months smallint, benefits_text text,
               expires_at timestamptz, status offer_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
SELECT co.name, o.title, o.start_date, o.salary_amount, o.salary_basis, o.commission_text, o.schedule_text,
       o.probation_months, o.benefits_text, o.expires_at,
       CASE WHEN o.status = 'sent' AND o.expires_at <= now() THEN 'expired'::offer_status ELSE o.status END
FROM app.offer_letters o JOIN app.companies co ON co.id = o.company_id
WHERE o.token_hash = digest(p_token, 'sha256')
$$;

CREATE TRIGGER trg_external_onboarding AFTER INSERT ON employees FOR EACH ROW EXECUTE FUNCTION app.external_employee_onboarding();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_h90_settings','onboarding_template_items','offer_letters','employees',
                           'probation_reviews','employee_document_access_log'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY company_isolation ON app.%I
                     USING (app.is_admin() OR company_id = app.current_company())
                     WITH CHECK (app.is_admin() OR company_id = app.current_company())$p$, t);
  END LOOP;
END $$;

-- onboarding_items: الشركة بس، والمستندات الحساسة مخفية عن مدير القسم
ALTER TABLE onboarding_items ENABLE ROW LEVEL SECURITY; ALTER TABLE onboarding_items FORCE ROW LEVEL SECURITY;
CREATE POLICY onboarding_access ON onboarding_items
  USING (app.is_admin() OR (company_id = app.current_company()
         AND (NOT sensitive OR app.current_staff_role() IN ('company_owner','recruiter'))))
  WITH CHECK (app.is_admin() OR (company_id = app.current_company()
         AND (NOT sensitive OR app.current_staff_role() IN ('company_owner','recruiter'))));

-- قرار التجربة: صاحب الشركة أو مسؤول التوظيف بس، وباسمه هو (مش باسم حد تاني)
ALTER TABLE probation_decisions ENABLE ROW LEVEL SECURITY; ALTER TABLE probation_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY probation_decisions_read ON probation_decisions FOR SELECT
  USING (app.is_admin() OR company_id = app.current_company());
CREATE POLICY probation_decisions_insert ON probation_decisions FOR INSERT
  WITH CHECK (app.is_admin() OR (company_id = app.current_company()
              AND app.current_staff_role() IN ('company_owner','recruiter')
              AND decided_by = app.current_user_id()));

-- مدير القسم: تقييمات التجربة للموظفين اللي هو مديرهم بس، والتقييم بيتسجل باسم اللي كتبه
DROP POLICY company_isolation ON probation_reviews;
CREATE POLICY probation_reviews_access ON probation_reviews
  USING (app.is_admin() OR (company_id = app.current_company() AND (
         app.current_staff_role() IN ('company_owner','recruiter')
         OR EXISTS (SELECT 1 FROM app.employees e WHERE e.id = probation_reviews.employee_id AND e.manager_staff_id = app.current_user_id()))))
  WITH CHECK (app.is_admin() OR (company_id = app.current_company()
         AND (reviewer_id IS NULL OR reviewer_id = app.current_user_id()) AND (
         app.current_staff_role() IN ('company_owner','recruiter')
         OR EXISTS (SELECT 1 FROM app.employees e WHERE e.id = probation_reviews.employee_id AND e.manager_staff_id = app.current_user_id()))));

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON company_h90_settings, onboarding_template_items, offer_letters,
      employees, probation_reviews TO app_user;
GRANT SELECT, INSERT ON probation_decisions TO app_user;                 -- القرار مايتعدلش ولا يتمسح
GRANT SELECT ON employee_document_access_log TO app_user;               -- الكتابة من الدالة بس
GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO app_user;
-- storage_key مش متاح للقراءة المباشرة؛ الفتح من app.open_employee_document بس
GRANT SELECT (id, company_id, employee_id, kind, title, assignee, sensitive, sort_order, status, uploaded_at,
              reviewed_by, reviewed_at, reject_note, purge_after, purged_at, done_by, done_at) ON onboarding_items TO app_user;
GRANT INSERT (company_id, employee_id, kind, title, assignee, sensitive, sort_order) ON onboarding_items TO app_user;
GRANT UPDATE (status, reject_note) ON onboarding_items TO app_user;
GRANT DELETE ON onboarding_items TO app_user;
-- offer_letters.token_hash: الشركة مش محتاجاه
REVOKE SELECT ON offer_letters FROM app_user;
GRANT SELECT (id, company_id, application_id, title, start_date, salary_amount, salary_basis, commission_text, schedule_text,
              probation_months, manager_staff_id, benefits_text, targets_text, expires_at, status, created_by, sent_at,
              responded_at, decline_reason, created_at) ON offer_letters TO app_user;
REVOKE UPDATE ON offer_letters FROM app_user;
GRANT UPDATE (title, start_date, salary_amount, salary_basis, commission_text, schedule_text, probation_months,
              manager_staff_id, benefits_text, targets_text) ON offer_letters TO app_user;   -- الحالة بتتغير من الدوال بس
-- تعديل العرض مسموح وهو مسودة بس
CREATE OR REPLACE FUNCTION app.offer_edit_only_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'app.offer_letters'::regclass)
     AND (NEW.title, NEW.start_date, NEW.salary_amount, NEW.salary_basis, NEW.commission_text, NEW.schedule_text,
          NEW.probation_months, NEW.manager_staff_id, NEW.benefits_text, NEW.targets_text)
         IS DISTINCT FROM (OLD.title, OLD.start_date, OLD.salary_amount, OLD.salary_basis, OLD.commission_text, OLD.schedule_text,
          OLD.probation_months, OLD.manager_staff_id, OLD.benefits_text, OLD.targets_text) THEN
    RAISE EXCEPTION 'offer_locked_after_send';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_offer_locked BEFORE UPDATE ON offer_letters FOR EACH ROW EXECUTE FUNCTION app.offer_edit_only_draft();
-- EXECUTE باسم كل دالة (مفيش منح عام)
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT SELECT ON hire_outcome_results TO app_user;
GRANT EXECUTE ON FUNCTION app.hire_result(timestamptz, boolean, text, text, jsonb) TO app_user;
GRANT EXECUTE ON FUNCTION app.setting_int(text, int), app.current_staff_role(),
      app.send_offer(uuid, int), app.withdraw_offer(uuid),
      app.respond_offer(text, boolean, text), app.offer_by_token(text),          -- لينك الـ SMS (السيرفر بيندهها بالتوكن بس)
      app.employee_upload_document(uuid, text), app.open_employee_document(uuid, text),
      app.my_onboarding(), app.my_probation_reviews() TO app_user;
-- داخلية فقط: create_onboarding (من respond_offer والـ trigger)
-- المهام المجدولة فقط:
GRANT EXECUTE ON FUNCTION app.purge_expired_employee_documents() TO app_jobs;
