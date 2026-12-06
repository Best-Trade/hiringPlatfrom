import { serve } from '@hono/node-server';
import { buildApp } from './app.js';
import { createPgDb } from './db/pg.js';
import { ConsoleSmsSender } from './auth/otp.js';
import { EnvError, loadEnv } from './config/env.js';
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
  sms: new ConsoleSmsSender(), // loadEnv refuses the console sender outside APP_ENV=local
  clientIp: nodeClientIp(env.TRUST_PROXY),
  log: { error: (event, fields) => console.error(JSON.stringify({ level: 'error', event, ...fields })) },
});
serve({ fetch: app.fetch, port: env.PORT, hostname: '0.0.0.0' });
