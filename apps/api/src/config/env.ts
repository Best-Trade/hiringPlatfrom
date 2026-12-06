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
    SMS_PROVIDER: z.enum(['console', 'disabled']).default('console'),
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
