import { z } from 'zod';
import { withSession, type Db } from '../db/session.js';
import { HttpError } from '../errors.js';
import type { Ctx, Logger, Router } from '../types.js';
import { hashCode, hashIp, hashRefresh, newCode, newRefreshToken, signAccessToken, signClaims, type AuthConfig, type SmsSender } from '../auth/otp.js';
import type { Claims } from '../auth/jwt.js';
import { dummyHash, verifyPassword } from '../auth/password.js';
import { decryptTotpSecret, verifyTotp } from '../auth/totp.js';

const Phone = z.string().regex(/^\+[1-9][0-9]{7,14}$/);
const RequestBody = z.object({ phone_e164: Phone, purpose: z.literal('login').default('login') });
const VerifyBody = z.object({ phone_e164: Phone, code: z.string().regex(/^[0-9]{6}$/) });
const RefreshBody = z.object({ refresh_token: z.string().min(20).max(200) });
const StaffLoginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(256),
  totp: z.string().regex(/^[0-9]{6}$/).optional(),
}).strict();

// One answer for an unknown email, a disabled account, a wrong password and a locked account: no account enumeration.
const badLogin = () => new HttpError(401, 'invalid_credentials', 'الإيميل أو الباسورد غلط، أو الحساب مقفول مؤقتًا. حاول تاني بعد شوية.');

type StaffRow = { staff_id: string; company_id: string; password_hash: string; locked: boolean };
type AdminRow = { admin_id: string; password_hash: string; totp_secret_enc: Uint8Array | null; totp_enabled: boolean; locked: boolean };

/** An unreadable or missing JSON body is a bad request, not a server error. */
async function readJson(c: Ctx): Promise<unknown> {
  try { return await c.req.json(); }
  catch { throw new HttpError(400, 'bad_request', 'الطلب مش صح.'); }
}

export function registerAuthRoutes(app: Router, db: Db, cfg: AuthConfig, sms: SmsSender, clientIp: (c: Ctx) => string, log: Logger): void {
  const pair = async (candidateId: string, refresh: string) => ({
    access_token: await signAccessToken(cfg, candidateId), refresh_token: refresh, expires_in: cfg.accessTtlSeconds,
  });
  const tokens = async (claims: Claims, refresh: string) => ({
    access_token: await signClaims(cfg, claims), refresh_token: refresh, expires_in: cfg.accessTtlSeconds,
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

  // Staff and admins (staffLogin). The password is checked here, outside any transaction, so a slow hash never holds a
  // database connection; the database counts failures and locks the account (migration 016).
  app.post('/auth/staff/login', async (c) => {
    const body = StaffLoginBody.parse(await readJson(c));
    const found = await withSession(db, null, async (tx) => {
      const staff = (await tx.query<StaffRow>('SELECT staff_id, company_id, password_hash, locked FROM app.staff_login_lookup($1)', [body.email])).rows[0];
      if (staff) return { staff };
      const admin = (await tx.query<AdminRow>('SELECT admin_id, password_hash, totp_secret_enc, totp_enabled, locked FROM app.admin_login_lookup($1)', [body.email])).rows[0];
      return { admin };
    });
    const account = found.staff ?? found.admin;
    if (!account || account.locked) {
      await verifyPassword(body.password, await dummyHash());       // same time as a real check
      throw badLogin();
    }
    const passwordOk = await verifyPassword(body.password, account.password_hash);
    const refresh = newRefreshToken();

    if (found.staff) {
      const s = found.staff;
      const status = await withSession(db, null, async (tx) => {
        const st = (await tx.query<{ s: string }>('SELECT app.staff_login_record($1, $2) AS s', [s.staff_id, passwordOk])).rows[0]!.s;
        if (st === 'ok') await tx.query('SELECT app.staff_admin_refresh_create($1, NULL, $2)', [s.staff_id, hashRefresh(refresh)]);
        return st;
      });
      if (status !== 'ok') throw badLogin();
      return c.json(await tokens({ actor_kind: 'staff', sub: s.staff_id, company_id: s.company_id }, refresh));
    }

    const a = found.admin!;
    let step: number | null = null;
    if (passwordOk && body.totp && a.totp_secret_enc && cfg.totpKey) {
      try { step = await verifyTotp(await decryptTotpSecret(cfg.totpKey, new Uint8Array(a.totp_secret_enc)), body.totp); }
      catch (e) { log.error('totp_secret_unreadable', { error: e instanceof Error ? e.message : 'unknown' }); }
    }
    const status = await withSession(db, null, async (tx) => {
      const st = (await tx.query<{ s: string }>('SELECT app.admin_login_record($1, $2, $3) AS s', [a.admin_id, passwordOk, step])).rows[0]!.s;
      if (st === 'ok') await tx.query('SELECT app.staff_admin_refresh_create(NULL, $1, $2)', [a.admin_id, hashRefresh(refresh)]);
      return st;
    });
    if (status === 'ok') return c.json(await tokens({ actor_kind: 'admin', sub: a.admin_id }, refresh));
    // Only someone who knows the password learns that a code is missing; the attempt still counts as a failure.
    if (passwordOk && status === 'invalid' && !body.totp) throw new HttpError(401, 'totp_required', 'اكتب كود التطبيق (6 أرقام).');
    if (passwordOk && status === 'totp_required') throw new HttpError(401, 'totp_not_set_up', 'التحقق بخطوتين مش متفعّل للحساب ده. كلّم مسؤول المنصة.');
    throw badLogin();
  });

  // Candidates, staff and admins share the refresh and logout routes; the token says whose session it is.
  app.post('/auth/refresh', async (c) => {
    const body = RefreshBody.parse(await readJson(c));
    const next = newRefreshToken();
    const r = await withSession(db, null, async (tx) => {
      const cand = (await tx.query<{ status: string; candidate_id: string | null }>('SELECT status, candidate_id FROM app.refresh_rotate($1, $2)',
        [hashRefresh(body.refresh_token), hashRefresh(next)])).rows[0]!;
      if (cand.status !== 'invalid') return { cand };
      const other = (await tx.query<{ status: string; actor_kind: 'staff' | 'admin' | null; subject_id: string | null; company_id: string | null }>(
        'SELECT status, actor_kind, subject_id, company_id FROM app.staff_admin_refresh_rotate($1, $2)', [hashRefresh(body.refresh_token), hashRefresh(next)])).rows[0]!;
      return { other };
    });
    if (r.cand?.status === 'ok' && r.cand.candidate_id) return c.json(await pair(r.cand.candidate_id, next));
    const o = r.other;
    if (o?.status === 'ok' && o.subject_id) {
      const claims: Claims = o.actor_kind === 'staff' ? { actor_kind: 'staff', sub: o.subject_id, company_id: o.company_id! } : { actor_kind: 'admin', sub: o.subject_id };
      return c.json(await tokens(claims, next));
    }
    throw new HttpError(401, 'invalid_refresh', 'سجّل دخول تاني.');
  });

  app.post('/auth/logout', async (c) => {
    const body = RefreshBody.parse(await readJson(c));
    await withSession(db, null, async (tx) => {
      await tx.query('SELECT app.refresh_revoke($1)', [hashRefresh(body.refresh_token)]);
      await tx.query('SELECT app.staff_admin_refresh_revoke($1)', [hashRefresh(body.refresh_token)]);
    });
    return c.body(null, 204);
  });
}
