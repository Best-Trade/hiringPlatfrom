import { withSession } from '../../db/session.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { OrganizationService } from './organization.service.js';
import { CompanyInput, LeadInput, LeadsQuery } from './schemas.js';

/** Company leads and creation, staff setup links, and the company dashboard. */
export function registerOrganizationRoutes(app: Router, { db, webBaseUrl }: ModuleDeps): void {
  // Public: anyone. The same phone within a day is one lead (the database decides), so a retry is harmless.
  app.post('/public/company-leads', async (c) => {
    const input = await readBody(c, LeadInput);
    await withSession(db, null, (tx) => OrganizationService.for(tx).createLead(input));
    return c.body(null, 202);
  });

  app.get('/admin/company-leads', async (c) => {
    const claims = requireActor(c, 'admin');
    const q = readQuery(c, LeadsQuery);
    return c.json(await withSession(db, claims, (tx) => OrganizationService.for(tx).leads(q.status ?? null)));
  });

  app.post('/admin/companies', async (c) => {
    const claims = requireActor(c, 'admin');
    const input = await readBody(c, CompanyInput);
    return c.json(await withSession(db, claims, (tx) => OrganizationService.for(tx).createCompany(input, webBaseUrl)), 201);
  });

  app.post('/admin/staff/:id/setup-link', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => OrganizationService.for(tx).newSetupLink(id, webBaseUrl)), 201);
  });

  app.get('/company/dashboard', async (c) => {
    const claims = requireActor(c, 'staff');
    return c.json(await withSession(db, claims, (tx) => OrganizationService.for(tx).dashboard()));
  });
}
