import type { FastifyInstance } from 'fastify';
import { withSession, type Db } from '../db/session.js';

/** Liveness never touches the database. Readiness runs SELECT 1 through the same app role every request uses, and reports no detail on failure. */
export function registerHealthRoutes(app: FastifyInstance, db: Db): void {
  const pub = { config: { public: true } };
  app.get('/health/live', pub, async () => ({ status: 'ok' }));
  app.get('/health/ready', pub, async (_req, reply) => {
    try {
      await withSession(db, null, (tx) => tx.query('SELECT 1'));
      return { status: 'ready' };
    } catch {
      return reply.status(503).send({ status: 'unavailable' });
    }
  });
}
