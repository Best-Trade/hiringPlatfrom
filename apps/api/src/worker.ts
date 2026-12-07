import { buildApp } from './app.js';
import { createSmsSender } from './auth/sms.js';
import { parseTotpKey } from './auth/totp.js';
import { EnvError, loadEnv, type Env } from './config/env.js';
import { createClientDb } from './db/pg-client.js';
import { createLogger } from './logging.js';
import { workersClientIp } from './runtime/workers.js';
import type { Hono } from 'hono';
import type { AppEnv } from './types.js';

/** What Cloudflare passes in: plain variables, secrets, and the Hyperdrive binding that carries the database address. */
export interface WorkerBindings {
  HYPERDRIVE?: { connectionString: string };
  [name: string]: unknown;
}

const logger = createLogger();

export function buildWorkerApp(bindings: WorkerBindings): Hono<AppEnv> {
  const source: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(bindings)) if (typeof v === 'string') source[k] = v;
  if (bindings.HYPERDRIVE) source.DATABASE_URL = bindings.HYPERDRIVE.connectionString;
  const env: Env = loadEnv(source);
  return buildApp({
    db: createClientDb(env.DATABASE_URL),
    jwt: { keys: { [env.JWT_KID]: env.JWT_SECRET }, activeKid: env.JWT_KID, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE },
    otpPepper: env.OTP_PEPPER,
    sms: createSmsSender(env),
    totpKey: env.TOTP_ENC_KEY ? parseTotpKey(env.TOTP_ENC_KEY) : undefined,
    clientIp: workersClientIp,
    log: logger,
    expectedEnv: env.APP_ENV,
  });
}

let cached: Hono<AppEnv> | undefined;

export default {
  async fetch(request: Request, bindings: WorkerBindings): Promise<Response> {
    try {
      cached ??= buildWorkerApp(bindings);
    } catch (e) {
      // Messages name the variable and the rule, never a value (see config/env.ts).
      logger.error('bad_environment', { detail: e instanceof EnvError ? e.message : 'unknown' });
      return new Response(JSON.stringify({ type: 'about:blank', title: 'Service unavailable', status: 503, code: 'misconfigured' }), {
        status: 503,
        headers: { 'content-type': 'application/problem+json' },
      });
    }
    return cached.fetch(request);
  },
};
