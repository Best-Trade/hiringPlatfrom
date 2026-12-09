import { shareLinks } from './job-posting.js';
import type { Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { StaffAccess } from '../../shared/staff-access.js';
import { AuditLog } from '../platform/index.js';
import { AdminJobRepository } from './admin-job.repository.js';
import { childrenKey, contentKey, presentJob, presentReviewItem, submittedCount, type Job } from './job.presenter.js';
import { JobRepository } from './job.repository.js';
import { EDITABLE_STATUSES, type JobInput, type JobStatus, type ReviewBody } from './schemas.js';

const SLUG_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A stable link for the job: never derived from the title, so it never changes when the title does. */
export function newSlug(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return 'j-' + Array.from(bytes, (b) => SLUG_ALPHABET[b % SLUG_ALPHABET.length]).join('');
}

/**
 * The company's own jobs (docs/phase-3/BATCH-1-JOBS.md). The company always comes from the session; row-level security keeps
 * every query inside it. Status follows migration 018: the company writes drafts and sends them to review, an admin publishes,
 * and app.close_job closes. Writing needs the owner or recruiter role.
 */
export class CompanyJobService {
  constructor(
    private readonly jobs: JobRepository,
    private readonly staff: StaffAccess,
    private readonly audit: AuditLog,
  ) {}

  static for(tx: Tx): CompanyJobService {
    return new CompanyJobService(new JobRepository(tx), new StaffAccess(tx), new AuditLog(tx));
  }

  async list(status: JobStatus | null): Promise<Job[]> {
    return (await this.jobs.list(status)).map(presentJob);
  }

  async get(id: string): Promise<Job> {
    return presentJob(await this.jobs.get(id));
  }

  /** Share links exist only for a published job (a link to anything else would show a 404 or 410 page). */
  async shareLinks(id: string, webBaseUrl: string): Promise<Record<string, string>> {
    await this.requireWriter();
    const job = await this.jobs.get(id);
    if (job.status !== 'published') throw fail('job_not_open');
    return shareLinks(webBaseUrl, job.slug);
  }

  async create(input: JobInput): Promise<Job> {
    await this.requireWriter();
    const id = await this.jobs.insert(input, newSlug());
    await this.jobs.replaceChildren(id, input);
    await this.audit.staffAction('job.create', 'job', id);
    return this.get(id);
  }

  async update(id: string, input: JobInput): Promise<Job> {
    await this.requireWriter();
    const { status } = await this.jobs.lockForUpdate(id);
    if (!EDITABLE_STATUSES.includes(status)) throw fail('job_not_editable');
    const before = await this.get(id);
    const childrenChanged = childrenKey(before) !== childrenKey(input);
    // Candidates already answered these questions and were checked against these requirements: that record is kept.
    if (childrenChanged && submittedCount(before) > 0) throw fail('job_requirements_locked');
    await this.jobs.update(id, input);
    if (childrenChanged) await this.jobs.replaceChildren(id, input);
    let after = await this.get(id);
    const changed = contentKey(before) !== contentKey(after);
    // A live job whose content changed is checked again by an admin before candidates see it (OpenAPI updateJob).
    if (changed && (status === 'published' || status === 'paused')) {
      await this.jobs.sendToReview(id);
      after = await this.get(id);
    }
    if (changed) await this.audit.staffAction('job.update', 'job', id, { status: after.status });
    return after;
  }

  async submitForReview(id: string): Promise<Job> {
    await this.requireWriter();
    const j = await this.jobs.lockForUpdate(id);
    if (j.status !== 'draft') throw fail('job_not_draft');
    if (j.salary_at_interview) throw fail('salary_exception_required');
    await this.jobs.sendToReview(id);
    await this.audit.staffAction('job.submit', 'job', id);
    return this.get(id);
  }

  async close(id: string): Promise<Job & { applications_answered: number }> {
    await this.requireWriter();
    const answered = await this.jobs.close(id);
    return { ...(await this.get(id)), applications_answered: answered };
  }

  private requireWriter(): Promise<void> {
    return this.staff.require('company_owner', 'recruiter');
  }
}

/** The admin's review queue and decision. withSession refuses an admin who is no longer active; app.review_job checks again. */
export class JobReviewService {
  constructor(private readonly jobs: AdminJobRepository) {}

  static for(tx: Tx): JobReviewService {
    return new JobReviewService(new AdminJobRepository(tx));
  }

  async queue() {
    return (await this.jobs.reviewQueue()).map(presentReviewItem);
  }

  async review(id: string, body: ReviewBody) {
    if (body.decision === 'return_to_company' && !body.reason_code) throw fail('reason_required');
    await this.jobs.review(id, body.decision, body.reason_code ?? null, body.note ?? null);
    return this.jobs.statusOf(id);
  }
}
