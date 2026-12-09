import type { Tx } from '../../db/session.js';
import { StaffAccess } from '../../shared/staff-access.js';
import { PrivacyRepository, type AppealRow, type DeletionRow } from './privacy.repository.js';
import type { AppealInput, AppealResolution } from './privacy.schemas.js';

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

/** The spec's Appeal. Optional ids are left out when empty (the spec types them as strings). */
function presentAppeal(r: AppealRow, forStaff: boolean) {
  const out: Record<string, unknown> = {
    id: r.id,
    kind: r.kind,
    body: r.body,
    status: r.status,
    due_at: iso(r.due_at),
    resolution_note: r.resolution_note,
    resolved_at: iso(r.resolved_at),
    created_at: iso(r.created_at),
    overdue: r.overdue,
  };
  if (r.application_id) out.application_id = r.application_id;
  if (r.target_fact_id) out.target_fact_id = r.target_fact_id;
  if (r.proposed_value) out.proposed_value = r.proposed_value;
  if (forStaff) out.company_id = r.company_id;
  return out;
}

const presentDeletion = (r: DeletionRow) => ({
  id: r.id,
  candidate_id: r.candidate_id,
  status: r.status,
  due_at: iso(r.due_at),
  created_at: iso(r.created_at),
  done_at: iso(r.done_at),
  overdue: r.overdue,
});

/** Appeals and privacy rights (docs/phase-3/BATCH-10-PRIVACY-AND-ADMIN.md). The rules are in migration 026. */
export class PrivacyService {
  constructor(
    private readonly repo: PrivacyRepository,
    private readonly staff: StaffAccess,
  ) {}

  static for(tx: Tx): PrivacyService {
    return new PrivacyService(new PrivacyRepository(tx), new StaffAccess(tx));
  }

  // ----- the candidate -----
  async createAppeal(i: AppealInput) {
    const id = await this.repo.createAppeal(i);
    return presentAppeal(await this.repo.appeal(id), false);
  }

  async myAppeals() {
    return (await this.repo.myAppeals()).map((r) => presentAppeal(r, false));
  }

  async dataAccess() {
    return (await this.repo.dataAccess()).map((r) => ({ at: iso(r.at), company_name: r.company_name, action: r.action }));
  }

  dataExport() {
    return this.repo.dataExport();
  }

  async requestDeletion() {
    const d = await this.repo.deletion(await this.repo.requestDeletion());
    return { id: d.id, status: d.status, due_at: iso(d.due_at) };
  }

  // ----- the company -----
  async companyAppeals() {
    await this.staff.require('company_owner', 'recruiter');
    return (await this.repo.companyAppeals()).map((r) => presentAppeal(r, true));
  }

  // ----- the company or an admin (the database decides which appeals each may answer) -----
  async resolveAppeal(id: string, r: AppealResolution, asAdmin: boolean) {
    if (!asAdmin) await this.staff.require('company_owner', 'recruiter');
    await this.repo.resolveAppeal(id, r);
    return presentAppeal(await this.repo.appeal(id), true);
  }

  // ----- an admin -----
  async adminAppeals(overdueOnly: boolean) {
    return (await this.repo.adminAppeals(overdueOnly)).map((r) => presentAppeal(r, true));
  }

  async deletions() {
    return (await this.repo.deletions()).map(presentDeletion);
  }

  executeDeletion(id: string) {
    return this.repo.executeDeletion(id);
  }
}
