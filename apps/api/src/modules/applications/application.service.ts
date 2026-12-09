import type { Claims } from '../../auth/jwt.js';
import { withSession, type Db } from '../../db/session.js';
import { fail, HttpError } from '../../http/errors/index.js';
import type { Logger } from '../../types.js';
import { ApplicationRepository, type ApplyOutcome, type Quota } from './application.repository.js';
import { presentMyApplication, type MyApplication } from './presenter.js';
import type { ApplyItem } from './schemas.js';

export interface ItemResult {
  job_id: string;
  idempotency_key: string;
  outcome: string;
  application_id: string | null;
  replayed: boolean;
  reason: string | null;
  problem_ids?: string[];
}

function toItemResult(item: ApplyItem, r: ApplyOutcome): ItemResult {
  const out: ItemResult = {
    job_id: item.job_id,
    idempotency_key: item.idempotency_key,
    outcome: r.outcome,
    application_id: r.application_id,
    replayed: r.replayed,
    reason: r.reason,
  };
  if (r.problem_ids) out.problem_ids = r.problem_ids;
  return out;
}

/**
 * A candidate applies to one job or up to 5 at once (C9, DR-15), reads and withdraws their applications
 * (docs/phase-3/BATCH-2-APPLY.md). Built per request for one candidate; each method opens the transactions it needs.
 */
export class ApplicationService {
  constructor(
    private readonly db: Db,
    private readonly claims: Claims,
    private readonly log: Logger,
  ) {}

  private run<T>(fn: (repo: ApplicationRepository) => Promise<T>): Promise<T> {
    return withSession(this.db, this.claims, (tx) => fn(new ApplicationRepository(tx)));
  }

  applyForm(jobId: string): Promise<unknown> {
    return this.run((r) => r.applyForm(jobId));
  }

  list(): Promise<MyApplication[]> {
    return this.run(async (r) => (await r.mine()).map(presentMyApplication));
  }

  /** One application. The created application is read in the same transaction. */
  apply(item: ApplyItem): Promise<{ result: ItemResult; application: MyApplication | null }> {
    return this.run(async (r) => {
      const result = toItemResult(item, await r.apply(item));
      const created = result.outcome === 'created' && result.application_id;
      return { result, application: created ? await this.readOne(r, result.application_id!) : null };
    });
  }

  /**
   * One transaction per item, in request order: a bad item never rolls back the others (MA-4), and the quota is taken in
   * order (MA-6). Answers 200 with a result per item and the quota after the batch.
   */
  async applyBatch(items: ApplyItem[]): Promise<{ results: ItemResult[]; quota: Quota }> {
    const results: ItemResult[] = [];
    for (const item of items) {
      try {
        results.push(await this.run(async (r) => toItemResult(item, await r.apply(item))));
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) throw e; // the session itself is gone: nothing more for anyone
        const reused = e instanceof Error && e.message.startsWith('idempotency_key_reused');
        if (!reused) this.log.error('apply_item_failed', { error: e instanceof Error ? e.name : 'unknown' });
        results.push({
          job_id: item.job_id,
          idempotency_key: item.idempotency_key,
          outcome: 'rejected',
          application_id: null,
          replayed: false,
          reason: reused ? 'idempotency_key_reused' : 'internal_error',
        });
      }
    }
    return { results, quota: await this.quota() };
  }

  withdraw(id: string): Promise<MyApplication> {
    return this.run(async (r) => {
      await r.withdraw(id);
      return this.readOne(r, id);
    });
  }

  quota(): Promise<Quota> {
    return this.run((r) => r.quota());
  }

  private async readOne(r: ApplicationRepository, id: string): Promise<MyApplication> {
    const row = (await r.mine(id))[0];
    if (!row) throw fail('not_found');
    return presentMyApplication(row);
  }
}
