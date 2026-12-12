import { buildApp } from './app.js';
import { appOptionsFromEnv } from './bootstrap.js';
import { EnvError, loadEnv, type Env } from './config/env.js';
import { createClientDb } from './db/pg-client.js';
import { runTasks, SCHEDULES } from './jobs/schedule.js';
import { drainStorageDeletions } from './jobs/storage.js';
import { createLogger } from './logging.js';
import { workersClientIp } from './runtime/workers.js';
import type { Hono } from 'hono';
import { r2FileStore, type R2Like } from './shared/file-store.js';
import type { AppEnv } from './types.js';

/** What Cloudflare passes in: plain variables, secrets, and the Hyperdrive binding that carries the database address. */
export interface WorkerBindings {
  HYPERDRIVE?: { connectionString: string };
  /** A second Hyperdrive config whose origin is the cron login (app_cron, member of app_jobs only). Without it, cron does nothing. */
  HYPERDRIVE_CRON?: { connectionString: string };
  /** The private R2 bucket of uploaded documents. Without it uploads answer files_unavailable. */
  DOCUMENTS?: R2Like;
  [name: string]: unknown;
}

const logger = createLogger();

export function buildWorkerApp(bindings: WorkerBindings): Hono<AppEnv> {
  const source: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(bindings)) if (typeof v === 'string') source[k] = v;
  if (bindings.HYPERDRIVE) source.DATABASE_URL = bindings.HYPERDRIVE.connectionString;
  const env: Env = loadEnv(source);
  const files = bindings.DOCUMENTS ? r2FileStore(bindings.DOCUMENTS) : undefined;
  return buildApp(appOptionsFromEnv(env, { db: createClientDb(env.DATABASE_URL), clientIp: workersClientIp, log: logger, files }));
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

  /** Cron Triggers (wrangler.jsonc "triggers"): the tasks of that schedule, through the cron role only. */
  async scheduled(controller: { cron: string }, bindings: WorkerBindings, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    const tasks = SCHEDULES[controller.cron];
    if (!tasks) {
      logger.warn('cron_unknown_schedule', { cron: controller.cron });
      return;
    }
    if (!bindings.HYPERDRIVE_CRON) {
      logger.warn('cron_not_configured', { cron: controller.cron });
      return;
    }
    const db = createClientDb(bindings.HYPERDRIVE_CRON.connectionString);
    const files = bindings.DOCUMENTS ? r2FileStore(bindings.DOCUMENTS) : undefined;
    // After the tasks, so that what the purge just forgot is deleted in the same run.
    ctx.waitUntil(
      runTasks(db, tasks, logger).then(async () => {
        if (!files) return;
        try {
          await drainStorageDeletions(db, files, logger);
        } catch (e) {
          logger.error('storage_drain_failed', { error: e instanceof Error ? e.message.slice(0, 120) : 'unknown' });
        }
      }),
    );
  },
};
