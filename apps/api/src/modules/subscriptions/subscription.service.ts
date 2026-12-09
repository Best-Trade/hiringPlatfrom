import type { Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { ManualPaymentInput, TrialInput } from './schemas.js';
import { SubscriptionRepository } from './subscription.repository.js';

/** Manual subscriptions (docs/phase-3/BATCH-6-TRUST-AND-SUBSCRIPTIONS.md): no payment gateway yet, an admin records each payment. */
export class SubscriptionService {
  constructor(
    private readonly repo: SubscriptionRepository,
    private readonly staff: StaffAccess,
  ) {}

  static for(tx: Tx): SubscriptionService {
    return new SubscriptionService(new SubscriptionRepository(tx), new StaffAccess(tx));
  }

  async cancel(): Promise<void> {
    await this.staff.require('company_owner');
    await this.repo.cancel();
  }

  async startTrial(companyId: string, input: TrialInput): Promise<void> {
    if (!(await this.repo.companyExists(companyId))) throw fail('company_not_found');
    await this.repo.startTrial(companyId, input.plan, input.days ?? null, input.founding_partner);
  }

  async recordManualPayment(companyId: string, input: ManualPaymentInput) {
    if (!(await this.repo.companyExists(companyId))) throw fail('company_not_found');
    const r = await this.repo.recordManualPayment(companyId, input.plan, input.amount_egp, input.provider_ref, input.days);
    return { payment_id: r.payment_id, current_period_end: new Date(r.current_period_end).toISOString() };
  }
}
