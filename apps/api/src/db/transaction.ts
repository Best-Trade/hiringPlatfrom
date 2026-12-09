import type { Tx } from './session.js';

interface PgLike {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

/** BEGIN, run, COMMIT; ROLLBACK and rethrow on any error. Shared by the pooled (Node) and per-request (Workers) connections. */
export async function runTransaction<T>(client: PgLike, fn: (tx: Tx) => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    const out = await fn({ query: (sql, params) => client.query(sql, params) as never });
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}
