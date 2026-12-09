import { BaseRepository } from '../../db/base-repository.js';

export interface StaffLoginRow {
  staff_id: string;
  company_id: string;
  password_hash: string;
  locked: boolean;
}
export interface AdminLoginRow {
  admin_id: string;
  password_hash: string;
  totp_secret_enc: Uint8Array | null;
  totp_enabled: boolean;
  locked: boolean;
}
export interface CandidateRotation {
  status: string;
  candidate_id: string | null;
}
export interface StaffAdminRotation {
  status: string;
  actor_kind: 'staff' | 'admin' | null;
  subject_id: string | null;
  company_id: string | null;
}

/**
 * Sign-in state: one-time codes, refresh tokens and login attempts. Every rule (rate limits, lockout, rotation, reuse
 * detection) lives in the SECURITY DEFINER functions of migrations 005 and 016; this class only calls them.
 */
export class AuthRepository extends BaseRepository {
  otpIssue(phone: string, purpose: string, codeHash: string, ipHash: string): Promise<void> {
    return this.exec('SELECT app.otp_issue($1, $2, $3, $4)', [phone, purpose, codeHash, ipHash]);
  }

  otpVerify(phone: string, codeHash: string): Promise<CandidateRotation> {
    return this.one<CandidateRotation>('SELECT status, candidate_id FROM app.otp_verify($1, $2)', [phone, codeHash], 'internal_error');
  }

  candidateRefreshCreate(candidateId: string, refreshHash: string): Promise<void> {
    return this.exec('SELECT app.refresh_create($1, $2)', [candidateId, refreshHash]);
  }

  staffLookup(email: string): Promise<StaffLoginRow | null> {
    return this.maybeOne<StaffLoginRow>('SELECT staff_id, company_id, password_hash, locked FROM app.staff_login_lookup($1)', [email]);
  }

  adminLookup(email: string): Promise<AdminLoginRow | null> {
    return this.maybeOne<AdminLoginRow>(
      'SELECT admin_id, password_hash, totp_secret_enc, totp_enabled, locked FROM app.admin_login_lookup($1)',
      [email],
    );
  }

  staffLoginRecord(staffId: string, passwordOk: boolean): Promise<string> {
    return this.scalar<string>('SELECT app.staff_login_record($1, $2) AS v', [staffId, passwordOk]);
  }

  adminLoginRecord(adminId: string, passwordOk: boolean, totpStep: number | null): Promise<string> {
    return this.scalar<string>('SELECT app.admin_login_record($1, $2, $3) AS v', [adminId, passwordOk, totpStep]);
  }

  staffAdminRefreshCreate(staffId: string | null, adminId: string | null, refreshHash: string): Promise<void> {
    return this.exec('SELECT app.staff_admin_refresh_create($1, $2, $3)', [staffId, adminId, refreshHash]);
  }

  candidateRefreshRotate(oldHash: string, newHash: string): Promise<CandidateRotation> {
    return this.one<CandidateRotation>('SELECT status, candidate_id FROM app.refresh_rotate($1, $2)', [oldHash, newHash], 'internal_error');
  }

  staffAdminRefreshRotate(oldHash: string, newHash: string): Promise<StaffAdminRotation> {
    return this.one<StaffAdminRotation>(
      'SELECT status, actor_kind, subject_id, company_id FROM app.staff_admin_refresh_rotate($1, $2)',
      [oldHash, newHash],
      'internal_error',
    );
  }

  async revokeRefresh(hash: string): Promise<void> {
    await this.exec('SELECT app.refresh_revoke($1)', [hash]);
    await this.exec('SELECT app.staff_admin_refresh_revoke($1)', [hash]);
  }

  /** Consumes the setup link and sets the password (migration 025). An unknown, used or expired link is setup_link_invalid. */
  async staffSetPassword(tokenHash: string, passwordHash: string): Promise<void> {
    await this.exec('SELECT app.staff_set_password($1, $2)', [tokenHash, passwordHash]);
  }
}
