import { z } from 'zod';
import { withSession } from '../../db/session.js';
import { idParam, readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { Id } from '../../shared/schemas.js';
import type { Router } from '../../types.js';
import { ConsentService } from './consent.service.js';
import { CONSENT_PURPOSES } from './labels.js';

const ConsentBody = z.object({
  purpose: z.enum(CONSENT_PURPOSES),
  text_version: z.string().min(1).max(50),
  company_id: Id.optional(),
  job_id: Id.optional(),
});

/** /v1/me/consents: the candidate's own consents. */
export function registerConsentRoutes(app: Router, { db }: ModuleDeps): void {
  app.get('/me/consents', async (c) => {
    const claims = requireActor(c, 'candidate');
    return c.json(await withSession(db, claims, (tx) => ConsentService.for(tx).mine()));
  });

  app.post('/me/consents', async (c) => {
    const claims = requireActor(c, 'candidate');
    const body = await readBody(c, ConsentBody);
    return c.json(await withSession(db, claims, (tx) => ConsentService.for(tx).grant(body.purpose, body.text_version)), 201);
  });

  app.post('/me/consents/:id/withdraw', async (c) => {
    const claims = requireActor(c, 'candidate');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => ConsentService.for(tx).withdraw(id)));
  });
}
