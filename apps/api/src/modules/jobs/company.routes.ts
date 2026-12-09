import { withSession } from '../../db/session.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { CompanyJobService } from './job.service.js';
import { CompanyJobsQuery, JobInput } from './schemas.js';

/** /v1/company/jobs: staff of the company in the token. */
export function registerCompanyJobRoutes(app: Router, { db, webBaseUrl }: ModuleDeps): void {
  app.get('/company/jobs/:id/share-links', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => CompanyJobService.for(tx).shareLinks(id, webBaseUrl)));
  });

  app.get('/company/jobs', async (c) => {
    const claims = requireActor(c, 'staff');
    const q = readQuery(c, CompanyJobsQuery);
    return c.json(await withSession(db, claims, (tx) => CompanyJobService.for(tx).list(q.status ?? null)));
  });

  app.get('/company/jobs/:id', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => CompanyJobService.for(tx).get(id)));
  });

  app.post('/company/jobs', async (c) => {
    const claims = requireActor(c, 'staff');
    const input = await readBody(c, JobInput);
    return c.json(await withSession(db, claims, (tx) => CompanyJobService.for(tx).create(input)), 201);
  });

  app.patch('/company/jobs/:id', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const input = await readBody(c, JobInput);
    return c.json(await withSession(db, claims, (tx) => CompanyJobService.for(tx).update(id, input)));
  });

  app.post('/company/jobs/:id/submit-for-review', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => CompanyJobService.for(tx).submitForReview(id)));
  });

  app.post('/company/jobs/:id/close', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => CompanyJobService.for(tx).close(id)));
  });
}
