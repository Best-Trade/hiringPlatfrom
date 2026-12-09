import { z } from 'zod';
import { BaseRepository } from '../../db/base-repository.js';
import { withSession } from '../../db/session.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { hashToken, newRandomToken } from '../../shared/random-token.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { Router } from '../../types.js';

const ACTIONS = ['disable_account', 'enable_account', 'hide_job', 'unhide_job', 'suspend_company', 'unsuspend_company'] as const;
const TARGETS = ['staff_user', 'candidate', 'job', 'company'] as const;

const ActionInput = z
  .object({
    action: z.enum(ACTIONS),
    target_type: z.enum(TARGETS),
    target_id: z.string().uuid(),
    reason_code: z.string().regex(/^[a-z_]{3,40}$/),
    note: z.string().trim().max(1000).optional(),
    approval_token: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .optional(),
  })
  .strict();

const ApprovalInput = z
  .object({ action: z.literal('suspend_company'), target_type: z.literal('company'), target_id: z.string().uuid() })
  .strict();

const AuditQuery = z
  .object({
    cursor: z
      .string()
      .regex(/^[0-9]{1,18}$/)
      .optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

const SettingsPatch = z.record(z.string().regex(/^[a-z_]{3,60}$/), z.unknown()).refine((v) => Object.keys(v).length > 0);

interface AuditRow {
  id: string;
  at: Date | string;
  actor_kind: string;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  reason: string | null;
}

/** Admin actions, approvals, settings and audit reads. Every write is a migration 026 function, which checks the admin's role. */
class AdminRepository extends BaseRepository {
  perform(i: z.infer<typeof ActionInput>): Promise<string> {
    return this.scalar<string>('SELECT app.perform_admin_action($1::app.admin_action_kind, $2, $3, $4, $5, $6) AS v', [
      i.action,
      i.target_type,
      i.target_id,
      i.reason_code,
      i.note ?? null,
      i.approval_token === undefined ? null : hashToken(i.approval_token),
    ]);
  }

  approve(i: z.infer<typeof ApprovalInput>, hash: string): Promise<Date | string> {
    return this.scalar('SELECT app.approve_admin_action($1::app.admin_action_kind, $2, $3, $4) AS v', [
      i.action,
      i.target_type,
      i.target_id,
      hash,
    ]);
  }

  async revert(id: string): Promise<void> {
    await this.exec('SELECT app.revert_admin_action($1)', [id]);
  }

  async settings(): Promise<Record<string, unknown>> {
    const rows = await this.many<{ key: string; value: unknown }>('SELECT key, value FROM app.platform_settings ORDER BY key');
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async updateSettings(changes: Record<string, unknown>): Promise<void> {
    await this.exec('SELECT app.update_settings($1::jsonb)', [JSON.stringify(changes)]);
  }

  /**
   * The audit log, newest first, keyset on id. Row-level security limits a company to its own rows (and hides who reported it).
   * A company sees its staff by name and the platform as "Platform team"; admins see every name.
   */
  audit(before: string | null, limit: number, forAdmin: boolean): Promise<AuditRow[]> {
    return this.many<AuditRow>(
      `SELECT l.id::text AS id, l.at, l.actor_kind, l.action, l.entity_type, l.entity_id, l.reason,
              CASE l.actor_kind
                WHEN 'staff' THEN coalesce((SELECT s.full_name FROM app.staff_users s WHERE s.id = l.actor_id), 'Staff')
                WHEN 'admin' THEN CASE WHEN $3 THEN coalesce((SELECT a.full_name FROM app.admin_users a WHERE a.id = l.actor_id), 'Admin')
                                       ELSE 'Platform team' END
                WHEN 'candidate' THEN 'Candidate'
                ELSE 'System' END AS actor_name
         FROM app.audit_log l
        WHERE ($1::bigint IS NULL OR l.id < $1::bigint) AND ($3 OR l.company_id = app.current_company())
        ORDER BY l.id DESC
        LIMIT $2`,
      [before, limit, forAdmin],
    );
  }
}

const presentAudit = (r: AuditRow) => ({ ...r, at: new Date(r.at).toISOString() });

export function registerAdminRoutes(app: Router, { db }: ModuleDeps): void {
  app.post('/admin/actions', async (c) => {
    const claims = requireActor(c, 'admin');
    const body = await readBody(c, ActionInput);
    return c.json({ id: await withSession(db, claims, (tx) => new AdminRepository(tx).perform(body)) }, 201);
  });

  /** A senior admin approves one company suspension; the token goes to the admin who will act (30 minutes, once). */
  app.post('/admin/action-approvals', async (c) => {
    const claims = requireActor(c, 'admin');
    const body = await readBody(c, ApprovalInput);
    const t = newRandomToken();
    const expires = await withSession(db, claims, (tx) => new AdminRepository(tx).approve(body, t.hash));
    return c.json({ approval_token: t.token, expires_at: new Date(expires).toISOString() }, 201);
  });

  app.post('/admin/actions/:id/revert', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    await withSession(db, claims, (tx) => new AdminRepository(tx).revert(id));
    return c.body(null, 204);
  });

  app.get('/admin/settings', async (c) => {
    const claims = requireActor(c, 'admin');
    return c.json(await withSession(db, claims, (tx) => new AdminRepository(tx).settings()));
  });

  app.patch('/admin/settings', async (c) => {
    const claims = requireActor(c, 'admin');
    const body = await readBody(c, SettingsPatch);
    return c.json(
      await withSession(db, claims, async (tx) => {
        const repo = new AdminRepository(tx);
        await repo.updateSettings(body);
        return repo.settings();
      }),
    );
  });

  app.get('/admin/audit-log', async (c) => {
    const claims = requireActor(c, 'admin');
    const q = readQuery(c, AuditQuery);
    return c.json(
      (await withSession(db, claims, (tx) => new AdminRepository(tx).audit(q.cursor ?? null, q.limit, true))).map(presentAudit),
    );
  });

  app.get('/company/audit-log', async (c) => {
    const claims = requireActor(c, 'staff');
    const q = readQuery(c, AuditQuery);
    return c.json(
      (
        await withSession(db, claims, async (tx) => {
          await new StaffAccess(tx).require('company_owner');
          return new AdminRepository(tx).audit(q.cursor ?? null, q.limit, false);
        })
      ).map(presentAudit),
    );
  });
}
