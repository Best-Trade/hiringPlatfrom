import { z } from 'zod';
import { line } from '../../shared/schemas.js';

const phone = z.string().regex(/^\+[1-9][0-9]{7,14}$/);

/** createCompanyLead. There is no company self sign-up in the pilot: a lead, then an admin creates the company. */
export const LeadInput = z.object({
  company_name: line(200),
  contact_name: line(120),
  phone,
  email: z.string().trim().email().max(254).optional(),
  need: line(2000),
});
export type LeadInput = z.infer<typeof LeadInput>;

export const LeadsQuery = z.object({ status: z.enum(['new', 'contacted', 'converted', 'rejected']).optional() });

/** createCompany. owner_name and lead_id are additions to the spec (the owner needs a name; the lead is marked converted). */
export const CompanyInput = z.object({
  name: line(200),
  industry: z.string().trim().max(120).optional(),
  owner_email: z.string().trim().toLowerCase().email().max(254),
  owner_name: line(120),
  lead_id: z.string().uuid().optional(),
});
export type CompanyInput = z.infer<typeof CompanyInput>;
