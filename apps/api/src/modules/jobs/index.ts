import type { ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { registerAdminJobRoutes } from './admin.routes.js';
import { registerCompanyJobRoutes } from './company.routes.js';
import { registerPublicJobRoutes } from './public.routes.js';

export { CompanyJobService, JobReviewService } from './job.service.js';
export { JobInput } from './schemas.js';

export function registerJobRoutes(app: Router, deps: ModuleDeps): void {
  registerPublicJobRoutes(app, deps);
  registerCompanyJobRoutes(app, deps);
  registerAdminJobRoutes(app, deps);
}
