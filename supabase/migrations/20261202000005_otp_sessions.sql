-- =====================================================================
-- 005_otp_sessions.sql — دخول المرشح بكود SMS (OTP) + جلسات التجديد (refresh)
-- بيتشغّل بعد 004. المرجع: openapi.yaml (requestOtp / verifyOtp) و ACCEPTANCE-CRITERIA.md (شاشة 3).
--
-- القواعد:
--  * الداتابيز عمرها ما بتشوف الكود نفسه ولا التوكن نفسه: بتخزّن hash بس (السيرفر بيحسبه بسر خاص).
--  * الجداول مقفولة تمامًا على app_user: الوصول بدوال بس، فمفيش bug في السيرفر يقدر يقرا كودًا أو توكنًا.
--  * 3 طلبات كود لكل رقم كل 10 دقايق، و10 لكل IP في الساعة. الكود صالح 5 دقايق.
--  * 3 محاولات غلط ← قفل 10 دقايق (من غير ما المحاولات الغلط تتلغي بالـ ROLLBACK: الدالة بترجّع حالة مش بترمي).
--  * refresh token بيتغيّر مع كل استخدام. لو token قديم اتستخدم تاني (سرقة محتملة) ← الجلسة كلها بتتلغي.
-- =====================================================================
SET search_path = app, public;

INSERT INTO platform_settings(key, value) VALUES
  ('otp_ttl_seconds',            '300'),
  ('otp_max_attempts',           '3'),
  ('otp_lock_minutes',           '10'),
  ('otp_requests_per_phone',     '3'),     -- كل 10 دقايق
  ('otp_requests_per_ip_hour',   '10'),
  ('refresh_token_days',         '30')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE otp_challenges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164   text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  purpose      text NOT NULL CHECK (purpose IN ('login','phone_change','recovery')),
  code_hash    text NOT NULL,
  ip_hash      text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  attempts     smallint NOT NULL DEFAULT 0,
  locked_until timestamptz,
  consumed_at  timestamptz
);
CREATE INDEX ON otp_challenges(phone_e164, created_at);
CREATE INDEX ON otp_challenges(ip_hash, created_at) WHERE ip_hash IS NOT NULL;

CREATE TABLE auth_refresh_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  family_id    uuid NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  rotated_at   timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX ON auth_refresh_tokens(family_id);
CREATE INDEX ON auth_refresh_tokens(candidate_id);

ALTER TABLE otp_challenges ENABLE ROW LEVEL SECURITY;      ALTER TABLE otp_challenges FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_refresh_tokens ENABLE ROW LEVEL SECURITY; ALTER TABLE auth_refresh_tokens FORCE ROW LEVEL SECURITY;
-- مفيش policies ومفيش GRANT: app_user مايقدرش يقرا الجداول دي أبدًا، الدوال بس.

-- طلب كود. بيرجّع id التحدّي. السيرفر هو اللي بيبعت الـ SMS بعد الـ COMMIT.
CREATE OR REPLACE FUNCTION app.otp_issue(p_phone text, p_purpose text, p_code_hash text, p_ip_hash text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE id uuid;
BEGIN
  IF p_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'invalid_phone'; END IF;
  IF p_purpose <> 'login' THEN RAISE EXCEPTION 'purpose_not_supported'; END IF;
  -- قفل خفيف على الرقم عشان طلبين متوازيين مايعدّوش الحد
  PERFORM pg_advisory_xact_lock(hashtextextended(p_phone, 0));
  IF EXISTS (SELECT 1 FROM app.otp_challenges WHERE phone_e164 = p_phone AND locked_until > now()) THEN
    RAISE EXCEPTION 'too_many_requests';          -- الرقم مقفول بعد محاولات غلط: مفيش كود جديد قبل ما القفل يخلص
  END IF;
  IF (SELECT count(*) FROM app.otp_challenges WHERE phone_e164 = p_phone AND created_at > now() - interval '10 minutes')
       >= app.setting_int('otp_requests_per_phone', 3) THEN
    RAISE EXCEPTION 'too_many_requests';
  END IF;
  IF p_ip_hash IS NOT NULL AND (SELECT count(*) FROM app.otp_challenges WHERE ip_hash = p_ip_hash AND created_at > now() - interval '1 hour')
       >= app.setting_int('otp_requests_per_ip_hour', 10) THEN
    RAISE EXCEPTION 'too_many_requests';
  END IF;
  UPDATE app.otp_challenges SET consumed_at = now() WHERE phone_e164 = p_phone AND purpose = p_purpose AND consumed_at IS NULL;   -- الكود القديم يبطل
  INSERT INTO app.otp_challenges(phone_e164, purpose, code_hash, ip_hash, expires_at)
  VALUES (p_phone, p_purpose, p_code_hash, p_ip_hash, now() + make_interval(secs => app.setting_int('otp_ttl_seconds', 300)))
  RETURNING otp_challenges.id INTO id;
  RETURN id;
END $$;

-- تأكيد الكود. مابيرميش خطأ على الغلط عشان عدّاد المحاولات يفضل (الـ ROLLBACK كان هيمسحه).
-- status: ok | invalid | expired | locked
CREATE OR REPLACE FUNCTION app.otp_verify(p_phone text, p_code_hash text, p_purpose text DEFAULT 'login')
RETURNS TABLE (status text, candidate_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE ch app.otp_challenges; cid uuid; maxa int := app.setting_int('otp_max_attempts', 3);
BEGIN
  IF p_purpose <> 'login' THEN RAISE EXCEPTION 'purpose_not_supported'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_phone, 0));
  SELECT * INTO ch FROM app.otp_challenges
   WHERE phone_e164 = p_phone AND purpose = p_purpose AND consumed_at IS NULL
   ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF ch.id IS NULL THEN RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN; END IF;
  IF ch.locked_until IS NOT NULL AND ch.locked_until > now() THEN RETURN QUERY SELECT 'locked'::text, NULL::uuid; RETURN; END IF;
  IF ch.attempts >= maxa THEN      -- القفل خلص، بس الكود ده اتحرق: لازم كود جديد
    UPDATE app.otp_challenges SET consumed_at = now() WHERE id = ch.id;
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN;
  END IF;
  IF ch.expires_at <= now() THEN
    UPDATE app.otp_challenges SET consumed_at = now() WHERE id = ch.id;
    RETURN QUERY SELECT 'expired'::text, NULL::uuid; RETURN;
  END IF;
  IF ch.code_hash <> p_code_hash THEN
    UPDATE app.otp_challenges
       SET attempts = attempts + 1,
           locked_until = CASE WHEN attempts + 1 >= maxa THEN now() + make_interval(mins => app.setting_int('otp_lock_minutes', 10)) END
     WHERE id = ch.id;
    IF ch.attempts + 1 >= maxa THEN
      INSERT INTO app.audit_log(actor_kind, action, entity_type, reason) VALUES ('system', 'otp.locked', 'phone', 'too_many_wrong_codes');
      RETURN QUERY SELECT 'locked'::text, NULL::uuid; RETURN;
    END IF;
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN;
  END IF;

  UPDATE app.otp_challenges SET consumed_at = now() WHERE id = ch.id;
  SELECT c.id INTO cid FROM app.candidates c WHERE c.phone_e164 = p_phone;
  IF cid IS NULL THEN
    INSERT INTO app.candidates(full_name, phone_e164, phone_verified_at) VALUES ('', p_phone, now()) RETURNING id INTO cid;
  ELSE
    IF EXISTS (SELECT 1 FROM app.candidates WHERE id = cid AND anonymized_at IS NOT NULL) THEN
      RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN;      -- حساب اتمسح: مايرجعش
    END IF;
    UPDATE app.candidates SET phone_verified_at = now() WHERE id = cid;
  END IF;
  INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id) VALUES ('candidate', cid, 'otp.login', 'candidate', cid);
  RETURN QUERY SELECT 'ok'::text, cid;
END $$;

-- جلسة جديدة (بعد OTP ناجح)
CREATE OR REPLACE FUNCTION app.refresh_create(p_candidate uuid, p_token_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
BEGIN
  INSERT INTO app.auth_refresh_tokens(candidate_id, family_id, token_hash, expires_at)
  VALUES (p_candidate, gen_random_uuid(), p_token_hash, now() + make_interval(days => app.setting_int('refresh_token_days', 30)));
END $$;

-- تجديد: التوكن القديم بيبطل والجديد بيتسجل في نفس الجلسة. status: ok | invalid | reuse
CREATE OR REPLACE FUNCTION app.refresh_rotate(p_old_hash text, p_new_hash text) RETURNS TABLE (status text, candidate_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE t app.auth_refresh_tokens;
BEGIN
  SELECT * INTO t FROM app.auth_refresh_tokens WHERE token_hash = p_old_hash FOR UPDATE;
  IF t.id IS NULL THEN RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN; END IF;
  IF t.rotated_at IS NOT NULL OR t.revoked_at IS NOT NULL THEN
    -- توكن اتستخدم قبل كده: ممكن يكون اتسرق. الجلسة كلها بتتلغي.
    UPDATE app.auth_refresh_tokens SET revoked_at = now() WHERE family_id = t.family_id AND revoked_at IS NULL;
    INSERT INTO app.audit_log(actor_kind, actor_id, action, entity_type, entity_id, reason)
    VALUES ('system', t.candidate_id, 'auth.refresh_reuse', 'candidate', t.candidate_id, 'family_revoked');
    RETURN QUERY SELECT 'reuse'::text, NULL::uuid; RETURN;
  END IF;
  IF t.expires_at <= now() OR EXISTS (SELECT 1 FROM app.candidates c WHERE c.id = t.candidate_id AND c.anonymized_at IS NOT NULL) THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid; RETURN;
  END IF;
  UPDATE app.auth_refresh_tokens SET rotated_at = now() WHERE id = t.id;
  INSERT INTO app.auth_refresh_tokens(candidate_id, family_id, token_hash, expires_at)
  VALUES (t.candidate_id, t.family_id, p_new_hash, t.expires_at);   -- الجلسة ليها عمر أقصى واحد (مش بتتمدد للأبد)
  RETURN QUERY SELECT 'ok'::text, t.candidate_id;
END $$;

-- خروج: بيبطّل الجلسة كلها
CREATE OR REPLACE FUNCTION app.refresh_revoke(p_token_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
  UPDATE app.auth_refresh_tokens SET revoked_at = now()
   WHERE revoked_at IS NULL AND family_id = (SELECT family_id FROM app.auth_refresh_tokens WHERE token_hash = p_token_hash)
$$;

-- للمهام المجدولة: مسح الأكواد والتوكنات القديمة
CREATE OR REPLACE FUNCTION app.purge_auth_artifacts() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE a int; b int;
BEGIN
  DELETE FROM app.otp_challenges WHERE created_at < now() - interval '1 day';
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM app.auth_refresh_tokens WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN a + b;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.otp_issue(text, text, text, text), app.otp_verify(text, text, text),
      app.refresh_create(uuid, text), app.refresh_rotate(text, text), app.refresh_revoke(text) TO app_user;
GRANT EXECUTE ON FUNCTION app.purge_auth_artifacts() TO app_jobs;
