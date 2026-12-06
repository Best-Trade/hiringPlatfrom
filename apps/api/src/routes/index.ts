import { withSession, type Db } from '../db/session.js';
import { forbidden, unauthorized } from '../errors.js';
import type { Claims } from '../auth/jwt.js';
import type { Ctx, Router } from '../types.js';
import { registerPublicJobRoutes } from './public-jobs.js';

/** The verified token claims. Only routes behind the auth middleware may call this. */
export function claimsOf(c: Ctx): Claims {
  const claims = c.get('claims');
  if (!claims) throw unauthorized();
  return claims;
}

export function registerRoutes(app: Router, db: Db): void {
  registerPublicJobRoutes(app, db);

  // مسار عام: الباقات
  app.get('/plans', async (c) =>
    c.json(
      await withSession(db, null, async (tx) =>
        (await tx.query('SELECT code, name_ar, price_egp::float8 AS price_egp, max_open_jobs, max_team_members, monthly_applicants_limit, monthly_sms_limit, talent_pool_enabled, voice_interview_enabled, post_hire_enabled, export_enabled, support_level FROM app.plans WHERE active ORDER BY sort_order')).rows),
    ));

  // المرشح: حصتي الأسبوعية
  app.get('/me/application-quota', async (c) => {
    const claims = claimsOf(c);
    if (claims.actor_kind !== 'candidate') throw forbidden();
    return c.json(await withSession(db, claims, async (tx) =>
      (await tx.query('SELECT used, weekly_limit, resets_at FROM app.my_application_quota()')).rows[0] ?? { used: 0, weekly_limit: 0, resets_at: null }));
  });

  // صاحب الشركة: اشتراكي. الشركة من التوكن بس، والدور من الداتابيز
  app.get('/employer/subscription', async (c) => {
    const claims = claimsOf(c);
    if (claims.actor_kind !== 'staff') throw forbidden();
    return c.json(await withSession(db, claims, async (tx) => {
      const role = (await tx.query<{ r: string | null }>('SELECT app.current_staff_role() AS r')).rows[0]?.r;
      if (role !== 'company_owner') throw forbidden();
      const row = (
        await tx.query<{ status: string } & Record<string, unknown>>(
          `SELECT p.code, p.name_ar, p.price_egp::float8 AS price_egp, p.max_open_jobs, p.max_team_members, p.monthly_applicants_limit,
                  p.monthly_sms_limit, p.talent_pool_enabled, p.voice_interview_enabled, p.post_hire_enabled, p.export_enabled, p.support_level,
                  app.effective_subscription_status(s.company_id) AS status,
                  s.founding_partner, s.current_period_end, s.cancelled_at, s.payment_method
           FROM app.company_subscriptions s JOIN app.plans p ON p.code = s.plan_code`,
        )
      ).rows[0];
      if (!row) throw forbidden();
      // The shape the spec calls Subscription: the plan and its limits nested, then the live status of the subscription.
      const { status, founding_partner, current_period_end, cancelled_at, payment_method, ...plan } = row;
      return { plan, status, founding_partner, current_period_end, cancelled_at, payment_method };
    }));
  });
}
