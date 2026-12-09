import { withSession } from '../../db/session.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { AdminAppealsQuery, AppealInput, AppealResolution } from './privacy.schemas.js';
import { PrivacyService } from './privacy.service.js';

/** Appeals and privacy rights: the candidate's own, the company's answers, and the platform's (admins). */
export function registerPrivacyRoutes(app: Router, { db }: ModuleDeps): void {
  app.get('/me/data-access', async (c) => {
    const claims = requireActor(c, 'candidate');
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).dataAccess()));
  });

  app.post('/me/data-export', async (c) => {
    const claims = requireActor(c, 'candidate');
    c.header('content-disposition', 'attachment; filename="my-data.json"');
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).dataExport()));
  });

  app.post('/me/deletion-request', async (c) => {
    const claims = requireActor(c, 'candidate');
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).requestDeletion()), 202);
  });

  app.get('/me/appeals', async (c) => {
    const claims = requireActor(c, 'candidate');
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).myAppeals()));
  });

  app.post('/me/appeals', async (c) => {
    const claims = requireActor(c, 'candidate');
    const body = await readBody(c, AppealInput);
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).createAppeal(body)), 201);
  });

  app.get('/company/appeals', async (c) => {
    const claims = requireActor(c, 'staff');
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).companyAppeals()));
  });

  app.post('/company/appeals/:id/resolve', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const body = await readBody(c, AppealResolution);
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).resolveAppeal(id, body, false)));
  });

  app.get('/admin/appeals', async (c) => {
    const claims = requireActor(c, 'admin');
    const q = readQuery(c, AdminAppealsQuery);
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).adminAppeals(q.overdue === 'true')));
  });

  app.post('/admin/appeals/:id/resolve', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const body = await readBody(c, AppealResolution);
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).resolveAppeal(id, body, true)));
  });

  app.get('/admin/deletion-requests', async (c) => {
    const claims = requireActor(c, 'admin');
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).deletions()));
  });

  app.post('/admin/deletion-requests/:id/execute', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => PrivacyService.for(tx).executeDeletion(id)));
  });
}
