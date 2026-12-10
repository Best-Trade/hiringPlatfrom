import type { Claims } from '../../auth/jwt.js';
import { hashCode, hashIp, hashRefresh, newCode, newRefreshToken, signClaims, type AuthConfig, type SmsSender } from '../../auth/otp.js';
import { SmsProviderError } from '../../auth/sms.js';
import { dummyHash, hashPassword, verifyPassword } from '../../auth/password.js';
import { hashToken } from '../../shared/random-token.js';
import { decryptTotpSecret, verifyTotp } from '../../auth/totp.js';
import { withSession, type Db } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import type { Logger } from '../../types.js';
import { AuthRepository, type AdminLoginRow, type StaffLoginRow } from './auth.repository.js';
import type { PasswordSetupBody, StaffLoginBody } from './schemas.js';

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

/**
 * Sign-in for every actor. Sign-in runs before there is a caller, so each step opens its own transaction with no session
 * context. The slow password hash is checked between transactions, so it never holds a database connection.
 */
export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly cfg: AuthConfig,
    private readonly sms: SmsSender,
    private readonly log: Logger,
  ) {}

  /** The password is hashed before the transaction, so the slow hash never holds a database connection. */
  async setStaffPassword(body: PasswordSetupBody): Promise<void> {
    const passwordHash = await hashPassword(body.password);
    await this.repo((r) => r.staffSetPassword(hashToken(body.token), passwordHash));
  }

  private repo<T>(fn: (r: AuthRepository) => Promise<T>): Promise<T> {
    return withSession(this.db, null, (tx) => fn(new AuthRepository(tx)));
  }

  private async tokens(claims: Claims, refresh: string): Promise<TokenPair> {
    return { access_token: await signClaims(this.cfg, claims), refresh_token: refresh, expires_in: this.cfg.accessTtlSeconds };
  }

  private candidateTokens(candidateId: string, refresh: string): Promise<TokenPair> {
    return this.tokens({ actor_kind: 'candidate', sub: candidateId, candidate_id: candidateId }, refresh);
  }

  /** The answer is the same whether the number is registered or not (no enumeration). The SMS goes out after COMMIT. */
  async requestOtp(phone: string, purpose: string, clientIp: string): Promise<void> {
    const code = newCode();
    const { otpPepper } = this.cfg;
    await this.repo((r) => r.otpIssue(phone, purpose, hashCode(otpPepper, phone, code), hashIp(otpPepper, clientIp)));
    // If the provider fails the caller may ask again; the rate limit protects the number.
    try {
      await this.sms.sendOtp(phone, code);
    } catch (e) {
      // A provider error is only a code (never the phone or the OTP), so it is safe to log.
      const reason = e instanceof SmsProviderError ? e.code : undefined;
      this.log.error('sms_send_failed', { error: e instanceof Error ? e.name : 'unknown', reason });
    }
  }

  async verifyOtp(phone: string, code: string): Promise<TokenPair> {
    const refresh = newRefreshToken();
    const v = await this.repo(async (r) => {
      const res = await r.otpVerify(phone, hashCode(this.cfg.otpPepper, phone, code));
      if (res.status === 'ok' && res.candidate_id) await r.candidateRefreshCreate(res.candidate_id, hashRefresh(refresh));
      return res;
    });
    if (v.status === 'locked') throw fail('otp_locked');
    if (v.status === 'expired') throw fail('otp_expired');
    if (v.status !== 'ok' || !v.candidate_id) throw fail('otp_invalid');
    return this.candidateTokens(v.candidate_id, refresh);
  }

  /**
   * Staff and admins (staffLogin). One answer for an unknown email, a disabled account, a wrong password and a locked
   * account; the database counts failures and locks the account (migration 016).
   */
  async staffLogin(body: StaffLoginBody): Promise<TokenPair> {
    const found = await this.repo(async (r) => {
      const staff = await r.staffLookup(body.email);
      return staff ? { staff } : { admin: await r.adminLookup(body.email) };
    });
    const account = found.staff ?? found.admin;
    if (!account || account.locked) {
      await verifyPassword(body.password, await dummyHash()); // same time as a real check
      throw fail('invalid_credentials');
    }
    const passwordOk = await verifyPassword(body.password, account.password_hash);
    return found.staff ? this.finishStaffLogin(found.staff, passwordOk) : this.finishAdminLogin(found.admin!, passwordOk, body.totp);
  }

  private async finishStaffLogin(s: StaffLoginRow, passwordOk: boolean): Promise<TokenPair> {
    const refresh = newRefreshToken();
    const status = await this.repo(async (r) => {
      const st = await r.staffLoginRecord(s.staff_id, passwordOk);
      if (st === 'ok') await r.staffAdminRefreshCreate(s.staff_id, null, hashRefresh(refresh));
      return st;
    });
    if (status !== 'ok') throw fail('invalid_credentials');
    return this.tokens({ actor_kind: 'staff', sub: s.staff_id, company_id: s.company_id }, refresh);
  }

  private async finishAdminLogin(a: AdminLoginRow, passwordOk: boolean, totp: string | undefined): Promise<TokenPair> {
    let step: number | null = null;
    if (passwordOk && totp && a.totp_secret_enc && this.cfg.totpKey) {
      try {
        step = await verifyTotp(await decryptTotpSecret(this.cfg.totpKey, new Uint8Array(a.totp_secret_enc)), totp);
      } catch (e) {
        this.log.error('totp_secret_unreadable', { error: e instanceof Error ? e.message : 'unknown' });
      }
    }
    const refresh = newRefreshToken();
    const status = await this.repo(async (r) => {
      const st = await r.adminLoginRecord(a.admin_id, passwordOk, step);
      if (st === 'ok') await r.staffAdminRefreshCreate(null, a.admin_id, hashRefresh(refresh));
      return st;
    });
    if (status === 'ok') return this.tokens({ actor_kind: 'admin', sub: a.admin_id }, refresh);
    // Only someone who knows the password learns that a code is missing; the attempt still counts as a failure.
    if (passwordOk && status === 'invalid' && !totp) throw fail('totp_required');
    if (passwordOk && status === 'totp_required') throw fail('totp_not_set_up');
    throw fail('invalid_credentials');
  }

  /** Candidates, staff and admins share refresh; the stored token says whose session it is. */
  async refresh(token: string): Promise<TokenPair> {
    const next = newRefreshToken();
    const r = await this.repo(async (repo) => {
      const cand = await repo.candidateRefreshRotate(hashRefresh(token), hashRefresh(next));
      if (cand.status !== 'invalid') return { cand };
      return { other: await repo.staffAdminRefreshRotate(hashRefresh(token), hashRefresh(next)) };
    });
    if (r.cand?.status === 'ok' && r.cand.candidate_id) return this.candidateTokens(r.cand.candidate_id, next);
    const o = r.other;
    if (o?.status === 'ok' && o.subject_id) {
      const claims: Claims =
        o.actor_kind === 'staff'
          ? { actor_kind: 'staff', sub: o.subject_id, company_id: o.company_id! }
          : { actor_kind: 'admin', sub: o.subject_id };
      return this.tokens(claims, next);
    }
    throw fail('invalid_refresh');
  }

  logout(token: string): Promise<void> {
    return this.repo((r) => r.revokeRefresh(hashRefresh(token)));
  }
}
