import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { verifyToken, type JwtConfig } from './auth/jwt.js';
import type { SmsSender } from './auth/otp.js';
import type { Db } from './db/session.js';
import { problemFor, sendError, unauthorized } from './http/errors/index.js';
import { serializeError } from './logging.js';
import { MAX_DOCUMENT_BYTES, registerAuthRoutes, registerHealthRoutes, registerModuleRoutes } from './modules/index.js';
import type { FileStore } from './shared/file-store.js';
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
  /** The web app's origin, for the links sent by SMS (WEB_BASE_URL). */
  webBaseUrl?: string;
  /** Where uploaded files go (R2 on Workers). Without it uploads answer files_unavailable. */
  files?: FileStore;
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
  'POST /v1/auth/staff/password-setup',
  // Batch 9: the public job page, the sectors, and the company contact form
  'GET /v1/public/categories',
  'GET /v1/public/internship-programs',
  'GET /v1/public/internships',
  'GET /v1/public/jobs/:slug',
  'POST /v1/public/company-leads',
  'POST /v1/auth/refresh',
  'POST /v1/auth/logout',
  // SMS links: the random token in the path is the only credential (docs/phase-3/BATCH-4-INTERVIEWS.md)
  'GET /v1/links/interviews/:token',
  'POST /v1/links/interviews/:token/actions',
  'GET /v1/links/absences/:token',
  'POST /v1/links/absences/:token/response',
  // The offer link: the token is the only credential (migration 002)
  'GET /v1/links/offers/:token',
  'POST /v1/links/offers/:token/respond',
]);

/** Public routes with a path parameter, as patterns: a parameter is one path segment. */
const PUBLIC_PATTERNS: readonly RegExp[] = [...PUBLIC_ROUTES]
  .filter((r) => r.includes('/:'))
  .map((r) => new RegExp(`^${r.replace(/:[a-z_]+/g, '[^/]+')}$`));
const isPublic = (key: string): boolean => PUBLIC_ROUTES.has(key) || PUBLIC_PATTERNS.some((p) => p.test(key));

const MAX_BODY_BYTES = 1024 * 1024;
/** The one route that takes a file: the file, plus room for the multipart wrapping. */
const UPLOAD_PATH = '/v1/employer/verification/documents';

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

  const onError = (c: Ctx) => problemFor(c, 'payload_too_large');
  const jsonLimit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError });
  const uploadLimit = bodyLimit({ maxSize: MAX_DOCUMENT_BYTES + 64 * 1024, onError });
  const isUpload = (path: string) => path === UPLOAD_PATH || path === '/v1/me/cv' || /^\/v1\/me\/onboarding\/[^/]+\/upload$/.test(path);
  app.use('*', (c, next) => (isUpload(c.req.path) ? uploadLimit(c, next) : jsonLimit(c, next)));

  // Registered before any /v1 route so that it runs first.
  app.use('/v1/*', async (c, next) => {
    c.set('claims', null);
    if (isPublic(`${c.req.method} ${c.req.path}`)) return next();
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
      log.error('unhandled_error', {
        request_id: c.get('requestId'),
        method: c.req.method,
        route: c.req.routePath,
        error: serializeError(err),
      });
    }
    return res;
  });
  app.notFound((c) => problemFor(c, 'not_found'));

  registerHealthRoutes(app, opts.db, log, opts.expectedEnv);

  const v1 = new Hono<AppEnv>();
  const deps = { db: opts.db, log, sms: opts.sms, webBaseUrl: opts.webBaseUrl ?? 'http://localhost:3001', files: opts.files };
  registerModuleRoutes(v1, deps);
  registerAuthRoutes(v1, {
    ...deps,
    auth: { jwt: opts.jwt, otpPepper: opts.otpPepper, accessTtlSeconds: opts.accessTtlSeconds ?? 900, totpKey: opts.totpKey },
    sms: opts.sms,
    clientIp: opts.clientIp,
  });
  app.route('/v1', v1);
  return app;
}
