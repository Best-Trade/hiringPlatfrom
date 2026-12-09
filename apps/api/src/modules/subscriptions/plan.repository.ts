import { BaseRepository } from '../../db/base-repository.js';

export type PlanRow = Record<string, unknown>;
export type SubscriptionRow = PlanRow & {
  status: string;
  founding_partner: boolean;
  current_period_end: Date | string | null;
  cancelled_at: Date | string | null;
  payment_method: string | null;
};

export class PlanRepository extends BaseRepository {
  activePlans(): Promise<PlanRow[]> {
    return this.many<PlanRow>(
      `SELECT code, name_ar, price_egp::float8 AS price_egp, max_open_jobs, max_team_members, monthly_applicants_limit,
              monthly_sms_limit, talent_pool_enabled, voice_interview_enabled, post_hire_enabled, export_enabled, support_level
         FROM app.plans WHERE active ORDER BY sort_order`,
    );
  }

  /** The subscription of the company in the session (row-level security picks it), with its plan. */
  currentSubscription(): Promise<SubscriptionRow | null> {
    return this.maybeOne<SubscriptionRow>(
      `SELECT p.code, p.name_ar, p.price_egp::float8 AS price_egp, p.max_open_jobs, p.max_team_members, p.monthly_applicants_limit,
              p.monthly_sms_limit, p.talent_pool_enabled, p.voice_interview_enabled, p.post_hire_enabled, p.export_enabled, p.support_level,
              app.effective_subscription_status(s.company_id) AS status,
              s.founding_partner, s.current_period_end, s.cancelled_at, s.payment_method
         FROM app.company_subscriptions s JOIN app.plans p ON p.code = s.plan_code`,
    );
  }
}
