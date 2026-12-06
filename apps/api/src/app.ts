import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { verifyToken, type JwtConfig } from './auth/jwt.js';
import type { SmsSender } from './auth/otp.js';
import type { Db } from './db/session.js';
import { problem, sendError, unauthorized } from './errors.js';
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
  log?: Logger;
}

/**
 * The only /v1 routes that work without a token. Everything else under /v1 requires a valid access token
 * (default deny), and a test walks the real route table to prove it.
 */
export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  'GET /v1/plans',
  'POST /v1/auth/otp/request',
  'POST /v1/auth/otp/verify',
  'POST /v1/auth/refresh',
  'POST /v1/auth/logout',
]);

const MAX_BODY_BYTES = 1024 * 1024;

export function buildApp(opts: AppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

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
    } catch {
      throw unauthorized();
    }
    return next();
  });

  app.onError((err, c) => sendError(c, err));
  app.notFound((c) => problem(c, 404, 'not_found', 'مش موجود.'));

  registerHealthRoutes(app, opts.db);

  const v1 = new Hono<AppEnv>();
  registerRoutes(v1, opts.db);
  registerAuthRoutes(
    v1,
    opts.db,
    { jwt: opts.jwt, otpPepper: opts.otpPepper, accessTtlSeconds: opts.accessTtlSeconds ?? 900 },
    opts.sms,
    opts.clientIp,
    opts.log ?? noopLogger,
  );
  app.route('/v1', v1);
  return app;
}
