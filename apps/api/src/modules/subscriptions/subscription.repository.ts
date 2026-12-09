import { BaseRepository } from '../../db/base-repository.js';

/** Writes go through the database functions of migration 004 (start_trial, activate_subscription, cancel_subscription). */
export class SubscriptionRepository extends BaseRepository {
  async companyExists(companyId: string): Promise<boolean> {
    return (await this.maybeOne('SELECT 1 FROM app.companies WHERE id = $1', [companyId])) !== null;
  }

  cancel(): Promise<void> {
    return this.exec('SELECT app.cancel_subscription()');
  }

  startTrial(companyId: string, plan: string, days: number | null, founding: boolean): Promise<void> {
    return this.exec('SELECT app.start_trial($1, $2, $3, $4)', [companyId, plan, days, founding]);
  }

  /** Idempotent on the payment reference: the same reference twice extends nothing (returns the first payment). */
  async recordManualPayment(companyId: string, plan: string, amount: number, ref: string, days: number) {
    const paymentId = await this.scalar<string>("SELECT app.activate_subscription($1, $2, 'manual', 'manual', $3, $4, $5) AS v", [
      companyId,
      plan,
      ref,
      amount,
      days,
    ]);
    // A second statement: rows the function wrote are not visible to the statement that called it.
    const end = await this.scalar<Date | string>('SELECT current_period_end AS v FROM app.company_subscriptions WHERE company_id = $1', [
      companyId,
    ]);
    return { payment_id: paymentId, current_period_end: end };
  }
}
