import { withSession, type Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { StaffAccess, type StaffRole } from '../../shared/staff-access.js';
import type { Ctx, Router } from '../../types.js';
import { AuditLog } from '../platform/index.js';
import { InternshipRepository, type InternshipRow } from './repository.js';
import { InternshipInput, LearningPlan, ProgramInput, PublicQuery, PublishInput } from './schemas.js';

const HIRING: StaffRole[] = ['company_owner', 'recruiter'];
const ANY: StaffRole[] = ['company_owner', 'recruiter', 'dept_manager'];

/** Internship setup and publishing, the public list, and programs (specs/openapi/openapi-internships.yaml). */
export function registerInternshipRoutes(app: Router, { db }: ModuleDeps): void {
  const asStaff = <T>(c: Ctx, roles: StaffRole[], work: (repo: InternshipRepository, tx: Tx) => Promise<T>) => {
    const claims = requireActor(c, 'staff');
    return withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require(...roles);
      return work(new InternshipRepository(tx), tx);
    });
  };
  const view = async (repo: InternshipRepository, row: InternshipRow) => ({
    ...row,
    published_at: row.published_at === null ? null : new Date(row.published_at).toISOString(),
    learning_plan: await repo.plan(row.id),
  });

  app.get('/employer/internships', async (c) =>
    c.json(
      await asStaff(c, ANY, async (repo) => {
        const out = [];
        for (const row of await repo.list()) out.push(await view(repo, row));
        return out;
      }),
    ),
  );

  app.post('/employer/internships', async (c) => {
    const input = await readBody(c, InternshipInput);
    return c.json(await asStaff(c, HIRING, async (repo) => view(repo, await repo.create(input))), 201);
  });

  app.patch('/employer/internships/:id', async (c) => {
    const id = idParam(c);
    const input = await readBody(c, InternshipInput);
    return c.json(
      await asStaff(c, HIRING, async (repo) => {
        await repo.one_(id); // 404 before 409
        return view(repo, await repo.update(id, input));
      }),
    );
  });

  app.put('/employer/internships/:id/learning-plan', async (c) => {
    const id = idParam(c);
    const plan = await readBody(c, LearningPlan);
    const saved = await asStaff(c, HIRING, async (repo) => {
      const row = await repo.one_(id);
      if (row.status !== 'draft') throw fail('internship_not_editable');
      await repo.replacePlan(id, plan);
      return repo.plan(id);
    });
    return c.json(saved);
  });

  app.post('/employer/internships/:id/publish', async (c) => {
    const id = idParam(c);
    await readBody(c, PublishInput);
    return c.json(
      await asStaff(c, HIRING, async (repo, tx) => {
        await repo.one_(id);
        const row = await repo.publish(id);
        await new AuditLog(tx).staffAction('internship.publish', 'internship', id);
        return view(repo, row);
      }),
    );
  });

  app.get('/employer/mentors', async (c) => c.json(await asStaff(c, HIRING, (repo) => repo.mentors())));
  app.get('/employer/internship-programs', async (c) => c.json(await asStaff(c, HIRING, (repo) => repo.programs())));

  /** Before launch these pages do not exist (product rule: nothing is shown until real companies are in). */
  const publicly = <T>(work: (repo: InternshipRepository) => Promise<T>) =>
    withSession(db, null, async (tx) => {
      const repo = new InternshipRepository(tx);
      if (!(await repo.launched())) throw fail('not_found');
      return work(repo);
    });

  app.get('/public/internship-programs', async (c) => c.json(await publicly((repo) => repo.programs())));

  app.get('/public/internships', async (c) => {
    const q = readQuery(c, PublicQuery);
    return c.json(await publicly((repo) => repo.publicList(q.program ?? null, q.category ?? null)));
  });

  app.post('/admin/internship-programs', async (c) => {
    const claims = requireActor(c, 'admin');
    const input = await readBody(c, ProgramInput);
    return c.json(await withSession(db, claims, (tx) => new InternshipRepository(tx).createProgram(input)), 201);
  });
}
