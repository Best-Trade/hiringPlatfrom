import type { Claims } from '../auth/jwt.js';
import { fail } from '../http/errors/index.js';

export interface Tx {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db {
  /** One request is one transaction: COMMIT if it succeeds, ROLLBACK if it throws. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/**
 * The session context contract (TECH-SPEC): values are set with SET LOCAL (set_config(..., true)) inside the transaction,
 * and only from a verified token. No value ever comes from the body or the query string.
 */
export async function withSession<T>(db: Db, claims: Claims | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const v = {
      actor_kind: claims?.actor_kind ?? '',
      company_id: claims?.actor_kind === 'staff' ? claims.company_id : '',
      candidate_id: claims?.actor_kind === 'candidate' ? claims.candidate_id : '',
      user_id: claims && claims.actor_kind !== 'candidate' ? claims.sub : '',
    };
    await tx.query(
      `SELECT set_config('app.actor_kind', $1, true), set_config('app.company_id', $2, true),
              set_config('app.candidate_id', $3, true), set_config('app.user_id', $4, true)`,
      [v.actor_kind, v.company_id, v.candidate_id, v.user_id],
    );
    // Authorization layer 2 (security.md): a token proves who someone was when it was issued. In the same transaction,
    // staff must still be an active member of that company, and an admin must still be an active admin.
    if (claims?.actor_kind === 'staff' || claims?.actor_kind === 'admin') {
      const sql = claims.actor_kind === 'staff' ? 'SELECT app.current_staff_role() IS NOT NULL AS ok' : 'SELECT app.is_admin() AS ok';
      const ok = (await tx.query<{ ok: boolean }>(sql)).rows[0]?.ok === true;
      if (!ok) throw fail('session_revoked');
    }
    return fn(tx);
  });
}
