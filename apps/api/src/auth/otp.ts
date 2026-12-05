import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { SignJWT } from 'jose';

/** مزوّد الـ SMS لسه ما اتختارش (TEAM-SCHEDULE-COST.md). أي مزوّد بيتوصّل من هنا من غير ما نغيّر باقي الكود. */
export interface SmsSender { sendOtp(phone: string, code: string): Promise<void> }

/** للتطوير بس: بيطبع الكود في الـ console. main.ts بيرفض يشتغل بيه على الإنتاج. */
export class ConsoleSmsSender implements SmsSender {
  async sendOtp(phone: string, code: string): Promise<void> { console.log(`[DEV SMS] ${phone}: ${code}`); }
}

export interface AuthConfig { jwtSecret: string; otpPepper: string; accessTtlSeconds: number }

export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');
// الكود بيتربط بالرقم، فكود رقم مايتقبلش لرقم تاني
export const hashCode = (pepper: string, phone: string, code: string): string =>
  createHmac('sha256', pepper).update(`otp:${phone}:${code}`).digest('hex');
export const hashIp = (pepper: string, ip: string): string => createHmac('sha256', pepper).update(`ip:${ip}`).digest('hex');
export const newRefreshToken = (): string => randomBytes(32).toString('base64url');
export const hashRefresh = (token: string): string => createHash('sha256').update(token).digest('hex');

export async function signAccessToken(cfg: AuthConfig, candidateId: string): Promise<string> {
  return new SignJWT({ actor_kind: 'candidate', candidate_id: candidateId })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(candidateId)
    .setIssuedAt().setExpirationTime(`${cfg.accessTtlSeconds}s`)
    .sign(new TextEncoder().encode(cfg.jwtSecret));
}
