import { withSession, type Db } from '../../db/session.js';
import { serializeError } from '../../logging.js';
import type { Logger, Router } from '../../types.js';

/**
 * Liveness never touches the database. Readiness runs SELECT 1 through the same app role every request uses, checks the
 * environment marker when the API knows its environment, and reports no detail on failure (the log has the reason).
 */
export function registerHealthRoutes(app: Router, db: Db, log: Logger, expectedEnv?: string): void {
  app.get('/health/live', (c) => c.json({ status: 'ok' }));
  app.get('/health/ready', async (c) => {
    try {
      await withSession(db, null, async (tx) => {
        await tx.query('SELECT 1');
        if (expectedEnv === undefined) return;
        // The marker says which environment this database is. Missing or different means the wrong database: not ready.
        const found = (await tx.query<{ env: string }>('SELECT env FROM app.environment_marker')).rows[0]?.env;
        if (found !== expectedEnv) throw new Error(`environment_mismatch: database says ${found ?? 'nothing'}, API expects ${expectedEnv}`);
      });
      return c.json({ status: 'ready' });
    } catch (e) {
      // The caller sees no detail; the operator gets the reason (scrubbed) in the log.
      log.warn('readiness_failed', { request_id: c.get('requestId'), error: serializeError(e) });
      return c.json({ status: 'unavailable' }, 503);
    }
  });
}
