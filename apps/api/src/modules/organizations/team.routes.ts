import { z } from 'zod';
import { BaseRepository } from '../../db/base-repository.js';
import { withSession } from '../../db/session.js';
import { readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { newRandomToken } from '../../shared/random-token.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { Router } from '../../types.js';
import { setupLink } from './organization.service.js';

const Invite = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    role: z.enum(['recruiter', 'dept_manager']),
    job_ids: z.array(z.string().uuid()).max(100).optional(),
  })
  .strict();

interface MemberRow {
  id: string;
  full_name: string;
  email: string;
  role: string;
  status: string;
  has_password: boolean;
}

/** Both go through migration 028's functions, which let only an owner act, and only on their own company. */
class TeamRepository extends BaseRepository {
  members(): Promise<MemberRow[]> {
    return this.many<MemberRow>('SELECT id, full_name, email, role, status, has_password FROM app.team_members()');
  }

  invite(email: string, role: string, jobs: string[], tokenHash: string): Promise<string> {
    return this.scalar<string>('SELECT app.invite_team_member($1, $2, $3::uuid[], $4) AS v', [email, role, jobs, tokenHash]);
  }
}

/** GET and POST /v1/company/team: the owner's people. */
export function registerTeamRoutes(app: Router, { db, webBaseUrl }: ModuleDeps): void {
  app.get('/company/team', async (c) => {
    const claims = requireActor(c, 'staff');
    const rows = await withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require('company_owner');
      return new TeamRepository(tx).members();
    });
    return c.json(
      rows.map((m) => ({
        id: m.id,
        name: m.full_name,
        email: m.email,
        role: m.role,
        status: m.status !== 'active' ? 'disabled' : m.has_password ? 'active' : 'invited',
      })),
    );
  });

  app.post('/company/team', async (c) => {
    const claims = requireActor(c, 'staff');
    const body = await readBody(c, Invite);
    const t = newRandomToken();
    const id = await withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require('company_owner');
      return new TeamRepository(tx).invite(body.email, body.role, body.job_ids ?? [], t.hash);
    });
    // There is no email service yet: the owner gets the one-time link (72 hours) and passes it on.
    return c.json({ id, setup_link: setupLink(webBaseUrl, t.token) }, 201);
  });
}
