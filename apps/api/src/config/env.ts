import { z } from 'zod';

/**
 * Every variable the API reads, validated once at start-up. A missing or malformed value stops the process before it listens.
 * Messages name the variable and the rule, never the value, so a secret cannot reach a log.
 */
const flag = z
  .enum(['0', '1'])
  .default('0')
  .transform((v) => v === '1');

const EnvSchema = z
  .object({
    APP_ENV: z.enum(['local', 'preview', 'production']),
    DATABASE_URL: z
      .string()
      .url()
      .refine((u) => /^postgres(ql)?:\/\//.test(u), 'must be a postgres:// or postgresql:// URL'),
    JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
    JWT_KID: z.string().min(1).max(64).default('k1'),
    JWT_ISSUER: z.string().min(1),
    JWT_AUDIENCE: z.string().min(1),
    OTP_PEPPER: z.string().min(32, 'must be at least 32 characters'),
    // 'console' prints codes to the log (local only). 'disabled' sends nothing: used by Preview, which has no SMS contract.
    // More providers are added here when one is chosen.
    SMS_PROVIDER: z.enum(['console', 'disabled', 'twilio']).default('console'),
    // Twilio (SMS_PROVIDER=twilio): account, token, and a sender number/id or a messaging service.
    TWILIO_ACCOUNT_SID: z
      .string()
      .regex(/^AC[0-9a-f]{32}$/, 'must be a Twilio account SID (AC + 32 hex)')
      .optional(),
    TWILIO_AUTH_TOKEN: z.string().min(16, 'must be at least 16 characters').optional(),
    TWILIO_FROM: z
      .string()
      .regex(/^(\+[1-9][0-9]{7,14}|[A-Za-z0-9 ]{1,11})$/, 'must be an E.164 number or an alphanumeric sender id')
      .optional(),
    TWILIO_MESSAGING_SERVICE_SID: z
      .string()
      .regex(/^MG[0-9a-f]{32}$/, 'must be a Twilio messaging service SID (MG + 32 hex)')
      .optional(),
    // Encrypts admin TOTP secrets at rest: 32 random bytes, base64url. Needed for admin login; required in production.
    TOTP_ENC_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}=?$/, 'must be 32 bytes in base64url')
      .optional(),
    // Where the candidate's SMS links point (the web app). Links carry only a random token, never personal data.
    WEB_BASE_URL: z
      .string()
      .url()
      .refine((u) => /^https?:\/\//.test(u) && !u.endsWith('/'), 'must be an http(s) URL with no trailing slash')
      .optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    TRUST_PROXY: flag,
  })
  .superRefine((env, ctx) => {
    if (env.OTP_PEPPER === env.JWT_SECRET) ctx.addIssue({ code: 'custom', path: ['OTP_PEPPER'], message: 'must differ from JWT_SECRET' });
    if (env.SMS_PROVIDER === 'console' && env.APP_ENV !== 'local') {
      ctx.addIssue({ code: 'custom', path: ['SMS_PROVIDER'], message: 'the console SMS sender is allowed only when APP_ENV=local' });
    }
    if (env.SMS_PROVIDER === 'disabled' && env.APP_ENV === 'production') {
      ctx.addIssue({ code: 'custom', path: ['SMS_PROVIDER'], message: 'production needs a real SMS provider' });
    }
    if (env.SMS_PROVIDER === 'twilio') {
      if (!env.TWILIO_ACCOUNT_SID)
        ctx.addIssue({ code: 'custom', path: ['TWILIO_ACCOUNT_SID'], message: 'is required when SMS_PROVIDER=twilio' });
      if (!env.TWILIO_AUTH_TOKEN)
        ctx.addIssue({ code: 'custom', path: ['TWILIO_AUTH_TOKEN'], message: 'is required when SMS_PROVIDER=twilio' });
      if (!env.TWILIO_FROM && !env.TWILIO_MESSAGING_SERVICE_SID) {
        ctx.addIssue({
          code: 'custom',
          path: ['TWILIO_FROM'],
          message: 'TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID is required when SMS_PROVIDER=twilio',
        });
      }
    }
    if (env.APP_ENV === 'production' && !env.WEB_BASE_URL) {
      ctx.addIssue({ code: 'custom', path: ['WEB_BASE_URL'], message: 'is required in production (SMS links)' });
    }
    if (env.APP_ENV !== 'local' && env.WEB_BASE_URL && !env.WEB_BASE_URL.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['WEB_BASE_URL'], message: 'must be https outside APP_ENV=local' });
    }
    if (env.APP_ENV === 'production' && !env.TOTP_ENC_KEY) {
      ctx.addIssue({ code: 'custom', path: ['TOTP_ENC_KEY'], message: 'is required in production (admin login)' });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {}

export function loadEnv(source: Record<string, string | undefined>): Env {
  const parsed = EnvSchema.safeParse(source);
  if (parsed.success) return parsed.data;
  const lines = parsed.error.issues.map((i) => {
    const name = String(i.path[0] ?? 'environment');
    const missing = i.code === 'invalid_type' && source[name] === undefined;
    return `${name}: ${missing ? 'is required' : i.message}`;
  });
  throw new EnvError(`Invalid environment:\n${lines.join('\n')}`);
}
