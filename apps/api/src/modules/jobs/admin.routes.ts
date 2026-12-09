import { withSession } from '../../db/session.js';
import { idParam, readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { JobReviewService } from './job.service.js';
import { ReviewBody } from './schemas.js';

/** /v1/admin/jobs: the job review queue (docs/phase-3/BATCH-1-JOBS.md). */
export function registerAdminJobRoutes(app: Router, { db }: ModuleDeps): void {
  app.get('/admin/jobs/review-queue', async (c) => {
    const claims = requireActor(c, 'admin');
    return c.json(await withSession(db, claims, (tx) => JobReviewService.for(tx).queue()));
  });

  app.post('/admin/jobs/:id/review', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const body = await readBody(c, ReviewBody);
    return c.json(await withSession(db, claims, (tx) => JobReviewService.for(tx).review(id, body)));
  });
}
