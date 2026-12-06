import pg from 'pg';
import type { Db, Tx } from './session.js';

/** `max` is the pool size; the isolation test runs with 1 so every request reuses the same physical connection. */
export function createPgDb(connectionString: string, opts: { max?: number } = {}): Db & { close(): Promise<void> } {
  const pool = new pg.Pool({ connectionString, max: opts.max ?? 10 });
  return {
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: (sql, params) => client.query(sql, params as unknown[]) as never });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
