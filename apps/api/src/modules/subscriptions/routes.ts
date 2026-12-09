import { withSession } from '../../db/session.js';
import { forbidden } from '../../http/errors/index.js';
import { requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { StaffAccess } from '../../shared/staff-access.js';
import { PlanRepository } from './plan.repository.js';

export function registerSubscriptionRoutes(app: Router, { db }: ModuleDeps): void {
  // Public: the plans on offer.
  app.get('/plans', async (c) => c.json(await withSession(db, null, (tx) => new PlanRepository(tx).activePlans())));

  // The company owner's own subscription. The company comes from the token only; the role from the database.
  app.get('/employer/subscription', async (c) => {
    const claims = requireActor(c, 'staff');
    return c.json(
      await withSession(db, claims, async (tx) => {
        await new StaffAccess(tx).require('company_owner');
        const row = await new PlanRepository(tx).currentSubscription();
        if (!row) throw forbidden();
        // The spec's Subscription: the plan and its limits nested, then the live status of the subscription.
        const { status, founding_partner, current_period_end, cancelled_at, payment_method, ...plan } = row;
        return { plan, status, founding_partner, current_period_end, cancelled_at, payment_method };
      }),
    );
  });
}
