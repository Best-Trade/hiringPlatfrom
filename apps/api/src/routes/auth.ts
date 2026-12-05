import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withSession, type Db } from '../db/session.js';
import { HttpError } from '../errors.js';
import { hashCode, hashIp, hashRefresh, newCode, newRefreshToken, signAccessToken, type AuthConfig, type SmsSender } from '../auth/otp.js';

const Phone = z.string().regex(/^\+[1-9][0-9]{7,14}$/);
const RequestBody = z.object({ phone_e164: Phone, purpose: z.literal('login').default('login') });
const VerifyBody = z.object({ phone_e164: Phone, code: z.string().regex(/^[0-9]{6}$/) });
const RefreshBody = z.object({ refresh_token: z.string().min(20).max(200) });

export function registerAuthRoutes(app: FastifyInstance, db: Db, cfg: AuthConfig, sms: SmsSender): void {
  const pub = { config: { public: true } };
  const pair = async (candidateId: string, refresh: string) => ({
    access_token: await signAccessToken(cfg, candidateId), refresh_token: refresh, expires_in: cfg.accessTtlSeconds,
  });

  app.post('/auth/otp/request', pub, async (req, reply) => {
    const body = RequestBody.parse(req.body);
    const code = newCode();
    // الرد واحد سواء الرقم موجود أو لأ (مفيش كشف لأرقام مسجّلة)
    await withSession(db, null, (tx) => tx.query('SELECT app.otp_issue($1, $2, $3, $4)',
      [body.phone_e164, body.purpose, hashCode(cfg.otpPepper, body.phone_e164, code), hashIp(cfg.otpPepper, req.ip)]));
    // الإرسال بعد الـ COMMIT. لو المزوّد وقع، العميل ممكن يطلب تاني (والحد بيحميه).
    try { await sms.sendOtp(body.phone_e164, code); } catch (e) { req.log.error({ err: e }, 'sms_send_failed'); }
    return reply.status(202).send({ ok: true });
  });

  app.post('/auth/otp/verify', pub, async (req) => {
    const body = VerifyBody.parse(req.body);
    const refresh = newRefreshToken();
    const r = await withSession(db, null, async (tx) => {
      const v = (await tx.query<{ status: string; candidate_id: string | null }>(
        'SELECT status, candidate_id FROM app.otp_verify($1, $2)', [body.phone_e164, hashCode(cfg.otpPepper, body.phone_e164, body.code)])).rows[0]!;
      if (v.status === 'ok') await tx.query('SELECT app.refresh_create($1, $2)', [v.candidate_id, hashRefresh(refresh)]);
      return v;
    });
    if (r.status === 'locked') throw new HttpError(429, 'otp_locked', 'جرّبت كتير. استنى 10 دقايق وحاول تاني.');
    if (r.status === 'expired') throw new HttpError(401, 'otp_expired', 'الكود انتهى. اطلب كود جديد.');
    if (r.status !== 'ok' || !r.candidate_id) throw new HttpError(401, 'otp_invalid', 'الكود غلط.');
    return pair(r.candidate_id, refresh);
  });

  app.post('/auth/refresh', pub, async (req) => {
    const body = RefreshBody.parse(req.body);
    const next = newRefreshToken();
    const r = await withSession(db, null, async (tx) =>
      (await tx.query<{ status: string; candidate_id: string | null }>('SELECT status, candidate_id FROM app.refresh_rotate($1, $2)',
        [hashRefresh(body.refresh_token), hashRefresh(next)])).rows[0]!);
    if (r.status !== 'ok' || !r.candidate_id) throw new HttpError(401, 'invalid_refresh', 'سجّل دخول تاني.');
    return pair(r.candidate_id, next);
  });

  app.post('/auth/logout', pub, async (req, reply) => {
    const body = RefreshBody.parse(req.body);
    await withSession(db, null, (tx) => tx.query('SELECT app.refresh_revoke($1)', [hashRefresh(body.refresh_token)]));
    return reply.status(204).send();
  });
}
