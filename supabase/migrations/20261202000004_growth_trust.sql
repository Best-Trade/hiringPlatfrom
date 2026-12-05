-- =====================================================================
-- 004_growth_trust.sql — الاشتراكات، حصة التقديم، قوايم القطاع، توثيق الشركات، الإبلاغ
-- بيتشغّل بعد: schema.sql ← 002_post_hire.sql ← 003_internships.sql
-- المرجع: GAPS-AND-PRIORITIES.md و TRUST-SAFETY-SPEC.md (القرارات اتحسمت 3 ديسمبر 2026)
--
-- ⚠️ أرقام الباقات والأسعار (plans) فرضيات للتجربة، مش أرقام مبنية على دراسة سوق.
-- ⚠️ قوايم المسميات والمهارات مسودة: approved = false لحد ما حد من المجال يراجعها.
--
-- ملاحظات أمان اتصلحت هنا (كانت ثغرات في schema.sql الأصلي):
--  * الشركة كانت تقدر تعدّل حالة توثيقها ومستنداتها بنفسها (UPDATE على companies و company_documents).
--  * جدول complaints ماكانش عليه RLS: أي جلسة تقدر تقرا هوية المبلّغين.
-- =====================================================================
SET search_path = app, public;

-- ---------------------------------------------------------------------
-- 0. إعدادات (platform_settings) — كلها بتتغيّر من الأدمن من غير migration
-- ---------------------------------------------------------------------
INSERT INTO platform_settings(key, value) VALUES
  ('weekly_application_limit',          '10'),   -- S1: تقديمات المرشح في الأسبوع (الأسبوع بيبدأ السبت، بتوقيت القاهرة)
  ('default_trial_days',                '14'),
  ('founding_trial_days',               '60'),   -- أول 10 شركات (شركاء مؤسسين)
  ('subscription_grace_days',           '7'),    -- مهلة بعد انتهاء الاشتراك: الوظايف تفضل ظاهرة
  ('subscription_retention_days',       '90'),   -- بعدها بيانات المتقدمين تتمسح أو تتجهّل (يتراجع مع المحامي)
  ('stats_min_sample',                  '10'),   -- أقل عدد وظايف لعرض أي إحصائية قطاع (G10)
  ('stats_window_days',                 '90'),
  ('report_autohide_threshold',         '3'),    -- بلاغات من مرشحين مختلفين
  ('report_review_hours',               '24'),
  ('company_response_working_days',     '3'),
  ('false_report_flag_threshold',       '5'),    -- بلاغات اتحكم إنها غير صحيحة قبل ما بلاغات المرشح ماتتعدّش أوتوماتيك
  ('verification_valid_months',         '12'),
  ('verification_renewal_notice_days',  '30')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------
-- 1. أدوات عامة
-- ---------------------------------------------------------------------
-- بيرجع id الأدمن الحالي، أو يرفض. (النظام/السيرفر لوحده مايكفيش: القرار الإداري لازم يتنسب لأدمن بعينه)
CREATE OR REPLACE FUNCTION app.require_admin() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'admin' OR app.current_user_id() IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.admin_users WHERE id = app.current_user_id() AND status = 'active') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN app.current_user_id();
END $$;

-- أيام العمل في مصر: الجمعة والسبت إجازة
CREATE OR REPLACE FUNCTION app.add_working_days(p_from timestamptz, p_days int) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = app, public, pg_temp AS $$
DECLARE t timestamptz := p_from; n int := 0;
BEGIN
  WHILE n < p_days LOOP
    t := t + interval '1 day';
    IF extract(dow FROM (t AT TIME ZONE 'Africa/Cairo')) NOT IN (5, 6) THEN n := n + 1; END IF;
  END LOOP;
  RETURN t;
END $$;

-- بداية أسبوع التقديم: السبت 00:00 بتوقيت القاهرة
CREATE OR REPLACE FUNCTION app.quota_week_start(p_at timestamptz DEFAULT now()) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = app, public, pg_temp AS $$
  SELECT (date_trunc('week', (p_at AT TIME ZONE 'Africa/Cairo') + interval '2 days') - interval '2 days') AT TIME ZONE 'Africa/Cairo'
$$;

-- ---------------------------------------------------------------------
-- 2. الباقات والاشتراكات
-- ---------------------------------------------------------------------
CREATE TYPE subscription_status AS ENUM ('trial','active','grace','lapsed','deleted');
CREATE TYPE payment_method_kind AS ENUM ('card_auto','manual');

CREATE TABLE plans (
  code                     text PRIMARY KEY,
  name_ar                  text NOT NULL,
  price_egp                numeric(12,2) NOT NULL CHECK (price_egp >= 0),
  max_open_jobs            int NOT NULL CHECK (max_open_jobs > 0),
  max_team_members         int NOT NULL CHECK (max_team_members > 0),
  monthly_applicants_limit int NOT NULL CHECK (monthly_applicants_limit > 0),   -- بعدها المتقدمين «مستنيين»، مابيتمسحوش
  monthly_sms_limit        int NOT NULL CHECK (monthly_sms_limit > 0),
  talent_pool_enabled      boolean NOT NULL,
  voice_interview_enabled  boolean NOT NULL,
  post_hire_enabled        boolean NOT NULL,
  export_enabled           boolean NOT NULL,
  support_level            text NOT NULL CHECK (support_level IN ('messages','messages_whatsapp','account_manager')),
  active                   boolean NOT NULL DEFAULT true,
  sort_order               smallint NOT NULL
);
-- فرضيات للتجربة (راجعها بعد أول 5 شركات على تكلفة الـ AI والـ SMS الفعلية)
INSERT INTO plans(code, name_ar, price_egp, max_open_jobs, max_team_members, monthly_applicants_limit, monthly_sms_limit,
                  talent_pool_enabled, voice_interview_enabled, post_hire_enabled, export_enabled, support_level, sort_order) VALUES
  ('basic',  'أساسية', 499,  2,  2,  100,  50,   false, false, false, false, 'messages',          1),
  ('growth', 'نمو',    1499, 8,  5,  500,  300,  true,  true,  true,  true,  'messages_whatsapp', 2),
  ('pro',    'احتراف', 3499, 25, 15, 2000, 1000, true,  true,  true,  true,  'account_manager',   3);

CREATE TABLE company_subscriptions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  plan_code            text NOT NULL REFERENCES plans(code),
  status               subscription_status NOT NULL DEFAULT 'trial',   -- آخر حالة متخزنة؛ الحالة الفعلية بتتحسب بالوقت (effective_subscription_status)
  payment_method       payment_method_kind,                            -- NULL وقت التجربة
  founding_partner     boolean NOT NULL DEFAULT false,
  trial_ends_at        timestamptz,
  current_period_start timestamptz NOT NULL DEFAULT now(),
  current_period_end   timestamptz NOT NULL,
  cancelled_at         timestamptz,                                    -- مفيش تجديد، بيفضل شغال لحد نهاية الفترة
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (current_period_end > current_period_start)
);
CREATE TRIGGER trg_subs_upd BEFORE UPDATE ON company_subscriptions FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE subscription_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  subscription_id  uuid NOT NULL REFERENCES company_subscriptions(id) ON DELETE CASCADE,
  plan_code        text NOT NULL REFERENCES plans(code),
  amount_egp       numeric(12,2) NOT NULL CHECK (amount_egp >= 0),
  method           payment_method_kind NOT NULL,
  provider         text NOT NULL,
  provider_ref     text NOT NULL,                                       -- مرجع البوابة: بيمنع تكرار نفس العملية (webhook مرتين)
  status           text NOT NULL CHECK (status IN ('pending','paid','failed','refunded')),
  period_start     timestamptz,
  period_end       timestamptz,
  paid_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref)
);
CREATE INDEX ON subscription_payments(company_id, created_at);

-- الحالة الفعلية بالوقت (مش بتعتمد على المهمة المجدولة)
CREATE OR REPLACE FUNCTION app.effective_subscription_status(p_company uuid) RETURNS subscription_status
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT CASE
    WHEN s.id IS NULL THEN 'deleted'::subscription_status
    WHEN now() <= s.current_period_end THEN (CASE WHEN s.status = 'trial' THEN 'trial' ELSE 'active' END)::subscription_status
    WHEN now() <= s.current_period_end + make_interval(days => app.setting_int('subscription_grace_days', 7)) THEN 'grace'::subscription_status
    WHEN now() <= s.current_period_end + make_interval(days => app.setting_int('subscription_retention_days', 90)) THEN 'lapsed'::subscription_status
    ELSE 'deleted'::subscription_status
  END
  FROM (SELECT 1) x LEFT JOIN app.company_subscriptions s ON s.company_id = p_company
$$;

-- مسموح بنشاط جديد (نشر وظيفة، مقابلة جديدة، عرض جديد، متقدمين جداد)
CREATE OR REPLACE FUNCTION app.subscription_allows_activity(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT app.effective_subscription_status(p_company) IN ('trial','active','grace')
$$;

-- كل شركة جديدة بتاخد تجربة أوتوماتيك (الأدمن يمدّدها للشركاء المؤسسين بـ start_trial)
CREATE OR REPLACE FUNCTION app.create_default_subscription() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE d int := app.setting_int('default_trial_days', 14);
BEGIN
  INSERT INTO app.company_subscriptions(company_id, plan_code, status, trial_ends_at, current_period_end)
  VALUES (NEW.id, 'growth', 'trial', now() + make_interval(days => d), now() + make_interval(days => d))
  ON CONFLICT (company_id) DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_company_default_sub AFTER INSERT ON companies FOR EACH ROW EXECUTE FUNCTION app.create_default_subscription();
INSERT INTO company_subscriptions(company_id, plan_code, status, trial_ends_at, current_period_end)
  SELECT id, 'growth', 'trial', now() + interval '14 days', now() + interval '14 days'
  FROM companies c WHERE NOT EXISTS (SELECT 1 FROM company_subscriptions s WHERE s.company_id = c.id);

-- الأدمن: تجربة (14 يوم عادي، 60 يوم لو شريك مؤسس)
CREATE OR REPLACE FUNCTION app.start_trial(p_company uuid, p_plan text DEFAULT 'growth', p_days int DEFAULT NULL, p_founding boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); d int;
BEGIN
  d := coalesce(p_days, CASE WHEN p_founding THEN app.setting_int('founding_trial_days', 60) ELSE app.setting_int('default_trial_days', 14) END);
  IF d <= 0 THEN RAISE EXCEPTION 'invalid_trial_days'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.plans WHERE code = p_plan AND active) THEN RAISE EXCEPTION 'plan_not_found'; END IF;
  INSERT INTO app.company_subscriptions(company_id, plan_code, status, founding_partner, trial_ends_at, current_period_start, current_period_end)
  VALUES (p_company, p_plan, 'trial', p_founding, now() + make_interval(days => d), now(), now() + make_interval(days => d))
  ON CONFLICT (company_id) DO UPDATE
     SET plan_code = EXCLUDED.plan_code, status = 'trial', founding_partner = EXCLUDED.founding_partner,
         trial_ends_at = EXCLUDED.trial_ends_at, current_period_start = EXCLUDED.current_period_start,
         current_period_end = EXCLUDED.current_period_end, cancelled_at = NULL;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('admin', adm, p_company, 'subscription.trial', 'company', p_company, jsonb_build_object('plan', p_plan, 'days', d, 'founding', p_founding));
END $$;

-- بيتندهها السيرفر بعد ما بوابة الدفع تأكّد (system) أو أدمن (دفع يدوي). idempotent على (provider, provider_ref).
CREATE OR REPLACE FUNCTION app.activate_subscription(p_company uuid, p_plan text, p_method payment_method_kind,
       p_provider text, p_provider_ref text, p_amount numeric, p_days int DEFAULT 30)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE s app.company_subscriptions; pid uuid; start_at timestamptz; end_at timestamptz;
BEGIN
  IF app.ctx('actor_kind') NOT IN ('system','admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_days <= 0 OR p_amount < 0 THEN RAISE EXCEPTION 'invalid_payment'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.plans WHERE code = p_plan AND active) THEN RAISE EXCEPTION 'plan_not_found'; END IF;
  SELECT id INTO pid FROM app.subscription_payments WHERE provider = p_provider AND provider_ref = p_provider_ref;
  IF pid IS NOT NULL THEN RETURN pid; END IF;                             -- نفس العملية مرتين = مفيش تمديد تاني
  SELECT * INTO s FROM app.company_subscriptions WHERE company_id = p_company FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'company_not_found'; END IF;
  start_at := CASE WHEN now() <= s.current_period_end AND s.status <> 'trial' THEN s.current_period_end ELSE now() END;  -- التجديد المبكر بيكمّل من آخر الفترة
  end_at   := start_at + make_interval(days => p_days);
  UPDATE app.company_subscriptions
     SET plan_code = p_plan, status = 'active', payment_method = p_method, cancelled_at = NULL,
         current_period_start = start_at, current_period_end = end_at
   WHERE id = s.id;
  INSERT INTO app.subscription_payments(company_id, subscription_id, plan_code, amount_egp, method, provider, provider_ref, status, period_start, period_end, paid_at)
  VALUES (p_company, s.id, p_plan, p_amount, p_method, p_provider, p_provider_ref, 'paid', start_at, end_at, now())
  RETURNING id INTO pid;
  -- الوظايف اللي اتوقفت بسبب انتهاء الاشتراك بترجع
  UPDATE app.jobs SET status = 'published', paused_reason = NULL
   WHERE company_id = p_company AND status = 'paused' AND paused_reason = 'subscription_lapsed'
     AND (expires_at IS NULL OR expires_at > now());
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES (app.ctx('actor_kind'), app.current_user_id(), p_company, 'subscription.activate', 'company', p_company,
          jsonb_build_object('plan', p_plan, 'method', p_method, 'amount', p_amount, 'provider', p_provider));
  RETURN pid;
END $$;

-- صاحب الشركة: إلغاء التجديد (بيفضل شغال لحد نهاية الفترة)
CREATE OR REPLACE FUNCTION app.cancel_subscription() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_staff_role() IS DISTINCT FROM 'company_owner' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  UPDATE app.company_subscriptions SET cancelled_at = now() WHERE company_id = app.current_company() AND cancelled_at IS NULL;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), app.current_company(), 'subscription.cancel', 'company', app.current_company());
END $$;

-- ---------------------------------------------------------------------
-- 3. قوايم القطاع: مسميات ومهارات (S5, S6) — مسودة بتستنى مراجعة حد من المجال
-- ---------------------------------------------------------------------
CREATE TABLE job_titles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category   job_category NOT NULL,
  name_ar    text NOT NULL,
  is_other   boolean NOT NULL DEFAULT false,
  approved   boolean NOT NULL DEFAULT false,
  sort_order smallint NOT NULL DEFAULT 0,
  UNIQUE (category, name_ar)
);
CREATE UNIQUE INDEX job_titles_one_other ON job_titles(category) WHERE is_other;

CREATE TABLE skills (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category   job_category NOT NULL,
  name_ar    text NOT NULL,
  approved   boolean NOT NULL DEFAULT false,
  sort_order smallint NOT NULL DEFAULT 0,
  UNIQUE (category, name_ar)
);

INSERT INTO job_titles(category, name_ar, is_other, sort_order) VALUES
  ('social_media','سوشيال ميديا سبيشاليست', false, 1), ('social_media','كونتنت كرييتور', false, 2),
  ('social_media','كوميونتي مانجر', false, 3),         ('social_media','أكاونت مانجر', false, 4),
  ('social_media','ميديا باير', false, 5),             ('social_media','سوشيال ميديا مانجر', false, 6),
  ('social_media','مصوّر / مونتير ريلز', false, 7),    ('social_media','غير ذلك', true, 99);
INSERT INTO skills(category, name_ar, sort_order) VALUES
  ('social_media','كتابة كابشن بالعامية',1), ('social_media','Meta Business Suite',2), ('social_media','Canva',3),
  ('social_media','قراءة أرقام الأداء (Insights)',4), ('social_media','أدوات AI للمحتوى',5),
  ('social_media','إدارة صفحات فيسبوك وإنستجرام',6), ('social_media','جدولة المحتوى الأسبوعي',7),
  ('social_media','الرد على الكومنتات والرسايل',8), ('social_media','تقرير أداء شهري',9),
  ('social_media','مونتاج الفيديو',10), ('social_media','إنجليزي كويس',11),
  ('social_media','إعلانات ممولة (فيسبوك وإنستجرام)',12), ('social_media','تيك توك',13), ('social_media','تصوير موبايل',14);

ALTER TABLE jobs ADD COLUMN job_title_id uuid REFERENCES job_titles(id);
ALTER TABLE jobs ADD COLUMN paused_reason text CHECK (paused_reason IN ('subscription_lapsed'));
ALTER TABLE job_requirements ADD COLUMN skill_id uuid REFERENCES skills(id);     -- NULL = مهارة «أخرى» (نص حر، مابتدخلش الإحصائية)
CREATE INDEX ON job_requirements(skill_id) WHERE skill_id IS NOT NULL;

-- أدمن: اعتماد عنصر بعد المراجعة
CREATE OR REPLACE FUNCTION app.set_catalog_approval(p_kind text, p_id uuid, p_approved boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin();
BEGIN
  IF p_kind = 'job_title' THEN UPDATE app.job_titles SET approved = p_approved WHERE id = p_id;
  ELSIF p_kind = 'skill' THEN UPDATE app.skills SET approved = p_approved WHERE id = p_id;
  ELSE RAISE EXCEPTION 'invalid_kind'; END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id, after)
  VALUES ('admin', adm, 'catalog.approval', p_kind, p_id, jsonb_build_object('approved', p_approved));
END $$;

-- مجالات المرشح الأساسية (S2): تفضيل للعرض بس، مفيش قيد على التقديم
CREATE TABLE candidate_preferred_categories (
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  category     job_category NOT NULL,
  position     smallint NOT NULL CHECK (position IN (1, 2)),
  PRIMARY KEY (candidate_id, category),
  UNIQUE (candidate_id, position)
);

-- إحصائية المرتبات (S4): من 10% لـ 90%، من الوظايف المعلنة المرتب بس، الصافي والإجمالي كل واحد لوحده.
-- بتظهر بس لو العينة >= stats_min_sample (G10). مفيش بيانات شركة فيها.
CREATE OR REPLACE FUNCTION app.sector_salary_stats(p_category job_category, p_basis salary_basis DEFAULT 'net')
RETURNS TABLE (jobs_count int, p10 numeric, p90 numeric, includes_commission boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT count(*)::int,
         round(percentile_cont(0.1) WITHIN GROUP (ORDER BY j.salary_min)::numeric, 2),
         round(percentile_cont(0.9) WITHIN GROUP (ORDER BY j.salary_max)::numeric, 2),
         coalesce(bool_or(j.salary_structure = 'fixed_plus_commission'), false)     -- المرتب هنا هو الجزء الثابت
  FROM app.jobs j JOIN app.companies c ON c.id = j.company_id
  WHERE j.category = p_category AND j.show_salary AND j.salary_basis = p_basis
    AND j.status IN ('published','closed','expired') AND c.status = 'active'
    AND j.published_at >= now() - make_interval(days => app.setting_int('stats_window_days', 90))
  HAVING count(*) >= app.setting_int('stats_min_sample', 10)
$$;

-- أكتر المهارات طلبًا: من القايمة المعتمدة بس، وبتظهر بس لو العينة كفاية
CREATE OR REPLACE FUNCTION app.sector_top_skills(p_category job_category, p_limit int DEFAULT 5)
RETURNS TABLE (skill_id uuid, name_ar text, jobs_count int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  WITH js AS (
    SELECT j.id FROM app.jobs j JOIN app.companies c ON c.id = j.company_id
    WHERE j.category = p_category AND j.status IN ('published','closed','expired') AND c.status = 'active'
      AND j.published_at >= now() - make_interval(days => app.setting_int('stats_window_days', 90))
  )
  SELECT s.id, s.name_ar, count(DISTINCT r.job_id)::int
  FROM js JOIN app.job_requirements r ON r.job_id = js.id
          JOIN app.skills s ON s.id = r.skill_id AND s.approved
  WHERE (SELECT count(*) FROM js) >= app.setting_int('stats_min_sample', 10)
  GROUP BY s.id, s.name_ar
  ORDER BY count(DISTINCT r.job_id) DESC, s.name_ar
  LIMIT greatest(p_limit, 0)
$$;

-- المسمى الوظيفي للوظايف العامة (public_job_list ماتغيّرش شكله)
CREATE OR REPLACE FUNCTION app.public_job_extra() RETURNS TABLE (job_id uuid, job_title_id uuid, job_title_ar text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT j.id, j.job_title_id, t.name_ar
  FROM app.jobs j JOIN app.companies c ON c.id = j.company_id LEFT JOIN app.job_titles t ON t.id = j.job_title_id
  WHERE j.status = 'published' AND (j.expires_at IS NULL OR j.expires_at > now()) AND c.status = 'active'
    AND app.subscription_allows_activity(j.company_id)
$$;

-- نفس الوظايف العامة، ومعاها شرط الاشتراك (الوظيفة بتختفي من العام بعد مهلة الـ 7 أيام فورًا من غير انتظار المهمة المجدولة)
CREATE OR REPLACE FUNCTION app.public_job_list()
RETURNS TABLE (id uuid, slug text, category job_category, title text, description text, city text, area text,
               employment_type employment_type, workplace workplace_type, work_days smallint[], start_time time,
               end_time time, shift shift_type, weekly_hours numeric, salary_min numeric, salary_max numeric,
               salary_basis salary_basis, company_name text, industry text, confidential boolean,
               published_at timestamptz, expires_at timestamptz, avg_response_days numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
SELECT j.id, j.slug, j.category, j.title, j.description, j.city, j.area, j.employment_type, j.workplace,
       j.work_days, j.start_time, j.end_time, j.shift, j.weekly_hours,
       CASE WHEN j.show_salary THEN j.salary_min END,
       CASE WHEN j.show_salary THEN j.salary_max END,
       CASE WHEN j.show_salary THEN j.salary_basis END,
       CASE WHEN j.confidential THEN NULL ELSE c.name END,
       c.industry, j.confidential, j.published_at, j.expires_at, c.avg_response_days
FROM app.jobs j JOIN app.companies c ON c.id = j.company_id
WHERE j.status = 'published' AND (j.expires_at IS NULL OR j.expires_at > now()) AND c.status = 'active'
  AND app.subscription_allows_activity(j.company_id)
$$;

-- ---------------------------------------------------------------------
-- 4. توثيق الشركات
-- ---------------------------------------------------------------------
ALTER TYPE verification_status ADD VALUE IF NOT EXISTS 'needs_correction';

ALTER TABLE companies ADD COLUMN verification_expires_at timestamptz;
ALTER TABLE company_documents ADD COLUMN reason_code text
  CHECK (reason_code IN ('doc_expired','name_mismatch','phone_not_company','activity_not_suitable','docs_unclear','other'));
ALTER TABLE company_documents ADD COLUMN note text;                        -- بتظهر للشركة (مفيش ملاحظات داخلية هنا)

-- فحوصات التوثيق (مستندات / مكالمة). للأدمن بس.
CREATE TABLE company_verification_checks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('phone_call')),
  result       text NOT NULL CHECK (result IN ('passed','failed','no_answer')),
  phone_called text NOT NULL,                                               -- الرقم الرسمي (من السجل التجاري)، مش اللي كتبته الشركة
  note         text,
  checked_by   uuid NOT NULL REFERENCES admin_users(id),
  checked_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON company_verification_checks(company_id, checked_at);

-- الشركة بتطلب التوثيق بعد ما ترفع المستندين
CREATE OR REPLACE FUNCTION app.request_verification() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid := app.current_company(); cv verification_status; t text;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_staff_role() IS DISTINCT FROM 'company_owner' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT verification INTO cv FROM app.companies WHERE id = cid;
  IF cv IN ('pending','verified') THEN RAISE EXCEPTION 'verification_not_requestable (%)', cv; END IF;
  FOREACH t IN ARRAY ARRAY['commercial_register','tax_card'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM (SELECT DISTINCT ON (doc_type) doc_type, status FROM app.company_documents
                     WHERE company_id = cid AND doc_type IN ('commercial_register','tax_card')
                     ORDER BY doc_type, created_at DESC) d
      WHERE d.doc_type = t AND d.status = 'pending') THEN
      RAISE EXCEPTION 'documents_incomplete (%)', t;
    END IF;
  END LOOP;
  UPDATE app.companies SET verification = 'pending' WHERE id = cid;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, before)
  VALUES ('staff', app.current_user_id(), cid, 'verification.request', 'company', cid, jsonb_build_object('from', cv));
END $$;

CREATE OR REPLACE FUNCTION app.record_verification_call(p_company uuid, p_result text, p_phone text, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); id uuid;
BEGIN
  IF coalesce(trim(p_phone), '') = '' THEN RAISE EXCEPTION 'phone_required'; END IF;
  INSERT INTO app.company_verification_checks(company_id, kind, result, phone_called, note, checked_by)
  VALUES (p_company, 'phone_call', p_result, p_phone, p_note, adm) RETURNING company_verification_checks.id INTO id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
  VALUES ('admin', adm, p_company, 'verification.call', 'company', p_company, jsonb_build_object('result', p_result));
  RETURN id;
END $$;

-- القرار: موثّقة / محتاجة تصحيح / مرفوضة. «موثّقة» محتاجة مكالمة ناجحة بعد آخر رفع مستندات.
CREATE OR REPLACE FUNCTION app.verify_company(p_company uuid, p_decision text, p_reason_code text DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); c app.companies; last_upload timestamptz; new_status verification_status;
BEGIN
  IF p_decision NOT IN ('verified','needs_correction','rejected') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  SELECT * INTO c FROM app.companies WHERE id = p_company FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'company_not_found'; END IF;
  IF c.verification <> 'pending' THEN RAISE EXCEPTION 'verification_not_pending (%)', c.verification; END IF;
  IF p_decision <> 'verified' AND p_reason_code IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;   -- T-V3
  IF p_decision = 'verified' THEN
    SELECT max(created_at) INTO last_upload FROM app.company_documents WHERE company_id = p_company;
    IF NOT EXISTS (SELECT 1 FROM app.company_verification_checks
                   WHERE company_id = p_company AND kind = 'phone_call' AND result = 'passed' AND checked_at >= last_upload) THEN
      RAISE EXCEPTION 'phone_call_required';                                                   -- T-V4
    END IF;
  END IF;
  new_status := p_decision::verification_status;
  UPDATE app.company_documents d SET status = new_status, reason_code = p_reason_code, note = p_note,
         reviewed_by = adm, reviewed_at = now()
   WHERE d.company_id = p_company AND d.status = 'pending';
  UPDATE app.companies SET verification = new_status,
         verified_at = CASE WHEN p_decision = 'verified' THEN now() ELSE verified_at END,
         verification_expires_at = CASE WHEN p_decision = 'verified'
              THEN now() + make_interval(months => app.setting_int('verification_valid_months', 12)) ELSE verification_expires_at END,
         status = CASE WHEN p_decision = 'verified' AND status = 'pending_verification' THEN 'active'::company_status ELSE status END
   WHERE id = p_company;
  IF p_decision IN ('verified','rejected') THEN
    INSERT INTO app.admin_actions(action, target_type, target_id, reason_code, note, performed_by)
    VALUES (CASE WHEN p_decision = 'verified' THEN 'verify_company' ELSE 'reject_company' END::admin_action_kind,
            'company', p_company, coalesce(p_reason_code, 'verified'), p_note, adm);
  END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason, before, after)
  VALUES ('admin', adm, p_company, 'verification.decision', 'company', p_company, p_reason_code,
          jsonb_build_object('status', c.verification), jsonb_build_object('status', p_decision));
END $$;

-- فتح مستند شركة: أدمن بس، ومتسجّل (T-V6)
CREATE OR REPLACE FUNCTION app.open_company_document(p_doc uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); d app.company_documents;
BEGIN
  SELECT * INTO d FROM app.company_documents WHERE id = p_doc;
  IF d.id IS NULL THEN RAISE EXCEPTION 'document_not_found'; END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('admin', adm, d.company_id, 'company_document.open', 'company_document', d.id);
  RETURN d.storage_key;
END $$;

-- للمهمة المجدولة: شركات توثيقها قرّب ينتهي (تنبيه قبل بـ 30 يوم)
CREATE OR REPLACE FUNCTION app.verification_renewal_due() RETURNS TABLE (company_id uuid, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT id, verification_expires_at FROM app.companies
  WHERE verification = 'verified' AND verification_expires_at IS NOT NULL
    AND verification_expires_at <= now() + make_interval(days => app.setting_int('verification_renewal_notice_days', 30))
$$;

-- ---------------------------------------------------------------------
-- 5. الإبلاغ عن الوظايف والشركات والمرشحين
-- ---------------------------------------------------------------------
ALTER TABLE complaints ADD COLUMN target_kind text CHECK (target_kind IN ('job','company','candidate'));
ALTER TABLE complaints ADD COLUMN target_candidate_id uuid REFERENCES candidates(id) ON DELETE SET NULL;
ALTER TABLE complaints ADD COLUMN reason_code text CHECK (reason_code IN
  ('money_request','sensitive_data_request','fake_job','discriminatory','misleading','fake_data','inappropriate_behavior','other'));
ALTER TABLE complaints ADD COLUMN evidence_key text;
ALTER TABLE complaints ADD COLUMN priority smallint NOT NULL DEFAULT 2 CHECK (priority IN (1, 2));   -- 1 = أولوية (فلوس / بيانات حساسة)
ALTER TABLE complaints ADD COLUMN counts_toward_hide boolean NOT NULL DEFAULT true;
ALTER TABLE complaints ADD COLUMN decision text CHECK (decision IN ('upheld','dismissed'));
ALTER TABLE complaints ADD COLUMN decided_at timestamptz;
ALTER TABLE complaints ADD COLUMN escalated_at timestamptz;
ALTER TABLE complaints ADD CONSTRAINT complaints_decided_has_reason CHECK (
  decision IS NULL OR (handled_by IS NOT NULL AND decided_at IS NOT NULL AND length(trim(coalesce(resolution, ''))) >= 10));
CREATE UNIQUE INDEX complaints_one_job_report ON complaints(from_id, job_id, reason_code) WHERE target_kind = 'job';        -- T-R2
CREATE UNIQUE INDEX complaints_one_company_report ON complaints(from_id, company_id, reason_code) WHERE target_kind = 'company';
CREATE INDEX ON complaints(status, priority, created_at);

-- إخفاء الوظيفة المؤقت: بيتسجل ليه حدث، والشركة بترد (3 أيام عمل)، والأدمن بيقرر
CREATE TABLE job_hide_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id           uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  company_id       uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  trigger_kind     text NOT NULL CHECK (trigger_kind IN ('auto_reports')),
  reason_code      text NOT NULL,
  report_count     int NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  response_due_at  timestamptz NOT NULL,
  company_response text,
  responded_at     timestamptz,
  escalated_at     timestamptz,
  decision         text CHECK (decision IN ('restored','kept_hidden')),
  decided_by       uuid REFERENCES admin_users(id),
  decided_at       timestamptz,
  decision_reason  text,
  CHECK (decision IS NULL OR (decided_by IS NOT NULL AND decided_at IS NOT NULL AND length(trim(coalesce(decision_reason, ''))) >= 10))
);
CREATE INDEX ON job_hide_events(company_id, created_at);
CREATE INDEX ON job_hide_events(job_id) WHERE decision IS NULL;

CREATE OR REPLACE FUNCTION app.report_job(p_job uuid, p_reason text, p_body text DEFAULT NULL, p_evidence text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cand uuid := app.current_candidate(); j app.jobs; cid uuid; bad int; counted boolean; cnt int; thr int;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cand IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;   -- T-R1
  IF NOT EXISTS (SELECT 1 FROM app.candidates WHERE id = cand AND phone_verified_at IS NOT NULL AND anonymized_at IS NULL) THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF p_reason NOT IN ('money_request','sensitive_data_request','fake_job','discriminatory','misleading','other') THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  SELECT * INTO j FROM app.jobs WHERE id = p_job AND status NOT IN ('draft','pending_review');
  IF j.id IS NULL THEN RAISE EXCEPTION 'job_not_found'; END IF;
  SELECT count(*) INTO bad FROM app.complaints WHERE from_kind = 'candidate' AND from_id = cand AND decision = 'dismissed';
  counted := bad < app.setting_int('false_report_flag_threshold', 5);                                                    -- T-R8
  BEGIN
    INSERT INTO app.complaints(from_kind, from_id, company_id, job_id, body, target_kind, reason_code, evidence_key, priority, counts_toward_hide)
    VALUES ('candidate', cand, j.company_id, p_job, coalesce(p_body, ''), 'job', p_reason, p_evidence,
            CASE WHEN p_reason IN ('money_request','sensitive_data_request') THEN 1 ELSE 2 END, counted)
    RETURNING id INTO cid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'duplicate_report';                                               -- T-R2
  END;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('candidate', cand, j.company_id, 'report.job', 'job', p_job, p_reason);

  IF counted AND p_reason IN ('money_request','sensitive_data_request','fake_job') AND j.status = 'published' THEN       -- T-R3
    thr := app.setting_int('report_autohide_threshold', 3);
    SELECT count(DISTINCT from_id) INTO cnt FROM app.complaints
     WHERE job_id = p_job AND target_kind = 'job' AND from_kind = 'candidate' AND counts_toward_hide
       AND reason_code IN ('money_request','sensitive_data_request','fake_job') AND coalesce(decision, '') <> 'dismissed';
    IF cnt >= thr THEN
      UPDATE app.jobs SET status = 'hidden' WHERE id = p_job;
      INSERT INTO app.job_hide_events(job_id, company_id, trigger_kind, reason_code, report_count, response_due_at)
      VALUES (p_job, j.company_id, 'auto_reports', p_reason, cnt,
              app.add_working_days(now(), app.setting_int('company_response_working_days', 3)));
      -- admin_actions بيحتاج أدمن بعينه، فالإخفاء التلقائي بيتسجل هنا (T-R4)
      INSERT INTO app.audit_log(actor_kind, company_id, action, entity_type, entity_id, reason, after)
      VALUES ('system', j.company_id, 'job.auto_hide', 'job', p_job, 'auto_hide_reports', jsonb_build_object('reports', cnt));
      -- المتقدمين على الوظيفة بيتبلّغوا، وطلباتهم ومقابلاتهم ماتتأثرش (T-R7)
      INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
      SELECT 'candidate', a.candidate_id, a.company_id, 'sms', 'job_hidden_for_review'
      FROM app.applications a
      WHERE a.job_id = p_job AND a.status NOT IN ('draft','withdrawn','rejected','hired','offer_declined','job_closed');
    END IF;
  END IF;
  RETURN cid;
END $$;

CREATE OR REPLACE FUNCTION app.report_company(p_company uuid, p_reason text, p_body text DEFAULT NULL, p_evidence text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cand uuid := app.current_candidate(); cid uuid; bad int;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'candidate' OR cand IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.candidates WHERE id = cand AND phone_verified_at IS NOT NULL AND anonymized_at IS NULL) THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF p_reason NOT IN ('money_request','sensitive_data_request','fake_job','discriminatory','misleading','other') THEN RAISE EXCEPTION 'invalid_reason'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.companies WHERE id = p_company) THEN RAISE EXCEPTION 'company_not_found'; END IF;
  SELECT count(*) INTO bad FROM app.complaints WHERE from_kind = 'candidate' AND from_id = cand AND decision = 'dismissed';
  BEGIN
    -- بلاغ عن شركة كاملة: أولوية مراجعة بس، مفيش إخفاء تلقائي (الإخفاء للوظيفة المبلَّغ عنها بس)
    INSERT INTO app.complaints(from_kind, from_id, company_id, body, target_kind, reason_code, evidence_key, priority, counts_toward_hide)
    VALUES ('candidate', cand, p_company, coalesce(p_body, ''), 'company', p_reason, p_evidence,
            CASE WHEN p_reason IN ('money_request','sensitive_data_request') THEN 1 ELSE 2 END,
            bad < app.setting_int('false_report_flag_threshold', 5))
    RETURNING id INTO cid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'duplicate_report';
  END;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('candidate', cand, p_company, 'report.company', 'company', p_company, p_reason);
  RETURN cid;
END $$;

-- الشركة بتبلّغ عن مرشح اتعامل معاها: مراجعة أدمن بس، مفيش أي إجراء تلقائي عليه
CREATE OR REPLACE FUNCTION app.report_candidate(p_candidate uuid, p_reason text, p_body text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE cid uuid;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_staff_role() NOT IN ('company_owner','recruiter') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_reason NOT IN ('fake_data','inappropriate_behavior','other') THEN RAISE EXCEPTION 'invalid_reason'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.applications WHERE candidate_id = p_candidate AND company_id = app.current_company() AND status <> 'draft') THEN
    RAISE EXCEPTION 'candidate_not_found';                                   -- مفيش علاقة = مش موجود (مايكشفش وجود مرشح)
  END IF;
  INSERT INTO app.complaints(from_kind, from_id, company_id, body, target_kind, target_candidate_id, reason_code, priority, counts_toward_hide)
  VALUES ('staff', app.current_user_id(), app.current_company(), coalesce(p_body, ''), 'candidate', p_candidate, p_reason, 2, false)
  RETURNING id INTO cid;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('staff', app.current_user_id(), app.current_company(), 'report.candidate', 'candidate', p_candidate, p_reason);
  RETURN cid;
END $$;

-- قرار الأدمن في البلاغ (لازم سبب مكتوب 10 حروف على الأقل)
CREATE OR REPLACE FUNCTION app.decide_complaint(p_id uuid, p_decision text, p_resolution text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); c app.complaints;
BEGIN
  IF p_decision NOT IN ('upheld','dismissed') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  IF length(trim(coalesce(p_resolution, ''))) < 10 THEN RAISE EXCEPTION 'resolution_too_short'; END IF;
  SELECT * INTO c FROM app.complaints WHERE id = p_id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'complaint_not_found'; END IF;
  IF c.decision IS NOT NULL THEN RAISE EXCEPTION 'already_decided'; END IF;
  UPDATE app.complaints SET decision = p_decision, resolution = p_resolution, handled_by = adm, decided_at = now(), status = 'done'
   WHERE id = p_id;
  IF c.from_kind = 'candidate' THEN       -- المبلّغ بيعرف النتيجة، من غير تفاصيل عن الشركة
    INSERT INTO app.notifications(recipient_kind, recipient_id, company_id, channel, template)
    VALUES ('candidate', c.from_id, NULL, 'sms', 'report_outcome');
  END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('admin', adm, c.company_id, 'report.decision', 'complaint', p_id, p_decision);
END $$;

CREATE OR REPLACE FUNCTION app.decide_job_hide(p_event uuid, p_decision text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE adm uuid := app.require_admin(); e app.job_hide_events; j app.jobs;
BEGIN
  IF p_decision NOT IN ('restored','kept_hidden') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 10 THEN RAISE EXCEPTION 'resolution_too_short'; END IF;
  SELECT * INTO e FROM app.job_hide_events WHERE id = p_event FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'event_not_found'; END IF;
  IF e.decision IS NOT NULL THEN RAISE EXCEPTION 'already_decided'; END IF;
  SELECT * INTO j FROM app.jobs WHERE id = e.job_id;
  UPDATE app.job_hide_events SET decision = p_decision, decided_by = adm, decided_at = now(), decision_reason = p_reason WHERE id = p_event;
  IF p_decision = 'restored' AND j.status = 'hidden' THEN
    UPDATE app.jobs SET status = CASE WHEN j.expires_at IS NOT NULL AND j.expires_at <= now() THEN 'expired'::job_status ELSE 'published'::job_status END
     WHERE id = j.id;
    INSERT INTO app.admin_actions(action, target_type, target_id, reason_code, note, performed_by)
    VALUES ('unhide_job', 'job', j.id, 'report_dismissed', p_reason, adm);
  ELSIF p_decision = 'kept_hidden' THEN
    INSERT INTO app.admin_actions(action, target_type, target_id, reason_code, note, performed_by)
    VALUES ('hide_job', 'job', j.id, 'report_confirmed', p_reason, adm);
  END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, reason)
  VALUES ('admin', adm, e.company_id, 'job_hide.decision', 'job', e.job_id, p_decision);
END $$;

-- ردّ الشركة على إخفاء وظيفتها (خلال 3 أيام عمل)
CREATE OR REPLACE FUNCTION app.respond_to_job_hide(p_event uuid, p_response text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE e app.job_hide_events;
BEGIN
  IF app.ctx('actor_kind') IS DISTINCT FROM 'staff' OR app.current_staff_role() NOT IN ('company_owner','recruiter') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT * INTO e FROM app.job_hide_events WHERE id = p_event AND company_id = app.current_company() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'event_not_found'; END IF;                   -- شركة تانية = مش موجود
  IF e.decision IS NOT NULL THEN RAISE EXCEPTION 'already_decided'; END IF;
  IF now() > e.response_due_at THEN RAISE EXCEPTION 'response_window_closed'; END IF;
  IF length(trim(coalesce(p_response, ''))) < 10 THEN RAISE EXCEPTION 'response_too_short'; END IF;
  UPDATE app.job_hide_events SET company_response = p_response, responded_at = now() WHERE id = e.id;
  INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id)
  VALUES ('staff', app.current_user_id(), e.company_id, 'job_hide.response', 'job', e.job_id);
END $$;

-- ---------------------------------------------------------------------
-- 6. حصة التقديم + قواعد الاشتراك على الأنشطة (triggers)
-- ---------------------------------------------------------------------
-- سجل التسليم: بيتكتب من الـ trigger بس، مايتمسحش حتى لو الطلب اتمسح (حماية الحصة من «امسح وقدّم تاني»)
CREATE TABLE application_deliveries (
  id             bigserial PRIMARY KEY,
  candidate_id   uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id         uuid,
  application_id uuid,
  delivered_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON application_deliveries(candidate_id, delivered_at);
ALTER TABLE applications ADD COLUMN delivered_at timestamptz;                  -- وصل للشركة فعلًا (S8)
UPDATE applications SET delivered_at = submitted_at WHERE status <> 'draft' AND delivered_at IS NULL;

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
    lim := app.setting_int('weekly_application_limit', 10);
    SELECT count(*) INTO used FROM app.application_deliveries
     WHERE candidate_id = NEW.candidate_id AND delivered_at >= app.quota_week_start(now());
    IF used >= lim THEN RAISE EXCEPTION 'weekly_application_limit_reached'; END IF;                   -- S1
  END IF;
  NEW.delivered_at := now();
  INSERT INTO app.application_deliveries(candidate_id, job_id, application_id) VALUES (NEW.candidate_id, NEW.job_id, NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_app_delivery BEFORE INSERT OR UPDATE OF status, delivered_at ON applications
  FOR EACH ROW EXECUTE FUNCTION app.application_delivery_rules();

-- المرشح يشوف حصته (من غير ما يشوف سجلات الغير)
CREATE OR REPLACE FUNCTION app.my_application_quota() RETURNS TABLE (used int, weekly_limit int, resets_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT (SELECT count(*)::int FROM app.application_deliveries d
           WHERE d.candidate_id = app.current_candidate() AND d.delivered_at >= app.quota_week_start(now())),
         app.setting_int('weekly_application_limit', 10),
         app.quota_week_start(now()) + interval '7 days'
  WHERE app.current_candidate() IS NOT NULL
$$;

-- نشر الوظيفة: الشركة موثّقة، الاشتراك سارٍ، ما فيش تعدّي لحد الباقة، والمسمى من القايمة
CREATE OR REPLACE FUNCTION app.job_publish_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE c app.companies; maxj int; open_jobs int; t app.job_titles;
BEGIN
  IF NEW.job_title_id IS NOT NULL THEN
    SELECT * INTO t FROM app.job_titles WHERE id = NEW.job_title_id;
    IF t.category IS DISTINCT FROM NEW.category THEN RAISE EXCEPTION 'job_title_category_mismatch'; END IF;
  END IF;
  IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published')
     AND app.ctx('actor_kind') IN ('staff','admin') THEN
    SELECT * INTO c FROM app.companies WHERE id = NEW.company_id;
    IF c.status <> 'active' THEN RAISE EXCEPTION 'company_not_verified'; END IF;                    -- T-V1
    IF NOT app.subscription_allows_activity(NEW.company_id) THEN RAISE EXCEPTION 'subscription_inactive'; END IF;
    SELECT p.max_open_jobs INTO maxj FROM app.company_subscriptions s JOIN app.plans p ON p.code = s.plan_code WHERE s.company_id = NEW.company_id;
    SELECT count(*) INTO open_jobs FROM app.jobs WHERE company_id = NEW.company_id AND status = 'published' AND id <> NEW.id;
    IF open_jobs >= maxj THEN RAISE EXCEPTION 'plan_open_jobs_limit'; END IF;
    IF NEW.job_title_id IS NULL AND EXISTS (SELECT 1 FROM app.job_titles WHERE category = NEW.category AND approved) THEN
      RAISE EXCEPTION 'job_title_required';                                                         -- S6 (للقطاعات اللي ليها قايمة معتمدة)
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_jobs_publish_rules BEFORE INSERT OR UPDATE OF status, job_title_id, category ON jobs
  FOR EACH ROW EXECUTE FUNCTION app.job_publish_rules();

-- الشركة منتهية الاشتراك: مقابلات جديدة وعروض جديدة ممنوعة. الجاري بيكمّل.
CREATE OR REPLACE FUNCTION app.subscription_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF app.ctx('actor_kind') = 'staff'
     AND (TG_OP = 'INSERT' OR (TG_TABLE_NAME = 'offer_letters' AND OLD.status = 'draft' AND NEW.status = 'sent'))
     AND NOT app.subscription_allows_activity(NEW.company_id) THEN
    RAISE EXCEPTION 'subscription_inactive';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_interviews_sub BEFORE INSERT ON interviews FOR EACH ROW EXECUTE FUNCTION app.subscription_gate();
CREATE TRIGGER trg_offers_sub BEFORE INSERT OR UPDATE OF status ON offer_letters FOR EACH ROW EXECUTE FUNCTION app.subscription_gate();

-- حد أعضاء الفريق حسب الباقة
CREATE OR REPLACE FUNCTION app.staff_limit_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE maxm int; n int;
BEGIN
  IF app.ctx('actor_kind') IN ('staff','admin') AND NEW.status = 'active' THEN
    SELECT p.max_team_members INTO maxm FROM app.company_subscriptions s JOIN app.plans p ON p.code = s.plan_code WHERE s.company_id = NEW.company_id;
    SELECT count(*) INTO n FROM app.staff_users WHERE company_id = NEW.company_id AND status = 'active' AND id <> NEW.id;
    IF maxm IS NOT NULL AND n >= maxm THEN RAISE EXCEPTION 'plan_team_limit'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_staff_limit BEFORE INSERT ON staff_users FOR EACH ROW EXECUTE FUNCTION app.staff_limit_rules();

-- ---------------------------------------------------------------------
-- 7. مهام مجدولة (app_jobs بس)
-- ---------------------------------------------------------------------
-- بتخزّن الحالة الفعلية للاشتراكات، وبتوقف وظايف الشركات المنتهية (مهلة الـ 7 أيام خلصت). بترجع عدد الوظايف اللي اتوقفت.
CREATE OR REPLACE FUNCTION app.enforce_subscription_states() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE n int;
BEGIN
  UPDATE app.company_subscriptions s SET status = app.effective_subscription_status(s.company_id)
   WHERE s.status IS DISTINCT FROM app.effective_subscription_status(s.company_id)
     AND NOT (s.status = 'trial' AND app.effective_subscription_status(s.company_id) = 'trial');
  UPDATE app.jobs j SET status = 'paused', paused_reason = 'subscription_lapsed'
   WHERE j.status = 'published' AND app.effective_subscription_status(j.company_id) IN ('lapsed','deleted');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- شركات اشتراكها هيخلص بعد 7 أو 3 أو 1 يوم (تنبيه الشركة)
CREATE OR REPLACE FUNCTION app.subscriptions_to_remind() RETURNS TABLE (company_id uuid, days_left int, payment_method payment_method_kind)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  SELECT s.company_id, (s.current_period_end::date - now()::date)::int, s.payment_method
  FROM app.company_subscriptions s
  WHERE s.current_period_end > now() AND (s.current_period_end::date - now()::date) IN (7, 3, 1)
$$;

-- تصعيد البلاغات اللي عدّى عليها 24 ساعة من غير قرار
CREATE OR REPLACE FUNCTION app.escalate_overdue_reports() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE h int := app.setting_int('report_review_hours', 24); n1 int; n2 int;
BEGIN
  WITH up AS (UPDATE app.job_hide_events SET escalated_at = now()
               WHERE decision IS NULL AND escalated_at IS NULL AND created_at < now() - make_interval(hours => h)
               RETURNING company_id, job_id),
       ins AS (INSERT INTO app.audit_log(actor_kind, company_id, action, entity_type, entity_id, reason)
               SELECT 'system', company_id, 'report.escalated', 'job', job_id, 'job_hide_unreviewed' FROM up RETURNING 1)
  SELECT count(*) INTO n1 FROM up;
  WITH up AS (UPDATE app.complaints SET escalated_at = now()
               WHERE decision IS NULL AND priority = 1 AND escalated_at IS NULL AND created_at < now() - make_interval(hours => h)
               RETURNING company_id, id),
       ins AS (INSERT INTO app.audit_log(actor_kind, company_id, action, entity_type, entity_id, reason)
               SELECT 'system', company_id, 'report.escalated', 'complaint', id, 'priority_report_unreviewed' FROM up RETURNING 1)
  SELECT count(*) INTO n2 FROM up;
  RETURN n1 + n2;
END $$;

-- ---------------------------------------------------------------------
-- 8. RLS
-- ---------------------------------------------------------------------
ALTER TABLE company_subscriptions ENABLE ROW LEVEL SECURITY; ALTER TABLE company_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY subs_read ON company_subscriptions FOR SELECT USING (app.is_admin() OR company_id = app.current_company());
ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY; ALTER TABLE subscription_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY payments_read ON subscription_payments FOR SELECT USING (app.is_admin() OR company_id = app.current_company());
ALTER TABLE company_verification_checks ENABLE ROW LEVEL SECURITY; ALTER TABLE company_verification_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY checks_admin ON company_verification_checks FOR SELECT USING (app.is_admin());           -- الشركة ماتشوفش فحوصات الأدمن
ALTER TABLE job_hide_events ENABLE ROW LEVEL SECURITY; ALTER TABLE job_hide_events FORCE ROW LEVEL SECURITY;
CREATE POLICY hide_read ON job_hide_events FOR SELECT USING (app.is_admin() OR company_id = app.current_company());
ALTER TABLE candidate_preferred_categories ENABLE ROW LEVEL SECURITY; ALTER TABLE candidate_preferred_categories FORCE ROW LEVEL SECURITY;
CREATE POLICY prefs_self ON candidate_preferred_categories
  USING (app.is_admin() OR candidate_id = app.current_candidate()) WITH CHECK (candidate_id = app.current_candidate());
ALTER TABLE application_deliveries ENABLE ROW LEVEL SECURITY; ALTER TABLE application_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY deliveries_admin ON application_deliveries FOR SELECT USING (app.is_admin());

-- T-R5: الشركة ماتشوفش بلاغات المرشحين أبدًا. المبلّغ بيشوف بلاغاته، والشركة بتشوف بلاغاتها هي عن مرشحين.
ALTER TABLE complaints ENABLE ROW LEVEL SECURITY; ALTER TABLE complaints FORCE ROW LEVEL SECURITY;
CREATE POLICY complaints_admin ON complaints FOR SELECT USING (app.is_admin());
CREATE POLICY complaints_reporter ON complaints FOR SELECT USING (from_kind = 'candidate' AND from_id = app.current_candidate());
CREATE POLICY complaints_company_own ON complaints FOR SELECT
  USING (from_kind = 'staff' AND target_kind = 'candidate' AND company_id = app.current_company());

-- ---------------------------------------------------------------------
-- 9. صلاحيات
-- ---------------------------------------------------------------------
-- (أ) إصلاح ثغرات: الشركة ماتقدرش تعدّل حالة توثيقها ولا مستنداتها
REVOKE UPDATE ON companies FROM app_user;
GRANT UPDATE (name, industry, size_band, public_page) ON companies TO app_user;
REVOKE UPDATE, DELETE ON company_documents FROM app_user;
REVOKE SELECT, INSERT ON company_documents FROM app_user;
GRANT SELECT (id, company_id, doc_type, status, reviewed_at, created_at, reason_code, note) ON company_documents TO app_user;   -- storage_key مش متاح
GRANT INSERT (company_id, doc_type, storage_key) ON company_documents TO app_user;
-- (ب) البلاغات: الكتابة من الدوال بس
REVOKE INSERT, UPDATE, DELETE ON complaints FROM app_user;
-- (ج) جداول جديدة
REVOKE INSERT, UPDATE, DELETE ON job_titles, skills FROM app_user;      -- لو اتمنحت قبل كده (مش متوقع)
GRANT SELECT ON plans, job_titles, skills TO app_user;
GRANT SELECT ON company_subscriptions, subscription_payments, company_verification_checks, job_hide_events TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON candidate_preferred_categories TO app_user;
GRANT SELECT ON application_deliveries TO app_user;                      -- RLS: أدمن بس
GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO app_user;

-- (د) EXECUTE باسم كل دالة (مفيش منح عام)
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.effective_subscription_status(uuid), app.subscription_allows_activity(uuid),
      app.add_working_days(timestamptz, int), app.quota_week_start(timestamptz), app.my_application_quota(),
      app.sector_salary_stats(job_category, salary_basis), app.sector_top_skills(job_category, int),
      app.public_job_extra(), app.public_job_list(),
      app.start_trial(uuid, text, int, boolean), app.activate_subscription(uuid, text, payment_method_kind, text, text, numeric, int),
      app.cancel_subscription(), app.set_catalog_approval(text, uuid, boolean),
      app.request_verification(), app.record_verification_call(uuid, text, text, text), app.verify_company(uuid, text, text, text),
      app.open_company_document(uuid),
      app.report_job(uuid, text, text, text), app.report_company(uuid, text, text, text), app.report_candidate(uuid, text, text),
      app.decide_complaint(uuid, text, text), app.decide_job_hide(uuid, text, text), app.respond_to_job_hide(uuid, text)
  TO app_user;
-- داخلية: require_admin، create_default_subscription، application_delivery_rules، job_publish_rules، subscription_gate، staff_limit_rules
-- المهام المجدولة فقط:
GRANT EXECUTE ON FUNCTION app.enforce_subscription_states(), app.subscriptions_to_remind(), app.escalate_overdue_reports(),
      app.verification_renewal_due() TO app_jobs;
