import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { verifyToken, type Claims, type JwtConfig } from './auth/jwt.js';
import { sendError, unauthorized } from './errors.js';
import type { Db } from './db/session.js';
import { registerRoutes } from './routes/index.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerHealthRoutes } from './routes/health.js';
import type { SmsSender } from './auth/otp.js';

declare module 'fastify' {
  interface FastifyRequest { claims: Claims | null }
  interface FastifyContextConfig { public?: boolean }
}

export interface AppOptions { db: Db; jwt: JwtConfig; otpPepper: string; sms: SmsSender; accessTtlSeconds?: number; trustProxy?: boolean }

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: false, trustProxy: opts.trustProxy ?? false });
  app.decorateRequest('claims', null);

  // التحقق من التوكن: كل المسارات محتاجة توكن صحيح إلا اللي معلّمة public
  app.addHook('preHandler', async (req: FastifyRequest) => {
    if (req.routeOptions.config.public) return;
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw unauthorized();
    try { req.claims = await verifyToken(h.slice(7), opts.jwt); }
    catch { throw unauthorized(); }
  });

  app.setErrorHandler((err, _req, reply) => sendError(reply, err));
  app.setNotFoundHandler((_req, reply) => reply.status(404).type('application/problem+json')
    .send({ type: 'about:blank', title: 'not_found', status: 404, code: 'not_found', message_ar: 'مش موجود.' }));

  registerHealthRoutes(app, opts.db);
  registerRoutes(app, opts.db);
  registerAuthRoutes(app, opts.db, { jwt: opts.jwt, otpPepper: opts.otpPepper, accessTtlSeconds: opts.accessTtlSeconds ?? 900 }, opts.sms);
  return app;
}
