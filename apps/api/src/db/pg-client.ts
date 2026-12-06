import pg from 'pg';
import type { Db, Tx } from './session.js';

/**
 * One connection per transaction, closed when it ends. Cloudflare Workers cannot share an I/O object (a socket) between
 * requests, so a pool does not work there; Hyperdrive pools the real connections in front of the database instead.
 */
export function createClientDb(connectionString: string): Db {
  return {
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      const client = new pg.Client({ connectionString });
      await client.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: (sql, params) => client.query(sql, params as unknown[]) as never });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        await client.end().catch(() => undefined);
      }
    },
  };
}
