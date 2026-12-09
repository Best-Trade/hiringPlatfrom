import { BaseRepository } from '../db/base-repository.js';
import { forbidden } from '../http/errors/index.js';

export type StaffRole = 'company_owner' | 'recruiter' | 'dept_manager';

/** The staff member's role in the company of the token, read from the database on every request (never from the token). */
export class StaffAccess extends BaseRepository {
  async role(): Promise<string | null> {
    return (await this.maybeOne<{ r: string | null }>('SELECT app.current_staff_role()::text AS r'))?.r ?? null;
  }

  /** Refuses (403) unless the caller holds one of these roles. */
  async require(...roles: StaffRole[]): Promise<void> {
    const role = await this.role();
    if (role === null || !(roles as string[]).includes(role)) throw forbidden();
  }
}
