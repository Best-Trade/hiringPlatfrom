import type { Claims } from '../auth/jwt.js';
import { HttpError } from '../errors.js';

export interface Tx {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db {
  /** كل طلب = transaction لوحده. COMMIT لو نجح، ROLLBACK لو رمى خطأ. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/**
 * عقد سياق الجلسة (TECH-SPEC): القيم بتتحط بـ SET LOCAL (set_config(..., true)) جوه الـ transaction،
 * ومن توكن اتحقق منه بس. مفيش أي قيمة بتيجي من الـ body أو الـ query.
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
      if (!ok) throw new HttpError(401, 'session_revoked', 'الحساب ده مابقاش له صلاحية. سجّل دخول تاني.');
    }
    return fn(tx);
  });
}
