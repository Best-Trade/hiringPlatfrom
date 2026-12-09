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

  issueSetupToken(staffId: string, hash: string): Promise<Date | string> {
    return this.scalar('SELECT app.issue_staff_setup_token($1, $2) AS v', [staffId, hash]);
  }
}
