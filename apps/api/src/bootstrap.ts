import type { AppOptions } from './app.js';
import { createSmsSender } from './auth/sms.js';
import { parseTotpKey } from './auth/totp.js';
import type { Env } from './config/env.js';

/**
 * The app's options from a validated environment. Node (main.ts) and Workers (worker.ts) differ only in how they reach the
 * database, how they read the caller's IP, and their logger.
 */
export function appOptionsFromEnv(env: Env, runtime: Pick<AppOptions, 'db' | 'clientIp' | 'log' | 'files'>): AppOptions {
  return {
    ...runtime,
    jwt: { keys: { [env.JWT_KID]: env.JWT_SECRET }, activeKid: env.JWT_KID, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE },
    otpPepper: env.OTP_PEPPER,
    // loadEnv refuses the console sender outside APP_ENV=local and needs a real provider in production
    sms: createSmsSender(env),
    totpKey: env.TOTP_ENC_KEY ? parseTotpKey(env.TOTP_ENC_KEY) : undefined,
    expectedEnv: env.APP_ENV,
    // Local default: the web app's dev server. Production must set it (config/env.ts).
    webBaseUrl: env.WEB_BASE_URL ?? 'http://localhost:3001',
  };
}
