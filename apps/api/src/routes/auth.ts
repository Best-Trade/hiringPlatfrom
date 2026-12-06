import { z } from 'zod';
import { withSession, type Db } from '../db/session.js';
import { HttpError } from '../errors.js';
import type { Ctx, Logger, Router } from '../types.js';
import { hashCode, hashIp, hashRefresh, newCode, newRefreshToken, signAccessToken, type AuthConfig, type SmsSender } from '../auth/otp.js';

const Phone = z.string().regex(/^\+[1-9][0-9]{7,14}$/);
const RequestBody = z.object({ phone_e164: Phone, purpose: z.literal('login').default('login') });
const VerifyBody = z.object({ phone_e164: Phone, code: z.string().regex(/^[0-9]{6}$/) });
const RefreshBody = z.object({ refresh_token: z.string().min(20).max(200) });

/** An unreadable or missing JSON body is a bad request, not a server error. */
async function readJson(c: Ctx): Promise<unknown> {
  try { return await c.req.json(); }
  catch { throw new HttpError(400, 'bad_request', 'الطلب مش صح.'); }
}

export function registerAuthRoutes(app: Router, db: Db, cfg: AuthConfig, sms: SmsSender, clientIp: (c: Ctx) => string, log: Logger): void {
  const pair = async (candidateId: string, refresh: string) => ({
    access_token: await signAccessToken(cfg, candidateId), refresh_token: refresh, expires_in: cfg.accessTtlSeconds,
  });

  app.post('/auth/otp/request', async (c) => {
    const body = RequestBody.parse(await readJson(c));
    const code = newCode();
    // الرد واحد سواء الرقم موجود أو لأ (مفيش كشف لأرقام مسجّلة)
    await withSession(db, null, (tx) => tx.query('SELECT app.otp_issue($1, $2, $3, $4)',
      [body.phone_e164, body.purpose, hashCode(cfg.otpPepper, body.phone_e164, code), hashIp(cfg.otpPepper, clientIp(c))]));
    // الإرسال بعد الـ COMMIT. لو المزوّد وقع، العميل ممكن يطلب تاني (والحد بيحميه).
    try { await sms.sendOtp(body.phone_e164, code); } catch (e) { log.error('sms_send_failed', { error: e instanceof Error ? e.name : 'unknown' }); }
    return c.json({ ok: true }, 202);
  });

  app.post('/auth/otp/verify', async (c) => {
    const body = VerifyBody.parse(await readJson(c));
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
    return c.json(await pair(r.candidate_id, refresh));
  });

  app.post('/auth/refresh', async (c) => {
    const body = RefreshBody.parse(await readJson(c));
    const next = newRefreshToken();
    const r = await withSession(db, null, async (tx) =>
      (await tx.query<{ status: string; candidate_id: string | null }>('SELECT status, candidate_id FROM app.refresh_rotate($1, $2)',
        [hashRefresh(body.refresh_token), hashRefresh(next)])).rows[0]!);
    if (r.status !== 'ok' || !r.candidate_id) throw new HttpError(401, 'invalid_refresh', 'سجّل دخول تاني.');
    return c.json(await pair(r.candidate_id, next));
  });

  app.post('/auth/logout', async (c) => {
    const body = RefreshBody.parse(await readJson(c));
    await withSession(db, null, (tx) => tx.query('SELECT app.refresh_revoke($1)', [hashRefresh(body.refresh_token)]));
    return c.body(null, 204);
  });
}
