import type { Tx } from '../../db/session.js';
import { newRandomToken } from '../../shared/random-token.js';
import { StaffAccess } from '../../shared/staff-access.js';
import { DashboardRepository } from './dashboard.repository.js';
import { OrganizationRepository, type LeadRow } from './organization.repository.js';
import type { CompanyInput, LeadInput } from './schemas.js';

const iso = (v: Date | string): string => new Date(v).toISOString();

/** The link an owner opens to set a password. The token is only in the link; the database keeps its hash. */
export const setupLink = (webBaseUrl: string, token: string): string => `${webBaseUrl}/staff/setup/${token}`;

const presentLead = (r: LeadRow) => ({ ...r, created_at: iso(r.created_at) });

/** Company leads, company creation and setup links (admins), and the company dashboard (docs/phase-3/BATCH-9-PILOT-OPERATIONS.md). */
export class OrganizationService {
  constructor(
    private readonly repo: OrganizationRepository,
    private readonly dashboardRepo: DashboardRepository,
    private readonly staff: StaffAccess,
  ) {}

  static for(tx: Tx): OrganizationService {
    return new OrganizationService(new OrganizationRepository(tx), new DashboardRepository(tx), new StaffAccess(tx));
  }

  async createLead(input: LeadInput): Promise<void> {
    await this.repo.createLead(input);
  }

  async leads(status: string | null) {
    return (await this.repo.leads(status)).map(presentLead);
  }

  async companies() {
    return (await this.repo.companies()).map((r) => ({
      ...r,
      created_at: iso(r.created_at),
      current_period_end: r.current_period_end === null ? null : iso(r.current_period_end),
    }));
  }

  /** The company, its owner, and a one-time link (72 hours) the admin passes to the owner to set a password. */
  async createCompany(input: CompanyInput, webBaseUrl: string) {
    const ids = await this.repo.createCompany(input);
    const t = newRandomToken();
    const expires = await this.repo.issueSetupToken(ids.owner_staff_id, t.hash);
    return { ...ids, setup_link: setupLink(webBaseUrl, t.token), setup_link_expires_at: iso(expires) };
  }

  /** A new link for a staff member (the old one stops working). */
  async newSetupLink(staffId: string, webBaseUrl: string) {
    const t = newRandomToken();
    const expires = await this.repo.issueSetupToken(staffId, t.hash);
    return { setup_link: setupLink(webBaseUrl, t.token), setup_link_expires_at: iso(expires) };
  }

  async dashboard() {
    await this.staff.require('company_owner', 'recruiter');
    const s = await this.dashboardRepo.summary();
    const jobs = await this.dashboardRepo.jobs();
    const marked = s.attended + s.no_show;
    const items = [
      { kind: 'new_applications', count: s.new_applications, link: '/company/applications?status=submitted' },
      { kind: 'interviews_to_mark', count: s.interviews_to_mark, link: '/company/interviews' },
      { kind: 'hide_events_to_answer', count: s.hide_events_to_answer, link: '/company/job-hide-events' },
      { kind: 'jobs_expiring_soon', count: s.jobs_expiring_soon, link: '/company/jobs' },
    ];
    return {
      time_to_qualified_shortlist_days: s.time_to_qualified_shortlist_days,
      baseline_time_to_shortlist_days: s.baseline_time_to_shortlist_days,
      hr_hours_saved: null, // needs measured HR time per CV, which the pilot does not record yet
      interview_attendance_pct: marked === 0 ? null : Math.round((s.attended / marked) * 1000) / 10,
      retention_90d: s.outcomes === 0 ? null : { retained: s.retained, total: s.outcomes },
      action_items: items.filter((i) => i.count > 0),
      jobs,
    };
  }
}
