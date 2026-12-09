import { withSession } from '../../db/session.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import {
  CandidateReportInput,
  HideDecisionInput,
  HideResponseInput,
  ReportDecisionInput,
  ReportInput,
  ReportsQuery,
  VerificationCallInput,
  VerificationDecisionInput,
} from './schemas.js';
import { TrustService } from './trust.service.js';

/** Reports, job hiding and verification, for candidates, companies and admins. */
export function registerTrustRoutes(app: Router, { db }: ModuleDeps): void {
  // ----- a candidate reports (a verified phone is required, checked in the database) -----
  app.post('/public/jobs/:id/reports', async (c) => {
    const claims = requireActor(c, 'candidate');
    const id = idParam(c);
    const input = await readBody(c, ReportInput);
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).reportJob(id, input)), 201);
  });

  app.post('/public/companies/:id/reports', async (c) => {
    const claims = requireActor(c, 'candidate');
    const id = idParam(c);
    const input = await readBody(c, ReportInput);
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).reportCompany(id, input)), 201);
  });

  app.get('/me/reports', async (c) => {
    const claims = requireActor(c, 'candidate');
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).myReports()));
  });

  // ----- a company -----
  app.post('/employer/candidates/:id/reports', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const input = await readBody(c, CandidateReportInput);
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).reportCandidate(id, input)), 201);
  });

  app.get('/employer/job-hide-events', async (c) => {
    const claims = requireActor(c, 'staff');
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).myHideEvents()));
  });

  app.post('/employer/job-hide-events/:id/response', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const input = await readBody(c, HideResponseInput);
    await withSession(db, claims, (tx) => TrustService.for(tx).respondToHide(id, input));
    return c.body(null, 204);
  });

  app.get('/employer/verification', async (c) => {
    const claims = requireActor(c, 'staff');
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).myVerification()));
  });

  app.post('/employer/verification', async (c) => {
    const claims = requireActor(c, 'staff');
    await withSession(db, claims, (tx) => TrustService.for(tx).requestVerification());
    return c.body(null, 204);
  });

  // ----- an admin -----
  app.get('/admin/reports', async (c) => {
    const claims = requireActor(c, 'admin');
    const q = readQuery(c, ReportsQuery);
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).adminReports(q)));
  });

  app.post('/admin/reports/:id/decision', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const input = await readBody(c, ReportDecisionInput);
    await withSession(db, claims, (tx) => TrustService.for(tx).decideReport(id, input));
    return c.body(null, 204);
  });

  app.post('/admin/job-hide-events/:id/decision', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const input = await readBody(c, HideDecisionInput);
    await withSession(db, claims, (tx) => TrustService.for(tx).decideHide(id, input));
    return c.body(null, 204);
  });

  app.post('/admin/companies/:id/verification-calls', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const input = await readBody(c, VerificationCallInput);
    return c.json(await withSession(db, claims, (tx) => TrustService.for(tx).recordVerificationCall(id, input)), 201);
  });

  app.post('/admin/companies/:id/verification-decision', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const input = await readBody(c, VerificationDecisionInput);
    await withSession(db, claims, (tx) => TrustService.for(tx).decideVerification(id, input));
    return c.body(null, 204);
  });
}
