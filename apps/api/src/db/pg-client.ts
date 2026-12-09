import pg from 'pg';
import type { Db, Tx } from './session.js';
import { runTransaction } from './transaction.js';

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
        return await runTransaction(client, fn);
      } finally {
        await client.end().catch(() => undefined);
      }
    },
  };
}
