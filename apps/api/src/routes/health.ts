import { withSession, type Db } from '../db/session.js';
import type { Router } from '../types.js';

/** Liveness never touches the database. Readiness runs SELECT 1 through the same app role every request uses, and reports no detail on failure. */
export function registerHealthRoutes(app: Router, db: Db): void {
  app.get('/health/live', (c) => c.json({ status: 'ok' }));
  app.get('/health/ready', async (c) => {
    try {
      await withSession(db, null, (tx) => tx.query('SELECT 1'));
      return c.json({ status: 'ready' });
    } catch {
      return c.json({ status: 'unavailable' }, 503);
    }
  });
}
