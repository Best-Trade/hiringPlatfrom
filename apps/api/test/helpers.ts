import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { SignJWT } from 'jose';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, Tx } from '../src/db/session.js';

export const PEPPER = 'pepper-pepper-pepper-pepper-pepper-123';
export const SECRET = 'test-secret-test-secret-test-secret-123';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations');

export const A = 'a0000000-0000-0000-0000-000000000001';
export const B = 'b0000000-0000-0000-0000-000000000002';
export const OWNER_A = 'a1000000-0000-0000-0000-000000000001';
export const RECRUITER_A = 'a1000000-0000-0000-0000-000000000002';
export const OWNER_B = 'b1000000-0000-0000-0000-000000000001';
export const CAND = 'c0000000-0000-0000-0000-000000000010';

/** داتابيز اختبار حقيقية (PGlite = Postgres) عليها schema + 002 + 004، والطلبات بتشتغل بدور app_user مش بصاحب الجداول */
export async function makeTestDb(): Promise<{ db: Db; raw: PGlite }> {
  const raw = new PGlite({ extensions: { citext, pgcrypto } });
  for (const f of ['20261202000001_schema.sql', '20261202000002_post_hire.sql', '20261202000004_growth_trust.sql', '20261202000005_otp_sessions.sql']) await raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  await raw.exec(`
    CREATE ROLE tester LOGIN; GRANT app_user TO tester;
    INSERT INTO app.companies(id,name,status,verification) VALUES ('${A}','A','active','verified'),('${B}','B','active','verified');
    INSERT INTO app.staff_users(id,company_id,full_name,email,role) VALUES
      ('${OWNER_A}','${A}','Owner A','oa@a.test','company_owner'),
      ('${RECRUITER_A}','${A}','Recruiter A','ra@a.test','recruiter'),
      ('${OWNER_B}','${B}','Owner B','ob@b.test','company_owner');
    UPDATE app.company_subscriptions SET plan_code='pro' WHERE company_id='${B}';
    INSERT INTO app.candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${CAND}','C','+201100000010',now());`);
  const db: Db = {
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      return raw.transaction(async (t) => {
        await t.query('SET LOCAL ROLE tester');
        return fn({ query: (sql, params) => t.query(sql, params as unknown[]) as never });
      });
    },
  };
  return { db, raw };
}

export async function token(claims: Record<string, unknown>, secret = SECRET): Promise<string> {
  return new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('5m').sign(new TextEncoder().encode(secret));
}
export const candidateToken = () => token({ actor_kind: 'candidate', sub: CAND, candidate_id: CAND });
export const staffToken = (sub: string, company_id: string) => token({ actor_kind: 'staff', sub, company_id });
