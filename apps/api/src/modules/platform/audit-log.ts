import { BaseRepository } from '../../db/base-repository.js';

/**
 * Writes rows to app.audit_log (append-only since migration 017) for the current staff member and company. The actor and
 * the company come from the session context, never from the caller.
 */
export class AuditLog extends BaseRepository {
  async staffAction(action: string, entityType: string, entityId: string, after: Record<string, unknown> | null = null): Promise<void> {
    await this.exec(
      `INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
       VALUES ('staff', app.current_user_id(), app.current_company(), $1, $2, $3, $4::jsonb)`,
      [action, entityType, entityId, after === null ? null : JSON.stringify(after)],
    );
  }
}
