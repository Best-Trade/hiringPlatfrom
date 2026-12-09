import type { Tx } from '../../db/session.js';
import { encodeCursor, decodeCursor } from '../../shared/cursor.js';
import { StaffAccess } from '../../shared/staff-access.js';
import { fail } from '../../http/errors/index.js';
import { CompanyApplicationRepository } from './company-application.repository.js';
import { presentApplicant, presentDetail, presentShortlistEntry } from './company.presenter.js';
import type { ApplicantsQuery, BulkStageInput, DecisionInput, StageInput } from './schemas.js';

/**
 * The company reads its applicants and moves them (docs/phase-3/BATCH-3-APPLICANTS.md). A person always decides (G5/T5):
 * nothing here changes a stage by itself, and matching, when it exists, will only rank.
 */
const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export class CompanyApplicationService {
  constructor(
    private readonly repo: CompanyApplicationRepository,
    private readonly staff: StaffAccess,
  ) {}

  static for(tx: Tx): CompanyApplicationService {
    return new CompanyApplicationService(new CompanyApplicationRepository(tx), new StaffAccess(tx));
  }

  async list(jobId: string, q: ApplicantsQuery) {
    await this.staff.require('company_owner', 'recruiter', 'dept_manager');
    if (!(await this.repo.jobVisible(jobId))) throw fail('not_found');
    const cur = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.repo.applicants({
      jobId,
      status: q.status ?? null,
      view: q.view,
      sort: q.sort,
      cursorTs: cur?.ts ?? null,
      cursorId: cur?.id ?? null,
      limit: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map(presentApplicant),
      next_cursor: rows.length > q.limit && last ? encodeCursor(last.sort_ts, last.application_id) : null,
    };
  }

  async shortlist(jobId: string) {
    await this.staff.require('company_owner', 'recruiter', 'dept_manager');
    if (!(await this.repo.jobVisible(jobId))) throw fail('not_found');
    const rows = await this.repo.shortlist(jobId);
    const checks = await this.repo.checks(rows.map((r) => r.application_id));
    return rows.map((r) =>
      presentShortlistEntry(
        r,
        checks.filter((c) => c.application_id === r.application_id),
      ),
    );
  }

  async detail(id: string) {
    await this.staff.require('company_owner', 'recruiter', 'dept_manager');
    await this.repo.recordView(id); // also the visibility check: another company's or an unassigned job's application is not found
    const row = await this.repo.detail(id);
    if (!row) throw fail('not_found');
    const [checks, answers, history, facts] = [
      await this.repo.checks([id]),
      await this.repo.answers(id),
      await this.repo.history(id),
      await this.repo.facts(id),
    ];
    return presentDetail(row, { checks, answers, history, facts });
  }

  async changeStage(id: string, input: StageInput) {
    await this.staff.require('company_owner', 'recruiter');
    const status = await this.repo.changeStage(id, input.to_status, input.reason_code ?? null, input.note ?? null);
    return { application_id: id, status };
  }

  /** The final decision, once. Hiring schedules the 90-day check (start date + 90, internal measurement only). */
  async recordDecision(id: string, input: DecisionInput) {
    await this.staff.require('company_owner', 'recruiter');
    const decisionId = await this.repo.recordDecision(
      id,
      input.decision,
      input.reason_code ?? null,
      input.start_date ?? null,
      input.targets_agreed ?? null,
    );
    return {
      decision_id: decisionId,
      application_id: id,
      status: input.decision,
      outcome_check_due: input.decision === 'hired' ? addDays(input.start_date!, 90) : null,
    };
  }

  /** One move for many applications; each one stands alone, and the batch can be undone for 30 seconds. */
  async bulkChangeStage(input: BulkStageInput) {
    await this.staff.require('company_owner', 'recruiter');
    const r = await this.repo.bulkChangeStage(input.application_ids, input.to_status, input.reason_code ?? null, input.note ?? null);
    return {
      undo_token: r.operation_id,
      to_status: r.to_status,
      moved: r.moved,
      undo_expires_at: new Date(r.undo_expires_at).toISOString(),
      results: r.results.map((x) => ({ application_id: x.application_id, outcome: x.outcome, reason: x.reason ?? null })),
    };
  }

  async undoBulkStage(operationId: string) {
    await this.staff.require('company_owner', 'recruiter');
    const r = await this.repo.undoBulkStage(operationId);
    return { undo_token: r.operation_id, restored: r.restored, results: r.results };
  }

  async unlockContact(id: string) {
    await this.staff.require('company_owner', 'recruiter');
    return this.repo.unlockContact(id);
  }

  async rejectionReasons() {
    await this.staff.require('company_owner', 'recruiter', 'dept_manager');
    return this.repo.rejectionReasons();
  }
}
