-- =====================================================================
-- منصة التوظيف بالدليل — Database Schema v0.6 (PostgreSQL 16)
-- المرجع: Master Product Blueprint v1.6 (الأقسام 1-أ، 5، 6، 7، 8، 9، 10-أ، 10-ج)
-- ترتيب التشغيل: schema.sql ← 002_post_hire.sql ← 003_internships.sql
--
-- مبادئ:
--  * كل جدول خاص بشركة فيه company_id، ومعزول بـ Row-Level Security (RLS).
--  * كل معلومة عن المرشح متخزنة بمصدرها وحالة تحققها وتاريخها.
--  * مفيش رفض آلي: الـ AI بيكتب في match_results/requirement_checks بس،
--    وتغيير مرحلة الطلب بيتم من مستخدم بشري (changed_by إجباري).
--  * الموافقات منفصلة لكل غرض، وأي سحب بيتسجل ومايتمسحش.
--
-- سياق الجلسة اللي التطبيق لازم يضبطه في كل transaction:
--   SET LOCAL app.actor_kind   = 'staff' | 'candidate' | 'admin' | 'system';
--   SET LOCAL app.company_id   = '<uuid>'   -- للموظفين
--   SET LOCAL app.candidate_id = '<uuid>'   -- للمرشحين
--   SET LOCAL app.user_id      = '<uuid>'   -- للموظفين والأدمن
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS citext;

CREATE SCHEMA IF NOT EXISTS app;
SET search_path = app, public;

-- أمان: مفيش دور غير موثوق يقدر ينشئ objects في public أو app (يمنع shadowing لدوال SECURITY DEFINER)
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA app FROM PUBLIC;

-- أمان: أي دالة جديدة مالهاش EXECUTE لـ PUBLIC. كل دالة بتتمنح لدورها بالاسم (آخر الملف).
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;   -- لدور الـ migrations (IN SCHEMA مايقدرش يشيل منح PUBLIC)

-- ---------------------------------------------------------------------
-- Session helpers
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.ctx(name text) RETURNS text
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.' || name, true), '') $$;

CREATE OR REPLACE FUNCTION app.current_company() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT app.ctx('company_id')::uuid $$;

CREATE OR REPLACE FUNCTION app.current_candidate() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT app.ctx('candidate_id')::uuid $$;

CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT app.ctx('user_id')::uuid $$;

CREATE OR REPLACE FUNCTION app.is_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT coalesce(app.ctx('actor_kind') IN ('admin','system'), false) $$;

CREATE OR REPLACE FUNCTION app.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
CREATE TYPE company_status        AS ENUM ('pending_verification','active','suspended','closed');
CREATE TYPE verification_status   AS ENUM ('not_submitted','pending','verified','rejected');
CREATE TYPE staff_role            AS ENUM ('company_owner','recruiter','dept_manager');
CREATE TYPE admin_role            AS ENUM ('admin','senior_admin');
CREATE TYPE account_status        AS ENUM ('active','disabled');
-- v1.4: 12 قطاع (Blueprint 1-أ). التركيز/المكتب في category_settings مش في الـ enum.
CREATE TYPE job_category          AS ENUM ('social_media','content','design','performance_marketing','ai_automation','marketing',
                                           'admin_secretarial','office_management','human_resources','accounting','sales','customer_service');
CREATE TYPE employment_type       AS ENUM ('full_time','part_time','freelance','internship');
CREATE TYPE workplace_type        AS ENUM ('onsite','remote','hybrid');
CREATE TYPE shift_type            AS ENUM ('none','morning_evening','rotating');
CREATE TYPE salary_basis          AS ENUM ('net','gross');
CREATE TYPE salary_structure      AS ENUM ('fixed','fixed_plus_commission');
CREATE TYPE job_status            AS ENUM ('draft','pending_review','published','paused','hidden','closed','expired');
CREATE TYPE job_track             AS ENUM ('standard','pilot');           -- pilot = voice interview + task enabled
CREATE TYPE requirement_kind      AS ENUM ('must','nice');
CREATE TYPE fact_type             AS ENUM ('experience','education','skill','language','certificate','location','expected_salary','availability','other');
CREATE TYPE fact_source           AS ENUM ('cv','voice_intro','manual','voice_interview','written_interview','task','document','human_verified','internship');
CREATE TYPE fact_status           AS ENUM ('extracted','candidate_confirmed','candidate_corrected','verified','disputed');
CREATE TYPE apply_method          AS ENUM ('cv','voice','manual');
CREATE TYPE application_status    AS ENUM ('draft','submitted','voice_requested','under_review','shortlisted','interview_scheduled','offer','hired','offer_declined','rejected','withdrawn','job_closed');
CREATE TYPE check_result          AS ENUM ('met','not_met','unverified','partial');
CREATE TYPE confidence_level      AS ENUM ('low','medium','high');
CREATE TYPE match_state           AS ENUM ('ranked','insufficient_evidence');
CREATE TYPE voice_mode            AS ENUM ('voice','written');
CREATE TYPE voice_status          AS ENUM ('invited','in_progress','completed','expired','abandoned');
CREATE TYPE transcription_status  AS ENUM ('pending','done','unreadable','failed');
CREATE TYPE interview_status      AS ENUM ('proposed','confirmed','reschedule_requested','cancelled_by_candidate','cancelled_by_company','attended','no_show');
CREATE TYPE decision_kind         AS ENUM ('hired','rejected','offer_declined');
CREATE TYPE leave_reason          AS ENUM ('better_offer','schedule_location','performance','personal','unknown','other');
CREATE TYPE consent_purpose       AS ENUM ('application_processing','voice_recording','company_talent_pool','job_alerts','telegram_channel','cross_company_sharing','hire_badge');
CREATE TYPE appeal_kind           AS ENUM ('data_correction','result_dispute','transcription_error','human_review');
CREATE TYPE appeal_status         AS ENUM ('submitted','in_review','accepted','rejected');
CREATE TYPE notify_channel        AS ENUM ('sms','email','telegram','whatsapp');
CREATE TYPE notify_status         AS ENUM ('queued','sent','delivered','opened','failed');
CREATE TYPE interest_response     AS ENUM ('pending','interested','not_interested','expired');
CREATE TYPE admin_action_kind     AS ENUM ('disable_account','enable_account','hide_job','unhide_job','suspend_company','unsuspend_company','verify_company','reject_company');
CREATE TYPE request_status        AS ENUM ('open','in_progress','done','rejected');

-- ---------------------------------------------------------------------
-- Companies & staff
-- ---------------------------------------------------------------------
CREATE TABLE companies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL,
  industry           text,
  size_band          text,
  status             company_status NOT NULL DEFAULT 'pending_verification',
  verification       verification_status NOT NULL DEFAULT 'not_submitted',
  verified_at        timestamptz,
  public_page        boolean NOT NULL DEFAULT false,        -- Phase 3
  avg_response_days  numeric(5,1),                          -- يتحسب من بيانات فعلية فقط؛ NULL = مايظهرش للمرشح
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_companies_upd BEFORE UPDATE ON companies FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE company_documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  doc_type     text NOT NULL CHECK (doc_type IN ('commercial_register','tax_card','other')),
  storage_key  text NOT NULL,                               -- object storage key (encrypted bucket)
  status       verification_status NOT NULL DEFAULT 'pending',
  reviewed_by  uuid,
  reviewed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON company_documents(company_id);

CREATE TABLE staff_users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  full_name    text NOT NULL,
  email        citext NOT NULL UNIQUE,
  phone        text,
  role         staff_role NOT NULL,
  status       account_status NOT NULL DEFAULT 'active',
  last_login_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON staff_users(company_id);

-- Department managers see only the jobs they are assigned to
CREATE TABLE staff_job_access (
  staff_id   uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  job_id     uuid NOT NULL,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  PRIMARY KEY (staff_id, job_id)
);

CREATE TABLE admin_users (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name  text NOT NULL,
  email      citext NOT NULL UNIQUE,
  role       admin_role NOT NULL DEFAULT 'admin',
  status     account_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Candidates & profile facts
-- ---------------------------------------------------------------------
CREATE TABLE candidates (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name                  text NOT NULL,
  phone_e164                 text NOT NULL UNIQUE CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  phone_verified_at          timestamptz,                   -- آخر تحقق OTP
  email                      citext,
  city                       text,
  area                       text,
  job_search_status          text CHECK (job_search_status IN ('immediate','open_to_offers','not_looking')),
  original_acquisition_source text,                         -- أول مصدر جاب المرشح (مايتغيرش)
  original_utm               jsonb,
  data_updated_at            timestamptz NOT NULL DEFAULT now(), -- آخر تحديث للبيانات (تنبيه بعد 6 شهور)
  deletion_requested_at      timestamptz,
  anonymized_at              timestamptz,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_candidates_upd BEFORE UPDATE ON candidates FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE candidate_files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('cv','voice_intro','supporting_document')),
  storage_key   text NOT NULL,
  mime_type     text NOT NULL,
  size_bytes    bigint NOT NULL CHECK (size_bytes > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON candidate_files(candidate_id);

CREATE TABLE profile_facts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id    uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  fact_type       fact_type NOT NULL,
  value           jsonb NOT NULL,                          -- e.g. {"title":"Sales","company":"X","from":"2023-05","to":null}
  source          fact_source NOT NULL,
  source_file_id  uuid REFERENCES candidate_files(id) ON DELETE SET NULL,
  source_excerpt  text,                                    -- الجملة اللي اتاخدت منها المعلومة
  status          fact_status NOT NULL DEFAULT 'extracted',
  fact_date       date,                                    -- تاريخ المعلومة نفسها (مش الإدخال)
  verifiable      boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON profile_facts(candidate_id, fact_type);
CREATE TRIGGER trg_facts_upd BEFORE UPDATE ON profile_facts FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- ---------------------------------------------------------------------
-- Tracking: campaigns & referrals
-- ---------------------------------------------------------------------
CREATE TABLE campaigns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid REFERENCES companies(id) ON DELETE CASCADE,  -- NULL = platform campaign
  name        text NOT NULL,
  channel     text NOT NULL,                               -- facebook, linkedin, telegram, groups, sms...
  cost_egp    numeric(12,2) CHECK (cost_egp >= 0),
  started_at  date,
  ended_at    date,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE referral_codes (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9_-]{4,32}$'),
  owner_label text NOT NULL,                               -- اسم الشخص/الجهة اللي بترشّح
  company_id  uuid REFERENCES companies(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Jobs & requirements
-- ---------------------------------------------------------------------
CREATE TABLE jobs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  slug                text NOT NULL UNIQUE,                -- رابط ثابت مايتغيرش مع العنوان
  category            job_category NOT NULL,
  title               text NOT NULL,
  description         text NOT NULL,
  city                text NOT NULL,
  area                text,
  employment_type     employment_type NOT NULL,
  workplace           workplace_type NOT NULL,
  work_days           smallint[] NOT NULL CHECK (cardinality(work_days) BETWEEN 1 AND 7), -- 0=Sun..6=Sat
  start_time          time,
  end_time            time,
  shift               shift_type NOT NULL DEFAULT 'none',
  weekly_hours        numeric(4,1) CHECK (weekly_hours > 0 AND weekly_hours <= 84),
  schedule_is_must    boolean NOT NULL DEFAULT false,
  salary_min          numeric(12,2) NOT NULL CHECK (salary_min > 0),      -- إجباري داخليًا
  salary_max          numeric(12,2) NOT NULL,
  salary_basis        salary_basis NOT NULL,
  salary_structure    salary_structure NOT NULL DEFAULT 'fixed',
  show_salary         boolean NOT NULL DEFAULT false,
  confidential        boolean NOT NULL DEFAULT false,      -- شركة سرية
  track               job_track NOT NULL DEFAULT 'standard',
  shortlist_size      smallint NOT NULL DEFAULT 5 CHECK (shortlist_size BETWEEN 1 AND 50),
  response_sla_days   smallint CHECK (response_sla_days BETWEEN 1 AND 30), -- داخلي، مايظهرش كوعد
  status              job_status NOT NULL DEFAULT 'draft',
  published_at        timestamptz,
  expires_at          timestamptz,
  closed_at           timestamptz,
  created_by          uuid NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (salary_max >= salary_min),
  CHECK (start_time IS NULL OR end_time IS NOT NULL),
  CHECK (status <> 'published' OR published_at IS NOT NULL)
);
CREATE INDEX ON jobs(company_id, status);
CREATE INDEX ON jobs(status, category, city) WHERE status = 'published';
CREATE TRIGGER trg_jobs_upd BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
ALTER TABLE staff_job_access ADD FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE;

CREATE TABLE job_requirements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind        requirement_kind NOT NULL,
  text        text NOT NULL,
  weight      numeric(4,2) NOT NULL DEFAULT 1 CHECK (weight > 0 AND weight <= 10),
  fact_type   fact_type,                                   -- يساعد المطابقة
  position    smallint NOT NULL DEFAULT 0
);
CREATE INDEX ON job_requirements(job_id);

-- حد أقصى 5 شروط أساسية لكل وظيفة
CREATE OR REPLACE FUNCTION app.enforce_max_must() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'must' AND (SELECT count(*) FROM job_requirements WHERE job_id = NEW.job_id AND kind = 'must' AND id <> NEW.id) >= 5 THEN
    RAISE EXCEPTION 'max 5 must-have requirements per job';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_max_must BEFORE INSERT OR UPDATE ON job_requirements FOR EACH ROW EXECUTE FUNCTION app.enforce_max_must();

CREATE TABLE screening_questions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  stage       text NOT NULL CHECK (stage IN ('application','voice_interview')),
  qtype       text NOT NULL CHECK (qtype IN ('yes_no','choice','text','voice')),
  prompt      text NOT NULL,
  options     jsonb,
  required    boolean NOT NULL DEFAULT false,
  rubric      jsonb,                                       -- معايير ثابتة للتقييم (voice_interview)
  position    smallint NOT NULL DEFAULT 0
);
CREATE INDEX ON screening_questions(job_id, stage);

-- ---------------------------------------------------------------------
-- Consents (per purpose, never pre-checked, withdrawal kept)
-- ---------------------------------------------------------------------
CREATE TABLE consent_texts (
  purpose     consent_purpose NOT NULL,
  version     text NOT NULL,
  body_ar     text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (purpose, version)
);

CREATE TABLE consents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  purpose       consent_purpose NOT NULL,
  text_version  text NOT NULL,
  company_id    uuid REFERENCES companies(id) ON DELETE CASCADE,  -- نطاق: شركة (مثلاً بنك المواهب)
  job_id        uuid REFERENCES jobs(id) ON DELETE CASCADE,       -- نطاق: وظيفة (مثلاً التسجيل)
  granted_at    timestamptz NOT NULL DEFAULT now(),
  withdrawn_at  timestamptz,
  FOREIGN KEY (purpose, text_version) REFERENCES consent_texts(purpose, version),
  CHECK (withdrawn_at IS NULL OR withdrawn_at >= granted_at),
  CHECK (purpose NOT IN ('voice_recording') OR job_id IS NOT NULL),
  CHECK (purpose NOT IN ('company_talent_pool') OR company_id IS NOT NULL)
);
CREATE INDEX ON consents(candidate_id, purpose) WHERE withdrawn_at IS NULL;
CREATE UNIQUE INDEX consents_one_active ON consents(candidate_id, purpose, coalesce(company_id,'00000000-0000-0000-0000-000000000000'::uuid), coalesce(job_id,'00000000-0000-0000-0000-000000000000'::uuid)) WHERE withdrawn_at IS NULL;

CREATE OR REPLACE FUNCTION app.has_consent(p_candidate uuid, p_purpose consent_purpose, p_company uuid DEFAULT NULL, p_job uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM app.consents
                 WHERE candidate_id = p_candidate AND purpose = p_purpose AND withdrawn_at IS NULL
                   AND (p_company IS NULL OR company_id = p_company)
                   AND (p_job IS NULL OR job_id = p_job))
$$;

-- ---------------------------------------------------------------------
-- Applications (central)
-- ---------------------------------------------------------------------
CREATE TABLE applications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id        uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id              uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  company_id          uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  method              apply_method NOT NULL,
  status              application_status NOT NULL DEFAULT 'draft',
  application_source  text NOT NULL,                       -- facebook_ad, search, talent_pool_invite...
  referral_code       text REFERENCES referral_codes(code),
  utm_source          text,
  utm_medium          text,
  utm_campaign        text,
  campaign_id         uuid REFERENCES campaigns(id),
  contact_unlocked_at timestamptz,                         -- بيانات التواصل بتتفتح بعد القايمة المختصرة بس
  submitted_at        timestamptz,
  first_viewed_at     timestamptz,
  final_response_at   timestamptz,                         -- أول رد نهائي (قبول/اعتذار) — لحساب avg_response_days
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, job_id),
  CHECK (status = 'draft' OR submitted_at IS NOT NULL),
  CHECK (contact_unlocked_at IS NULL OR status IN ('shortlisted','interview_scheduled','offer','hired','offer_declined','rejected','withdrawn','job_closed'))
);
CREATE INDEX ON applications(company_id, job_id, status);
CREATE INDEX ON applications(candidate_id);
CREATE TRIGGER trg_apps_upd BEFORE UPDATE ON applications FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- application.company_id must equal job.company_id
CREATE OR REPLACE FUNCTION app.sync_app_company() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  SELECT company_id INTO NEW.company_id FROM app.jobs WHERE id = NEW.job_id;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_app_company BEFORE INSERT ON applications FOR EACH ROW EXECUTE FUNCTION app.sync_app_company();

-- submitting requires an active application_processing consent
CREATE OR REPLACE FUNCTION app.require_processing_consent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'draft' AND (TG_OP = 'INSERT' OR OLD.status = 'draft')
     AND NOT app.has_consent(NEW.candidate_id, 'application_processing') THEN
    RAISE EXCEPTION 'application_processing consent required before submit';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_app_consent BEFORE INSERT OR UPDATE OF status ON applications FOR EACH ROW EXECUTE FUNCTION app.require_processing_consent();

CREATE TABLE application_answers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  question_id     uuid NOT NULL REFERENCES screening_questions(id) ON DELETE CASCADE,
  answer          jsonb NOT NULL,
  UNIQUE (application_id, question_id)
);

-- every stage change is by a human (or system for job_closed/withdrawn), with reason when rejecting
CREATE TABLE application_status_history (
  id              bigserial PRIMARY KEY,
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  from_status     application_status,
  to_status       application_status NOT NULL,
  changed_by_kind text NOT NULL CHECK (changed_by_kind IN ('staff','candidate','system')),
  changed_by      uuid,
  reason_code     text,
  note            text,
  changed_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (to_status <> 'rejected' OR (changed_by_kind = 'staff' AND reason_code IS NOT NULL)),
  CHECK (changed_by_kind = 'system' OR changed_by IS NOT NULL)
);
CREATE INDEX ON application_status_history(application_id, changed_at);

-- ---------------------------------------------------------------------
-- AI matching (explainable, testable)
-- ---------------------------------------------------------------------
CREATE TABLE match_results (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  company_id          uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  match_score         numeric(5,2) CHECK (match_score BETWEEN 0 AND 100),   -- على الشروط اللي ليها دليل بس
  data_coverage       numeric(5,2) NOT NULL CHECK (data_coverage BETWEEN 0 AND 100),
  evidence_confidence confidence_level NOT NULL,
  coverage_threshold  numeric(5,2) NOT NULL,               -- الحد المستخدم وقت الحساب
  state               match_state NOT NULL,
  must_met            smallint NOT NULL,
  must_total          smallint NOT NULL,
  model_version       text NOT NULL,
  prompt_version      text NOT NULL,
  computed_at         timestamptz NOT NULL DEFAULT now(),
  is_current          boolean NOT NULL DEFAULT true,
  CHECK ((state = 'ranked') = (data_coverage >= coverage_threshold)),   -- أقل من الحد = «أدلة غير كافية» إجباري
  CHECK (must_met <= must_total)
);
CREATE UNIQUE INDEX match_one_current ON match_results(application_id) WHERE is_current;

CREATE TABLE requirement_checks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_result_id  uuid NOT NULL REFERENCES match_results(id) ON DELETE CASCADE,
  company_id       uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  requirement_id   uuid NOT NULL REFERENCES job_requirements(id) ON DELETE CASCADE,
  result           check_result NOT NULL,
  evidence_text    text,
  evidence_source  fact_source,
  evidence_fact_id uuid REFERENCES profile_facts(id) ON DELETE SET NULL,
  confidence       confidence_level,
  -- عوامل الثقة الخمسة (0..1) — Blueprint §8
  f_relevance      numeric(3,2), f_specificity numeric(3,2), f_verifiability numeric(3,2), f_recency numeric(3,2), f_consistency numeric(3,2),
  CHECK (result <> 'unverified' OR (evidence_fact_id IS NULL AND confidence IS NULL))
);
CREATE INDEX ON requirement_checks(match_result_id);

-- ---------------------------------------------------------------------
-- Voice interview & task (pilot)
-- ---------------------------------------------------------------------
CREATE TABLE voice_interviews (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id       uuid NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  mode                 voice_mode NOT NULL DEFAULT 'voice',
  status               voice_status NOT NULL DEFAULT 'invited',
  recording_consent_id uuid REFERENCES consents(id),
  invited_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL,
  completed_at         timestamptz,
  delete_recordings_after timestamptz,                    -- = job.closed_at + retention
  legal_hold           boolean NOT NULL DEFAULT false,
  legal_hold_reason    text,
  CHECK (mode = 'written' OR status = 'invited' OR recording_consent_id IS NOT NULL),
  CHECK (NOT legal_hold OR legal_hold_reason IS NOT NULL)
);

CREATE TABLE voice_answers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voice_interview_id  uuid NOT NULL REFERENCES voice_interviews(id) ON DELETE CASCADE,
  company_id          uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  question_id         uuid NOT NULL REFERENCES screening_questions(id),
  skipped             boolean NOT NULL DEFAULT false,
  rephrase_count      smallint NOT NULL DEFAULT 0,
  retake_count        smallint NOT NULL DEFAULT 0 CHECK (retake_count <= 1),
  audio_storage_key   text,                                -- encrypted at rest; NULL for written / after deletion
  duration_seconds    integer,
  written_answer      text,
  transcript          text,
  transcription       transcription_status NOT NULL DEFAULT 'pending',
  stt_provider        text,
  ai_rubric_scores    jsonb,                               -- {"has_real_example":true,"linked_to_job":true,...}
  ai_summary_quote    text,
  ai_model_version    text,
  hr1_rubric_scores   jsonb,                               -- pilot: blind HR rating #1
  hr2_rubric_scores   jsonb,                               -- pilot: blind HR rating #2
  UNIQUE (voice_interview_id, question_id),
  CHECK (skipped OR audio_storage_key IS NOT NULL OR written_answer IS NOT NULL OR transcription IN ('pending','failed'))
);

CREATE TABLE recording_access_log (
  id             bigserial PRIMARY KEY,
  voice_answer_id uuid NOT NULL REFERENCES voice_answers(id) ON DELETE CASCADE,
  company_id     uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  actor_kind     text NOT NULL CHECK (actor_kind IN ('staff','admin')),
  actor_id       uuid NOT NULL,
  action         text NOT NULL CHECK (action IN ('play','download')),
  reason         text,
  at             timestamptz NOT NULL DEFAULT now(),
  CHECK (action <> 'download' OR reason IS NOT NULL)
);

CREATE TABLE task_submissions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  task_template   text NOT NULL,                           -- حالة افتراضية من القالب، مش شغل حقيقي للشركة
  answer          jsonb NOT NULL,
  minutes_spent   integer,
  rubric_scores   jsonb,
  evaluated_by    text CHECK (evaluated_by IN ('ai','staff')),
  submitted_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id)
);

-- ---------------------------------------------------------------------
-- Interviews (human) — managed from SMS link
-- ---------------------------------------------------------------------
CREATE TABLE interviews (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  proposed_slots  tstzrange[] NOT NULL CHECK (cardinality(proposed_slots) BETWEEN 1 AND 6),
  scheduled_slot  tstzrange,
  location        text,
  status          interview_status NOT NULL DEFAULT 'proposed',
  confirm_deadline timestamptz,
  link_token_hash bytea NOT NULL UNIQUE,                   -- نخزن hash للتوكن بس؛ اللينك مافيهوش بيانات شخصية
  link_expires_at timestamptz NOT NULL,
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('confirmed','attended','no_show') OR scheduled_slot IS NOT NULL)
);
CREATE INDEX ON interviews(company_id, status);
CREATE TRIGGER trg_interviews_upd BEFORE UPDATE ON interviews FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- ---------------------------------------------------------------------
-- Decisions & 90-day outcome (internal measurement only)
-- ---------------------------------------------------------------------
CREATE TABLE decisions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  decision        decision_kind NOT NULL,
  reason_code     text,
  decided_by      uuid NOT NULL,
  decided_at      timestamptz NOT NULL DEFAULT now(),
  start_date      date,
  targets_agreed  text,
  CHECK (decision <> 'hired' OR start_date IS NOT NULL),
  CHECK (decision <> 'rejected' OR reason_code IS NOT NULL)
);

CREATE TABLE hire_outcomes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id       uuid NOT NULL UNIQUE REFERENCES decisions(id) ON DELETE CASCADE,
  company_id        uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  due_at            date NOT NULL,                          -- start_date + 90
  submitted_at      timestamptz,
  still_employed    boolean,
  passed_probation  text CHECK (passed_probation IN ('yes','no','no_probation')),
  met_targets       text CHECK (met_targets IN ('yes','partially','no','no_targets')),
  left_by           text CHECK (left_by IN ('employee','company')),
  leave_reason      leave_reason,
  quality_ratings   jsonb,                                  -- optional descriptive 1..5
  note              text,
  submitted_by      uuid,
  CHECK (still_employed IS NOT FALSE OR left_by IS NOT NULL)
);
CREATE INDEX ON hire_outcomes(due_at) WHERE submitted_at IS NULL;

-- ---------------------------------------------------------------------
-- Talent pool (per company) & interest checks
-- ---------------------------------------------------------------------
CREATE TABLE talent_pool_entries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  candidate_id  uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  consent_id    uuid NOT NULL REFERENCES consents(id),
  folder        text,
  internal_rating smallint CHECK (internal_rating BETWEEN 1 AND 5),
  added_by      uuid NOT NULL,
  added_at      timestamptz NOT NULL DEFAULT now(),
  retain_until  date NOT NULL,
  UNIQUE (company_id, candidate_id)
);

CREATE OR REPLACE FUNCTION app.pool_requires_consent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.consents c WHERE c.id = NEW.consent_id AND c.candidate_id = NEW.candidate_id
                 AND c.purpose = 'company_talent_pool' AND c.company_id = NEW.company_id AND c.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'active company_talent_pool consent for this company required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_pool_consent BEFORE INSERT OR UPDATE ON talent_pool_entries FOR EACH ROW EXECUTE FUNCTION app.pool_requires_consent();

-- withdrawing a pool consent removes the entry
CREATE OR REPLACE FUNCTION app.on_consent_withdrawn() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  IF NEW.withdrawn_at IS NOT NULL AND OLD.withdrawn_at IS NULL AND NEW.purpose = 'company_talent_pool' THEN
    DELETE FROM app.talent_pool_entries WHERE consent_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_consent_withdrawn AFTER UPDATE OF withdrawn_at ON consents FOR EACH ROW EXECUTE FUNCTION app.on_consent_withdrawn();

-- السحب نهائي: مايتلغيش ولا يتغير تاريخه (موافقة جديدة = صف جديد)
CREATE OR REPLACE FUNCTION app.consent_withdraw_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at THEN
    RAISE EXCEPTION 'consent_withdrawal_is_final';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_consent_withdraw_once BEFORE UPDATE ON consents FOR EACH ROW EXECUTE FUNCTION app.consent_withdraw_once();

CREATE TABLE interest_checks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  job_id        uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  candidate_id  uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  channel       notify_channel NOT NULL,
  response      interest_response NOT NULL DEFAULT 'pending',
  sent_at       timestamptz NOT NULL DEFAULT now(),
  responded_at  timestamptz,
  UNIQUE (job_id, candidate_id)
);

-- ---------------------------------------------------------------------
-- Appeals, deletion requests, complaints
-- ---------------------------------------------------------------------
CREATE TABLE appeals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id    uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  application_id  uuid REFERENCES applications(id) ON DELETE CASCADE,
  company_id      uuid REFERENCES companies(id) ON DELETE CASCADE,
  kind            appeal_kind NOT NULL,
  target_fact_id  uuid REFERENCES profile_facts(id) ON DELETE SET NULL,
  target_answer_id uuid REFERENCES voice_answers(id) ON DELETE SET NULL,
  body            text NOT NULL,
  proposed_value  jsonb,
  evidence_file_id uuid REFERENCES candidate_files(id) ON DELETE SET NULL,
  status          appeal_status NOT NULL DEFAULT 'submitted',
  due_at          timestamptz NOT NULL,                     -- +5 working days
  resolved_by_kind text CHECK (resolved_by_kind IN ('staff','admin')),
  resolved_by     uuid,
  resolution_note text,
  resolved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('accepted','rejected') OR (resolved_by IS NOT NULL AND resolution_note IS NOT NULL))
);
CREATE INDEX ON appeals(status, due_at);

CREATE TABLE deletion_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  uuid NOT NULL REFERENCES candidates(id),
  status        request_status NOT NULL DEFAULT 'open',
  due_at        timestamptz NOT NULL,                       -- +30 days
  done_at       timestamptz,
  handled_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE complaints (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_kind     text NOT NULL CHECK (from_kind IN ('candidate','staff')),
  from_id       uuid NOT NULL,
  company_id    uuid REFERENCES companies(id),
  job_id        uuid REFERENCES jobs(id),
  body          text NOT NULL,
  status        request_status NOT NULL DEFAULT 'open',
  handled_by    uuid,
  resolution    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Notifications, admin actions, audit, settings, baseline
-- ---------------------------------------------------------------------
CREATE TABLE notifications (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_kind text NOT NULL CHECK (recipient_kind IN ('candidate','staff')),
  recipient_id   uuid NOT NULL,
  company_id     uuid REFERENCES companies(id) ON DELETE SET NULL,
  channel        notify_channel NOT NULL,
  template       text NOT NULL,
  is_marketing   boolean NOT NULL DEFAULT false,            -- job alerts: max 2/week + consent
  status         notify_status NOT NULL DEFAULT 'queued',
  provider       text,
  provider_msg_id text,
  cost_egp       numeric(8,3),
  created_at     timestamptz NOT NULL DEFAULT now(),
  sent_at        timestamptz,
  delivered_at   timestamptz
);
CREATE INDEX ON notifications(recipient_kind, recipient_id, created_at);

CREATE TABLE admin_actions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action      admin_action_kind NOT NULL,
  target_type text NOT NULL CHECK (target_type IN ('staff_user','candidate','job','company')),
  target_id   uuid NOT NULL,
  reason_code text NOT NULL,
  note        text,
  performed_by uuid NOT NULL REFERENCES admin_users(id),
  approved_by uuid REFERENCES admin_users(id),               -- suspend_company يحتاج أدمن تاني
  performed_at timestamptz NOT NULL DEFAULT now(),
  reverted_at timestamptz,
  CHECK (action <> 'suspend_company' OR (approved_by IS NOT NULL AND approved_by <> performed_by))
);

-- Append-only audit log (no UPDATE/DELETE granted to app role)
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_kind  text NOT NULL CHECK (actor_kind IN ('staff','candidate','admin','system')),
  actor_id    uuid,
  company_id  uuid,
  action      text NOT NULL,                               -- e.g. 'contact.unlock','candidate.view','stage.change'
  entity_type text NOT NULL,
  entity_id   uuid,
  reason      text,
  before      jsonb,
  after       jsonb
);
CREATE INDEX ON audit_log(company_id, at);
CREATE INDEX ON audit_log(entity_type, entity_id);

CREATE TABLE platform_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_settings(key, value) VALUES
  ('coverage_threshold_pct',          '60'),
  ('default_shortlist_size',          '5'),
  ('data_refresh_months',             '6'),
  ('inactive_delete_months',          '24'),
  ('recording_retention_days',        '90'),
  ('appeal_sla_working_days',         '5'),
  ('deletion_sla_days',               '30'),
  ('max_marketing_msgs_per_week',     '2'),
  ('voice_interview_max_minutes',     '7');

-- القطاعات: ترقية قطاع من «مكتب» لـ «تركيز» = تعديل صف هنا (أدمن)، مش migration
CREATE TABLE category_settings (
  category      job_category PRIMARY KEY,
  track         text NOT NULL CHECK (track IN ('focus','office')),
  name_ar       text NOT NULL,
  sort_order    smallint NOT NULL,
  updated_by    uuid,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO category_settings(category, track, name_ar, sort_order) VALUES
  ('social_media','focus','سوشيال ميديا',1), ('content','focus','كتابة محتوى',2), ('design','focus','ديزاين وموشن',3),
  ('performance_marketing','focus','تسويق رقمي وإعلانات ممولة',4), ('ai_automation','focus','أتمتة وأدوات AI',5),
  ('marketing','focus','تسويق عام',6), ('admin_secretarial','office','سكرتارية وإدارة',7),
  ('office_management','office','أوفيس مانجر',8), ('human_resources','office','موارد بشرية',9),
  ('accounting','office','حسابات',10), ('sales','office','مبيعات',11), ('customer_service','office','خدمة عملاء',12);

CREATE TABLE baseline_measures (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category        job_category NOT NULL,
  job_title       text NOT NULL,
  measured_from   date NOT NULL,
  measured_to     date NOT NULL,
  applicants      integer NOT NULL,
  days_to_shortlist numeric(6,1),
  days_to_hire    numeric(6,1),
  hr_hours        numeric(8,1),
  hr_minutes_per_cv numeric(6,2),
  ad_cost_egp     numeric(12,2),
  hires           integer NOT NULL DEFAULT 0,
  notes           text
);

-- =====================================================================
-- Row-Level Security: company isolation + candidate self-access
-- =====================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'company_documents','staff_users','staff_job_access','jobs','job_requirements','screening_questions',
    'application_answers','application_status_history','match_results','requirement_checks',
    'voice_interviews','voice_answers','recording_access_log','task_submissions','interviews',
    'decisions','hire_outcomes','talent_pool_entries','interest_checks','baseline_measures'
  ] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY company_isolation ON app.%I
                     USING (app.is_admin() OR company_id = app.current_company())
                     WITH CHECK (app.is_admin() OR company_id = app.current_company())$p$, t);
  END LOOP;
END $$;

-- companies: staff see their own company only
ALTER TABLE companies ENABLE ROW LEVEL SECURITY; ALTER TABLE companies FORCE ROW LEVEL SECURITY;
CREATE POLICY company_self ON companies USING (app.is_admin() OR id = app.current_company());
-- public job board reads published jobs through a SECURITY DEFINER view (below)

-- applications: company sees its own; candidate sees own
ALTER TABLE applications ENABLE ROW LEVEL SECURITY; ALTER TABLE applications FORCE ROW LEVEL SECURITY;
CREATE POLICY app_company ON applications
  USING (app.is_admin() OR company_id = app.current_company() OR candidate_id = app.current_candidate())
  WITH CHECK (app.is_admin() OR company_id = app.current_company() OR candidate_id = app.current_candidate());

-- candidate-owned tables: candidate self + companies only through an application/pool/consent link
ALTER TABLE candidates ENABLE ROW LEVEL SECURITY; ALTER TABLE candidates FORCE ROW LEVEL SECURITY;
CREATE POLICY cand_self ON candidates USING (
  app.is_admin() OR id = app.current_candidate()
  OR EXISTS (SELECT 1 FROM app.applications a WHERE a.candidate_id = candidates.id AND a.company_id = app.current_company() AND a.status <> 'draft')
  OR EXISTS (SELECT 1 FROM app.talent_pool_entries p WHERE p.candidate_id = candidates.id AND p.company_id = app.current_company())
);

ALTER TABLE profile_facts ENABLE ROW LEVEL SECURITY; ALTER TABLE profile_facts FORCE ROW LEVEL SECURITY;
CREATE POLICY facts_access ON profile_facts USING (
  app.is_admin() OR candidate_id = app.current_candidate()
  OR EXISTS (SELECT 1 FROM app.applications a WHERE a.candidate_id = profile_facts.candidate_id AND a.company_id = app.current_company() AND a.status <> 'draft')
  OR EXISTS (SELECT 1 FROM app.talent_pool_entries p WHERE p.candidate_id = profile_facts.candidate_id AND p.company_id = app.current_company())
) WITH CHECK (app.is_admin() OR candidate_id = app.current_candidate());

ALTER TABLE candidate_files ENABLE ROW LEVEL SECURITY; ALTER TABLE candidate_files FORCE ROW LEVEL SECURITY;
CREATE POLICY files_access ON candidate_files USING (
  app.is_admin() OR candidate_id = app.current_candidate()
  OR EXISTS (SELECT 1 FROM app.applications a WHERE a.candidate_id = candidate_files.candidate_id AND a.company_id = app.current_company() AND a.status <> 'draft')
) WITH CHECK (app.is_admin() OR candidate_id = app.current_candidate());

ALTER TABLE consents ENABLE ROW LEVEL SECURITY; ALTER TABLE consents FORCE ROW LEVEL SECURITY;
CREATE POLICY consents_access ON consents
  USING (app.is_admin() OR candidate_id = app.current_candidate() OR company_id = app.current_company())
  WITH CHECK (app.is_admin() OR candidate_id = app.current_candidate());

ALTER TABLE appeals ENABLE ROW LEVEL SECURITY; ALTER TABLE appeals FORCE ROW LEVEL SECURITY;
CREATE POLICY appeals_access ON appeals
  USING (app.is_admin() OR candidate_id = app.current_candidate() OR company_id = app.current_company());

ALTER TABLE deletion_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE deletion_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY del_access ON deletion_requests USING (app.is_admin() OR candidate_id = app.current_candidate());

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY; ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_read ON audit_log FOR SELECT USING (app.is_admin() OR company_id = app.current_company());
CREATE POLICY audit_insert ON audit_log FOR INSERT WITH CHECK (true);

-- Public job board (no company-private fields; respects show_salary & confidential).
-- SECURITY DEFINER: owner must be the migration role WITH BYPASSRLS (or superuser).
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
$$;
CREATE VIEW public_jobs AS SELECT * FROM app.public_job_list();

-- Candidate "who viewed my data" (from audit log) — only for the current candidate
CREATE OR REPLACE FUNCTION app.my_data_access()
RETURNS TABLE (at timestamptz, company_name text, action text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
SELECT a.at, co.name, a.action
FROM app.audit_log a JOIN app.companies co ON co.id = a.company_id
WHERE app.current_candidate() IS NOT NULL
  AND a.entity_type = 'candidate' AND a.entity_id = app.current_candidate()
  AND a.action IN ('candidate.view','contact.unlock','recording.play','recording.download')
ORDER BY a.at DESC
$$;
CREATE VIEW my_data_access AS SELECT * FROM app.my_data_access();

-- =====================================================================
-- Roles (app connects as app_user; migrations as owner)
-- =====================================================================
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN CREATE ROLE app_user NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA app TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO app_user;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO app_user;
REVOKE UPDATE, DELETE ON audit_log FROM app_user;               -- append-only
REVOKE UPDATE, DELETE ON application_status_history FROM app_user;
REVOKE UPDATE, DELETE ON recording_access_log FROM app_user;
-- الموافقات والاعتراضات وطلبات الحذف: سجل مايتمسحش. الموافقة بتتسحب (withdrawn_at) مرة واحدة، مش بتتمسح.
REVOKE DELETE ON consents, appeals, deletion_requests FROM app_user;
REVOKE UPDATE ON consents FROM app_user;
GRANT UPDATE (withdrawn_at) ON consents TO app_user;
REVOKE INSERT, UPDATE, DELETE ON platform_settings, consent_texts, category_settings FROM app_user;
GRANT SELECT ON public_jobs, my_data_access TO app_user;

-- دور المهام المجدولة (مسح، تذكيرات): مالوش أي صلاحية على الجداول، بيشغّل دوال محددة بس
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_jobs') THEN CREATE ROLE app_jobs NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA app TO app_jobs;

-- EXECUTE: مفيش منح عام. كل دالة باسمها.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM app_user;
GRANT EXECUTE ON FUNCTION app.ctx(text), app.current_company(), app.current_candidate(), app.current_user_id(),
      app.is_admin(), app.has_consent(uuid, consent_purpose, uuid, uuid),
      app.public_job_list(), app.my_data_access() TO app_user;
-- دوال الـ triggers مابتحتاجش EXECUTE وقت التشغيل (PostgreSQL بيفحصها وقت CREATE TRIGGER بس).
