import type { ModuleDeps } from '../http/route-kit.js';
import type { Router } from '../types.js';
import { registerApplicationRoutes, registerCompanyApplicationRoutes } from './applications/index.js';
import { registerConsentRoutes, registerCvRoutes, registerPrivacyRoutes, registerProfileRoutes } from './candidates/index.js';
import { registerCompanyInterviewRoutes, registerInterviewLinkRoutes } from './interviews/index.js';
import { registerJobRoutes } from './jobs/index.js';
import { registerSubscriptionRoutes } from './subscriptions/index.js';
import { registerDocumentRoutes, registerTrustRoutes } from './trust-safety/index.js';
import { registerAdminRoutes, registerJobRunRoutes } from './platform/index.js';
import { registerOrganizationRoutes } from './organizations/index.js';
import { registerEmployeeDocumentRoutes, registerPostHireRoutes, registerProbationRoutes } from './post-hire/index.js';
import { registerInternshipRoutes, registerPlacementRoutes } from './internships/index.js';

export { registerAuthRoutes, type AuthDeps } from './identity/index.js';
export { MAX_DOCUMENT_BYTES } from './trust-safety/index.js';
export { registerHealthRoutes } from './platform/index.js';

/** Every /v1 business route. Each module mounts its own; nothing is defined here. */
export function registerModuleRoutes(app: Router, deps: ModuleDeps): void {
  registerJobRoutes(app, deps);
  registerApplicationRoutes(app, deps);
  registerCompanyApplicationRoutes(app, deps);
  registerConsentRoutes(app, deps);
  registerProfileRoutes(app, deps);
  registerCvRoutes(app, deps);
  registerPrivacyRoutes(app, deps);
  registerSubscriptionRoutes(app, deps);
  registerCompanyInterviewRoutes(app, deps);
  registerInterviewLinkRoutes(app, deps);
  registerTrustRoutes(app, deps);
  registerDocumentRoutes(app, deps);
  registerJobRunRoutes(app, deps);
  registerOrganizationRoutes(app, deps);
  registerPostHireRoutes(app, deps);
  registerProbationRoutes(app, deps);
  registerEmployeeDocumentRoutes(app, deps);
  registerInternshipRoutes(app, deps);
  registerPlacementRoutes(app, deps);
  registerAdminRoutes(app, deps);
}
