import { withSession } from '../../db/session.js';
import { forbidden } from '../../http/errors/index.js';
import { idParam, readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { StaffAccess } from '../../shared/staff-access.js';
import { PlanRepository } from './plan.repository.js';
import { ManualPaymentInput, TrialInput } from './schemas.js';
import { SubscriptionService } from './subscription.service.js';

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

  // Stop renewing; the subscription keeps working until the end of the period.
  app.post('/employer/subscription/cancel', async (c) => {
    const claims = requireActor(c, 'staff');
    await withSession(db, claims, (tx) => SubscriptionService.for(tx).cancel());
    return c.body(null, 204);
  });

  // Admin: a trial (14 days, or 60 for a founding partner) and manual payments (Fawry / wallet, checked by a person).
  app.post('/admin/companies/:id/subscription/trial', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const input = await readBody(c, TrialInput);
    await withSession(db, claims, (tx) => SubscriptionService.for(tx).startTrial(id, input));
    return c.body(null, 204);
  });

  app.post('/admin/companies/:id/subscription/payments', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const input = await readBody(c, ManualPaymentInput);
    return c.json(await withSession(db, claims, (tx) => SubscriptionService.for(tx).recordManualPayment(id, input)));
  });
}
