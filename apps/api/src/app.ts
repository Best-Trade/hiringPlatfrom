import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { verifyToken, type JwtConfig } from './auth/jwt.js';
import type { SmsSender } from './auth/otp.js';
import type { Db } from './db/session.js';
import { problem, sendError, unauthorized } from './errors.js';
import { serializeError } from './logging.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerRoutes } from './routes/index.js';
import { noopLogger, type AppEnv, type Ctx, type Logger } from './types.js';

export interface AppOptions {
  db: Db;
  jwt: JwtConfig;
  otpPepper: string;
  sms: SmsSender;
  /** The caller's IP for rate limits. Each runtime supplies its own (socket, proxy header, CF-Connecting-IP). */
  clientIp: (c: Ctx) => string;
  accessTtlSeconds?: number;
  /** TOTP_ENC_KEY decoded (32 bytes). Without it admin login always fails. */
  totpKey?: Uint8Array<ArrayBuffer>;
  log?: Logger;
  /**
   * The environment this API is configured for (APP_ENV). When set, /health/ready also requires the database's
   * environment marker to name the same environment, so an API can never report ready against another environment's data.
   */
  expectedEnv?: string;
}

/**
 * The only /v1 routes that work without a token. Everything else under /v1 requires a valid access token
 * (default deny), and a test walks the real route table to prove it.
 */
export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  'GET /v1/plans',
  'GET /v1/public/jobs',
  'POST /v1/auth/otp/request',
  'POST /v1/auth/otp/verify',
  'POST /v1/auth/staff/login',
  'POST /v1/auth/refresh',
  'POST /v1/auth/logout',
]);

const MAX_BODY_BYTES = 1024 * 1024;

export function buildApp(opts: AppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const log = opts.log ?? noopLogger;

  // First, so that every response (including a refused or oversized request) gets an id and one log line.
  // The line carries the route pattern, never the raw path, query string, headers or body.
  app.use('*', async (c, next) => {
    const started = Date.now();
    const requestId = crypto.randomUUID();
    c.set('requestId', requestId);
    await next();
    c.res.headers.set('x-request-id', requestId);
    const status = c.res.status;
    if (c.req.path === '/health/live' && status < 400) return; // probes would drown everything else
    log[status >= 500 ? 'error' : 'info']('request', {
      request_id: requestId,
      cf_ray: c.req.header('cf-ray')?.slice(0, 40),
      method: c.req.method,
      route: status === 404 ? '(unmatched)' : c.req.routePath,
      status,
      duration_ms: Date.now() - started,
      actor_kind: c.get('claims')?.actor_kind,
    });
  });

  app.use(
    '*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => problem(c, 413, 'payload_too_large', 'الطلب كبير أوي.'),
    }),
  );

  // Registered before any /v1 route so that it runs first.
  app.use('/v1/*', async (c, next) => {
    c.set('claims', null);
    if (PUBLIC_ROUTES.has(`${c.req.method} ${c.req.path}`)) return next();
    const h = c.req.header('authorization');
    if (!h?.startsWith('Bearer ')) throw unauthorized();
    try {
      c.set('claims', await verifyToken(h.slice(7), opts.jwt));
    } catch (e) {
      log.warn('token_rejected', { request_id: c.get('requestId'), reason: e instanceof Error ? e.name : 'unknown' });
      throw unauthorized();
    }
    return next();
  });

  app.onError((err, c) => {
    const res = sendError(c, err);
    if (res.status >= 500) {
      log.error('unhandled_error', { request_id: c.get('requestId'), method: c.req.method, route: c.req.routePath, error: serializeError(err) });
    }
    return res;
  });
  app.notFound((c) => problem(c, 404, 'not_found', 'مش موجود.'));

  registerHealthRoutes(app, opts.db, log, opts.expectedEnv);

  const v1 = new Hono<AppEnv>();
  registerRoutes(v1, opts.db, log);
  registerAuthRoutes(
    v1,
    opts.db,
    { jwt: opts.jwt, otpPepper: opts.otpPepper, accessTtlSeconds: opts.accessTtlSeconds ?? 900, totpKey: opts.totpKey },
    opts.sms,
    opts.clientIp,
    log,
  );
  app.route('/v1', v1);
  return app;
}
