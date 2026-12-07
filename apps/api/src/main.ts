import { serve } from '@hono/node-server';
import { buildApp } from './app.js';
import { createPgDb } from './db/pg.js';
import { createSmsSender } from './auth/sms.js';
import { parseTotpKey } from './auth/totp.js';
import { EnvError, loadEnv } from './config/env.js';
import { createLogger } from './logging.js';
import { nodeClientIp } from './runtime/node.js';

let env;
try {
  env = loadEnv(process.env);
} catch (e) {
  if (e instanceof EnvError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}

const app = buildApp({
  db: createPgDb(env.DATABASE_URL),
  jwt: { keys: { [env.JWT_KID]: env.JWT_SECRET }, activeKid: env.JWT_KID, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE },
  otpPepper: env.OTP_PEPPER,
  sms: createSmsSender(env), // loadEnv refuses the console sender outside APP_ENV=local and needs a real provider in production
  totpKey: env.TOTP_ENC_KEY ? parseTotpKey(env.TOTP_ENC_KEY) : undefined,
  clientIp: nodeClientIp(env.TRUST_PROXY),
  log: createLogger(),
  expectedEnv: env.APP_ENV,
});
serve({ fetch: app.fetch, port: env.PORT, hostname: '0.0.0.0' });
