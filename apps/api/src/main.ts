import { serve } from '@hono/node-server';
import { buildApp } from './app.js';
import { appOptionsFromEnv } from './bootstrap.js';
import { EnvError, loadEnv } from './config/env.js';
import { createPgDb } from './db/pg.js';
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

const app = buildApp(
  appOptionsFromEnv(env, { db: createPgDb(env.DATABASE_URL), clientIp: nodeClientIp(env.TRUST_PROXY), log: createLogger() }),
);
serve({ fetch: app.fetch, port: env.PORT, hostname: '0.0.0.0' });
