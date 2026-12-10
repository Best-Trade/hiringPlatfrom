import { BaseRepository } from '../../db/base-repository.js';
import type { CompanyInput, LeadInput } from './schemas.js';

export interface LeadRow {
  id: string;
  company_name: string;
  contact_name: string;
  phone: string;
  email: string | null;
  need: string;
  status: string;
  company_id: string | null;
  created_at: Date | string;
}

export interface CompanyRow {
  id: string;
  name: string;
  industry: string | null;
  status: string;
  verification: string;
  created_at: Date | string;
  owner_staff_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  plan_code: string | null;
  subscription_status: string | null;
  current_period_end: Date | string | null;
}

/** Leads, companies and setup links. Every write goes through a migration 025 function, which checks who may do it. */
export class OrganizationRepository extends BaseRepository {
  createLead(i: LeadInput): Promise<string> {
    return this.scalar<string>('SELECT app.create_company_lead($1, $2, $3, $4, $5) AS v', [
      i.company_name,
      i.contact_name,
      i.phone,
      i.email ?? null,
      i.need,
    ]);
  }

  leads(status: string | null): Promise<LeadRow[]> {
    return this.many<LeadRow>(
      `SELECT id, company_name, contact_name, phone, email::text AS email, need, status, company_id, created_at
         FROM app.company_leads WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT 200`,
      [status],
    );
  }

  createCompany(i: CompanyInput): Promise<{ company_id: string; owner_staff_id: string }> {
    return this.scalar('SELECT app.admin_create_company($1, $2, $3, $4, $5) AS v', [
      i.name,
      i.industry ?? null,
      i.owner_email,
      i.owner_name,
      i.lead_id ?? null,
    ]);
  }

  /** Admins only (row-level security): every company with its first owner and its subscription as it stands today. */
  companies(): Promise<CompanyRow[]> {
    return this.many<CompanyRow>(
      `SELECT c.id, c.name, c.industry, c.status::text AS status, c.verification::text AS verification, c.created_at,
              o.id AS owner_staff_id, o.full_name AS owner_name, o.email::text AS owner_email,
              s.plan_code, s.current_period_end,
              CASE WHEN s.id IS NULL THEN NULL ELSE app.effective_subscription_status(c.id)::text END AS subscription_status
         FROM app.companies c
         LEFT JOIN LATERAL (SELECT u.id, u.full_name, u.email FROM app.staff_users u
                             WHERE u.company_id = c.id AND u.role = 'company_owner' ORDER BY u.created_at, u.id LIMIT 1) o ON true
         LEFT JOIN app.company_subscriptions s ON s.company_id = c.id
        ORDER BY c.created_at DESC, c.id
        LIMIT 200`,
    );
  }

  issueSetupToken(staffId: string, hash: string): Promise<Date | string> {
    return this.scalar('SELECT app.issue_staff_setup_token($1, $2) AS v', [staffId, hash]);
  }
}
