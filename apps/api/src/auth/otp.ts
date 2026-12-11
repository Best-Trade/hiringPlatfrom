import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { SignJWT } from 'jose';
import { activeKey, audienceFor, type Claims, type JwtConfig } from './jwt.js';

/** مزوّد الـ SMS لسه ما اتختارش (TEAM-SCHEDULE-COST.md). أي مزوّد بيتوصّل من هنا من غير ما نغيّر باقي الكود. */
/** Which message sendText carries, for providers that only send pre-approved templates (WhatsApp). */
export interface Notice {
  kind: 'invitation' | 'absence' | 'cancelled' | 'offer';
  url?: string;
}

export interface SmsSender {
  sendOtp(phone: string, code: string): Promise<void>;
  /** Any other message (interview links, absence replies). The body never goes to a log. */
  sendText(phone: string, body: string, notice?: Notice): Promise<void>;
}

/** للتطوير بس: بيطبع الكود في الـ console. main.ts بيرفض يشتغل بيه على الإنتاج. */
export class ConsoleSmsSender implements SmsSender {
  async sendOtp(phone: string, code: string): Promise<void> {
    console.log(`[DEV SMS] ${phone}: ${code}`);
  }
  async sendText(phone: string, body: string): Promise<void> {
    console.log(`[DEV SMS] ${phone}: ${body}`);
  }
}

/** Preview has no SMS contract: nothing is sent and the caller sees the same generic reply as for a send failure. */
export class DisabledSmsSender implements SmsSender {
  async sendOtp(): Promise<void> {
    throw new Error('sms_disabled');
  }
  async sendText(): Promise<void> {
    throw new Error('sms_disabled');
  }
}

export interface AuthConfig {
  jwt: JwtConfig;
  otpPepper: string;
  accessTtlSeconds: number;
  /** Decrypts admin TOTP secrets (TOTP_ENC_KEY). Without it no admin can log in. */
  totpKey?: Uint8Array<ArrayBuffer>;
}

export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');
// الكود بيتربط بالرقم، فكود رقم مايتقبلش لرقم تاني
export const hashCode = (pepper: string, phone: string, code: string): string =>
  createHmac('sha256', pepper).update(`otp:${phone}:${code}`).digest('hex');
export const hashIp = (pepper: string, ip: string): string => createHmac('sha256', pepper).update(`ip:${ip}`).digest('hex');
export const newRefreshToken = (): string => randomBytes(32).toString('base64url');
export const hashRefresh = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Signs an access token for any actor, with the audience of that actor type. */
export async function signClaims(cfg: AuthConfig, claims: Claims): Promise<string> {
  const { kid, key } = activeKey(cfg.jwt);
  const { sub, ...rest } = claims;
  return new SignJWT(rest)
    .setProtectedHeader({ alg: 'HS256', kid })
    .setSubject(sub)
    .setIssuer(cfg.jwt.issuer)
    .setAudience(audienceFor(cfg.jwt, claims.actor_kind))
    .setIssuedAt()
    .setExpirationTime(`${cfg.accessTtlSeconds}s`)
    .sign(key);
}

export const signAccessToken = (cfg: AuthConfig, candidateId: string): Promise<string> =>
  signClaims(cfg, { actor_kind: 'candidate', sub: candidateId, candidate_id: candidateId });
