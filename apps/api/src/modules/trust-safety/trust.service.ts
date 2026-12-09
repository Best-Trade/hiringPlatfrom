import type { Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { AdminReportRow, HideEventRow, MyReportRow } from './trust.repository.js';
import { TrustRepository } from './trust.repository.js';
import type {
  CandidateReportInput,
  HideDecisionInput,
  HideResponseInput,
  ReportDecisionInput,
  ReportInput,
  ReportsQuery,
  VerificationCallInput,
  VerificationDecisionInput,
} from './schemas.js';

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());
const opt = (s: string | undefined): string | null => s?.trim() || null;

const presentMyReport = (r: MyReportRow) => ({
  id: r.id,
  target_kind: r.target_kind,
  reason_code: r.reason_code,
  status: r.decision ? 'decided' : 'open',
  decision: r.decision,
  created_at: iso(r.created_at),
  decided_at: iso(r.decided_at),
});

const presentAdminReport = (r: AdminReportRow) => ({
  ...presentMyReport(r),
  priority: r.priority,
  from_kind: r.from_kind,
  company_id: r.company_id,
  job_id: r.job_id,
  target_candidate_id: r.target_candidate_id,
  body: r.body,
  escalated_at: iso(r.escalated_at),
  overdue: r.overdue,
});

const presentHideEvent = (r: HideEventRow) => ({
  id: r.id,
  job_id: r.job_id,
  reason_code: r.reason_code,
  report_count: r.report_count,
  created_at: iso(r.created_at),
  response_due_at: iso(r.response_due_at),
  company_response: r.company_response,
  responded_at: iso(r.responded_at),
  decision: r.decision,
  decided_at: iso(r.decided_at),
});

/** Trust and safety (docs/phase-3/BATCH-6-TRUST-AND-SUBSCRIPTIONS.md). The rules are in migration 004; this picks roles and shapes. */
export class TrustService {
  constructor(
    private readonly repo: TrustRepository,
    private readonly staff: StaffAccess,
  ) {}

  static for(tx: Tx): TrustService {
    return new TrustService(new TrustRepository(tx), new StaffAccess(tx));
  }

  // ----- reports -----
  async reportJob(jobId: string, input: ReportInput) {
    return { id: await this.repo.reportJob(jobId, input.reason_code, opt(input.body), opt(input.evidence_key)) };
  }

  async reportCompany(companyId: string, input: ReportInput) {
    return { id: await this.repo.reportCompany(companyId, input.reason_code, opt(input.body), opt(input.evidence_key)) };
  }

  async reportCandidate(candidateId: string, input: CandidateReportInput) {
    await this.staff.require('company_owner', 'recruiter');
    return { id: await this.repo.reportCandidate(candidateId, input.reason_code, opt(input.body)) };
  }

  async myReports() {
    return (await this.repo.myReports()).map(presentMyReport);
  }

  async adminReports(q: ReportsQuery) {
    return (await this.repo.adminReports(q.status ?? null, q.priority ?? null)).map(presentAdminReport);
  }

  decideReport(id: string, input: ReportDecisionInput): Promise<void> {
    return this.repo.decideReport(id, input.decision, input.resolution);
  }

  // ----- job hiding -----
  async myHideEvents() {
    await this.staff.require('company_owner', 'recruiter');
    return (await this.repo.myHideEvents()).map(presentHideEvent);
  }

  async respondToHide(id: string, input: HideResponseInput): Promise<void> {
    await this.staff.require('company_owner', 'recruiter');
    await this.repo.respondToHide(id, input.response);
  }

  decideHide(id: string, input: HideDecisionInput): Promise<void> {
    return this.repo.decideHide(id, input.decision, input.reason);
  }

  // ----- company verification -----
  async myVerification() {
    await this.staff.require('company_owner');
    const state = await this.repo.verificationState();
    if (!state) throw fail('company_not_found');
    const docs = await this.repo.verificationDocuments();
    return {
      verification: state.verification,
      expires_at: iso(state.expires_at),
      documents: docs.map((d) => ({
        doc_type: d.doc_type,
        status: d.status,
        reason_code: d.reason_code,
        note: d.note,
        uploaded_at: iso(d.created_at),
      })),
    };
  }

  async requestVerification(): Promise<void> {
    await this.staff.require('company_owner');
    await this.repo.requestVerification();
  }

  async recordVerificationCall(companyId: string, input: VerificationCallInput) {
    if (!(await this.repo.companyExists(companyId))) throw fail('company_not_found');
    return { id: await this.repo.recordVerificationCall(companyId, input.result, input.phone_called, opt(input.note)) };
  }

  decideVerification(companyId: string, input: VerificationDecisionInput): Promise<void> {
    return this.repo.decideVerification(companyId, input.decision, input.reason_code ?? null, opt(input.note));
  }
}
