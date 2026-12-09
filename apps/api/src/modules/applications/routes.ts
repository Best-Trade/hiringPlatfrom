import type { Context } from 'hono';
import { isErrorCode } from '../../http/errors/catalog.js';
import { ERRORS, problem, problemFor } from '../../http/errors/index.js';
import { idParam, readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Ctx, Router } from '../../types.js';
import { ApplicationService, type ItemResult } from './application.service.js';
import { ApplyItem, BatchBody } from './schemas.js';

/** What a single application that was not created answers (A13). The batch route returns the same codes in `reason`. */
function notCreated(c: Context, r: ItemResult): Response {
  if (r.outcome === 'duplicate') return problemFor(c, 'already_applied');
  if (r.outcome === 'job_closed') return problemFor(c, 'job_not_open');
  if (r.outcome === 'quota_exceeded') return problemFor(c, 'weekly_application_limit_reached');
  const code = r.reason ?? 'rejected';
  const extra = { problem_ids: r.problem_ids ?? [] };
  // Always 422 here, whatever status the same code has elsewhere: the application was refused, not the request.
  return problem(c, 422, code, ERRORS[isErrorCode(code) ? code : 'rejected'].message_ar, extra);
}

/** /v1/me/applications and the apply form: the candidate in the token. */
export function registerApplicationRoutes(app: Router, { db, log }: ModuleDeps): void {
  const service = (c: Ctx) => new ApplicationService(db, requireActor(c, 'candidate'), log);

  app.get('/me/jobs/:id/apply-form', async (c) => {
    const s = service(c);
    return c.json(await s.applyForm(idParam(c)));
  });

  app.get('/me/applications', async (c) => c.json(await service(c).list()));

  app.post('/me/applications', async (c) => {
    const s = service(c);
    const { result, application } = await s.apply(await readBody(c, ApplyItem));
    if (application) return c.json(application, result.replayed ? 200 : 201);
    return notCreated(c, result);
  });

  app.post('/me/applications/batch', async (c) => {
    const s = service(c);
    return c.json(await s.applyBatch((await readBody(c, BatchBody)).items));
  });

  app.post('/me/applications/:id/withdraw', async (c) => {
    const s = service(c);
    return c.json(await s.withdraw(idParam(c)));
  });

  app.get('/me/application-quota', async (c) => c.json(await service(c).quota()));
}
