// Real-PostgreSQL probes: attacks as a genuine LOGIN role (app_api, member of app_user), transaction-context behaviour
// under a connection pool, and a catalog audit of RLS and grants. Local container only.
// Usage: node pg16-probes.mjs <db>
import pg from 'pg';

const db = process.argv[2];
const base = { host: '127.0.0.1', port: 54316, database: db };
const admin = new pg.Client({ ...base, user: 'postgres', password: 'local-only' });
await admin.connect();
await admin.query(`DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_api') THEN CREATE ROLE app_api LOGIN PASSWORD 'local-only'; GRANT app_user TO app_api; END IF;
END $$;`);

await admin.query('ALTER ROLE app_api SET search_path = app, public');
const A = 'aa000000-0000-0000-0000-000000000001', B = 'bb000000-0000-0000-0000-000000000001';
const REC_A = 'aa100000-0000-0000-0000-000000000002', OWN_B = 'bb100000-0000-0000-0000-000000000001', DM_A = 'aa100000-0000-0000-0000-000000000003';
const JOB_A = 'aa200000-0000-0000-0000-000000000001', JOB_A2 = 'aa200000-0000-0000-0000-000000000002', JOB_B = 'bb200000-0000-0000-0000-000000000001';
const C1 = 'cc000000-0000-0000-0000-000000000001', C2 = 'cc000000-0000-0000-0000-000000000002';
const APP1 = 'dd000000-0000-0000-0000-000000000001', APP2 = 'dd000000-0000-0000-0000-000000000002';

await admin.query(`
SET search_path = app, public;
INSERT INTO consent_texts(purpose, version, body_ar) VALUES ('application_processing','1.0','x') ON CONFLICT DO NOTHING;
INSERT INTO companies(id,name,status,verification) VALUES ('${A}','Co A','active','verified'),('${B}','Co B','active','verified');
INSERT INTO staff_users(id,company_id,full_name,email,role) VALUES
 ('${REC_A}','${A}','Recruiter A','rec@a.test','recruiter'),('${DM_A}','${A}','Manager A','dm@a.test','dept_manager'),
 ('${OWN_B}','${B}','Owner B','owner@b.test','company_owner');
INSERT INTO jobs(id,company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,status,published_at,created_by) VALUES
 ('${JOB_A}','${A}','a1','sales','A1','x','Cairo','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,9000,12000,'net','published',now(),'${REC_A}'),
 ('${JOB_A2}','${A}','a2','sales','A2','x','Cairo','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,9000,12000,'net','published',now(),'${REC_A}'),
 ('${JOB_B}','${B}','b1','sales','B1','x','Giza','full_time','onsite','{6,0,1,2,3,4}','09:00','17:00',48,8000,10000,'net','published',now(),'${OWN_B}');
INSERT INTO staff_job_access(staff_id,job_id,company_id) VALUES ('${DM_A}','${JOB_A}','${A}');
INSERT INTO candidates(id,full_name,phone_e164,phone_verified_at) VALUES ('${C1}','C One','+201500000001',now()),('${C2}','C Two','+201500000002',now());
INSERT INTO consents(candidate_id,purpose,text_version) VALUES ('${C1}','application_processing','1.0'),('${C2}','application_processing','1.0');
INSERT INTO applications(id,candidate_id,job_id,method,status,application_source,submitted_at) VALUES
 ('${APP1}','${C1}','${JOB_A}','cv','under_review','search',now()),('${APP2}','${C2}','${JOB_A2}','cv','submitted','search',now());
INSERT INTO profile_facts(candidate_id,fact_type,value,source) VALUES ('${C1}','experience','{}','cv');
INSERT INTO notifications(recipient_kind,recipient_id,company_id,channel,template) VALUES ('candidate','${C1}','${A}','sms','a_msg');
`);

const pool = new pg.Pool({ ...base, user: 'app_api', password: 'local-only', max: 1 });
async function inTx(ctx, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.actor_kind',$1,true), set_config('app.company_id',$2,true), set_config('app.candidate_id',$3,true), set_config('app.user_id',$4,true)`,
      [ctx.kind ?? '', ctx.company ?? '', ctx.candidate ?? '', ctx.user ?? '']);
    return await fn(c);
  } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
}
const staffA = { kind: 'staff', company: A, user: REC_A }, staffB = { kind: 'staff', company: B, user: OWN_B };
const dmA = { kind: 'staff', company: A, user: DM_A }, cand1 = { kind: 'candidate', candidate: C1, user: C1 };

let vulnerable = 0, protectedN = 0;
async function attack(id, label, ctx, sql, kind = 'dml') {
  let out, bad;
  try {
    const r = await inTx(ctx, (c) => c.query(sql));
    const n = r.rowCount ?? r.rows.length;
    bad = n > 0; out = bad ? `SUCCEEDS (${n} row)` : 'no effect (0 rows)';
  } catch (e) { bad = false; out = `blocked: ${String(e.message).slice(0, 55)}`; }
  bad ? vulnerable++ : protectedN++;
  console.log(`${bad ? 'VULNERABLE' : 'protected '} ${id.padEnd(4)} ${label.padEnd(58)} ${out}`);
}

console.log(`\n=== ${db}: attacks as login role app_api (real connection, pool max 1) ===`);
await attack('S1', "company A staff changes an applicant's login phone", staffA, `UPDATE app.candidates SET phone_e164='+201999999999' WHERE id='${C1}'`);
await attack('S2', 'company A staff deletes an applicant', staffA, `DELETE FROM app.candidates WHERE id='${C1}'`);
await attack('S13', 'company A staff deletes applicant profile facts', staffA, `DELETE FROM app.profile_facts WHERE candidate_id='${C1}'`);
await attack('S6', 'company A staff reads applicant phone before shortlist', staffA, `SELECT phone_e164 FROM app.candidates WHERE id='${C1}'`);
await attack('S5', 'candidate shortlists own application', cand1, `UPDATE app.applications SET status='shortlisted' WHERE id='${APP1}'`);
await attack('S7', 'recruiter promotes self to company_owner', staffA, `UPDATE app.staff_users SET role='company_owner' WHERE id='${REC_A}'`);
await attack('S3', 'staff inserts a senior_admin', staffA, `INSERT INTO app.admin_users(full_name,email,role) VALUES ('M','m@evil.test','senior_admin')`);
await attack('S4', "company B adds a requirement to company A's job", staffB, `INSERT INTO app.job_requirements(job_id,company_id,kind,text) VALUES ('${JOB_A}','${B}','must','x')`);
await attack('S16', 'company A creates an application for a candidate', staffA, `INSERT INTO app.applications(candidate_id,job_id,company_id,method,status,application_source) VALUES ('${C2}','${JOB_A}','${A}','cv','submitted','search')`);
await attack('S8', "company B writes an audit row in company A's name", staffB, `INSERT INTO app.audit_log(actor_kind,actor_id,company_id,action,entity_type) VALUES ('staff','${OWN_B}','${A}','x','x')`);
await attack('S9', "company B reads company A's notifications", staffB, `SELECT id FROM app.notifications WHERE company_id='${A}'`);
await attack('S14', 'dept manager reads an unassigned job application', dmA, `SELECT id FROM app.applications WHERE id='${APP2}'`);
await attack('X1', 'company B reads company A job (cross-tenant read)', staffB, `SELECT id FROM app.jobs WHERE id='${JOB_A}'`);
await attack('X2', 'company B updates company A job (cross-tenant write)', staffB, `UPDATE app.jobs SET title='pwn' WHERE id='${JOB_A}'`);
await attack('X3', 'NO CONTEXT: reads any candidate / job / application', {}, `SELECT id FROM app.candidates UNION ALL SELECT id FROM app.jobs UNION ALL SELECT id FROM app.applications`);
await attack('X4', 'forged actor: staff context claims admin role on admin_users', staffA, `SELECT id FROM app.admin_users`);
console.log(`attack summary: ${vulnerable} vulnerable, ${protectedN} protected`);

// ---- transaction-context behaviour on a real pooled connection ----
console.log('\n=== transaction-context behaviour (pool max 1, same physical connection) ===');
const results = [];
const check = (name, ok, note = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  - ' + note : ''}`); };
const jobsSeen = async (c) => Number((await c.query('SELECT count(*) AS n FROM app.jobs')).rows[0].n);
const ctxVal = async (c) => (await c.query(`SELECT current_setting('app.company_id', true) AS v`)).rows[0].v;
{
  const c = await pool.connect(); const pid1 = (await c.query('SELECT pg_backend_pid() p')).rows[0].p; c.release();
  await inTx(staffA, async (t) => { check('C1 context in tx sees only own company', (await jobsSeen(t)) === 2, 'A has 2 jobs'); });
  const c2 = await pool.connect(); const pid2 = (await c2.query('SELECT pg_backend_pid() p')).rows[0].p;
  check('C2 next request reuses the SAME backend connection', pid1 === pid2, `pid ${pid1}`);
  check('C3 after ROLLBACK the context is empty on reuse', ['', null].includes(await ctxVal(c2)), `value=${JSON.stringify(await ctxVal(c2))}`);
  check('C4 reused connection without context sees ZERO jobs (fail closed)', (await jobsSeen(c2)) === 0);
  c2.release();
}
{
  await inTx(staffA, async (t) => { try { await t.query('SELECT 1/0'); } catch {} });
  const c = await pool.connect(); check('C5 context does not survive an errored transaction', ['', null].includes(await ctxVal(c)) && (await jobsSeen(c)) === 0); c.release();
}
{
  const c = await pool.connect();
  await c.query(`SELECT set_config('app.company_id','${A}',true)`);   // autocommit: no BEGIN
  check('C6 set_config(...,true) WITHOUT a transaction is discarded at once (fails closed)', (await jobsSeen(c)) === 0);
  c.release();
}
{
  const c = await pool.connect();
  await c.query(`SELECT set_config('app.actor_kind','staff',false), set_config('app.company_id','${A}',false), set_config('app.user_id','${REC_A}',false)`);
  const leaked = await jobsSeen(c); c.release();
  const c2 = await pool.connect(); const leakNext = await jobsSeen(c2);
  await c2.query('RESET ALL'); c2.release();
  check('C7 NEGATIVE CONTROL: session-level set_config leaks to the next request (so it must be banned)', leaked === 2 && leakNext === 2, `saw ${leakNext} jobs`);
}
{
  const p4 = new pg.Pool({ ...base, user: 'app_api', password: 'local-only', max: 4 });
  let wrong = 0;
  await Promise.all(Array.from({ length: 400 }, async (_, i) => {
    const mine = i % 2 === 0 ? { kind: 'staff', company: A, user: REC_A } : { kind: 'staff', company: B, user: OWN_B };
    const c = await p4.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.actor_kind',$1,true), set_config('app.company_id',$2,true), set_config('app.user_id',$3,true), set_config('app.candidate_id','',true)`, [mine.kind, mine.company, mine.user]);
      const n = Number((await c.query('SELECT count(*) AS n FROM app.jobs')).rows[0].n);
      if (n !== (i % 2 === 0 ? 2 : 1)) wrong++;
      await c.query('COMMIT');
    } finally { c.release(); }
  }));
  await p4.end();
  check('C8 400 concurrent requests, pool of 4, alternating companies: zero cross-tenant visibility', wrong === 0, `${wrong} wrong`);
}
await pool.end();

// ---- catalog audit ----
console.log('\n=== catalog audit (real PostgreSQL) ===');
const q = async (sql) => (await admin.query(sql)).rows;
const show = (name, rows, expectZero = true) => console.log(`${expectZero ? (rows.length === 0 ? 'PASS' : 'FAIL') : 'INFO'}  ${name}${rows.length ? ': ' + rows.map((r) => Object.values(r)[0]).slice(0, 12).join(', ') + (rows.length > 12 ? ` (+${rows.length - 12})` : '') : ''}`);
show('A1 functions in schema app executable by PUBLIC', await q(`SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))`));
show('A2 SECURITY DEFINER functions without search_path ending in pg_temp', await q(`SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.prosecdef AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig,'{}')) c WHERE c LIKE 'search_path=%pg_temp')`));
show('A3 tables in app without ENABLE+FORCE row level security', await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='app' AND c.relkind IN ('r','p') AND NOT (c.relrowsecurity AND c.relforcerowsecurity) ORDER BY 1`));
show('A4 tables where app_user has write privileges but RLS is off', await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='app' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity AND (has_table_privilege('app_user',c.oid,'INSERT') OR has_table_privilege('app_user',c.oid,'UPDATE') OR has_table_privilege('app_user',c.oid,'DELETE'))`));
show('A5 tables with RLS on and NO policy (closed to app_user, by design for security tables)', await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='app' AND c.relkind='r' AND c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid) ORDER BY 1`), false);
show('A6 roles app_user/app_api/app_jobs with superuser, BYPASSRLS, CREATEROLE or CREATEDB', await q(`SELECT rolname FROM pg_roles WHERE rolname IN ('app_user','app_api','app_jobs') AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)`));
show('A7 app_jobs holds ANY table privilege in schema app', await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='app' AND c.relkind IN ('r','p','v') AND (has_table_privilege('app_jobs',c.oid,'SELECT') OR has_table_privilege('app_jobs',c.oid,'INSERT') OR has_table_privilege('app_jobs',c.oid,'UPDATE') OR has_table_privilege('app_jobs',c.oid,'DELETE'))`));
show('A8 app_user can CREATE in schema public or app', await q(`SELECT s FROM (VALUES ('public'),('app')) v(s) WHERE has_schema_privilege('app_user',s,'CREATE')`));
show('A9 app_user can read candidates.phone_e164 / email columns directly', await q(`SELECT a FROM (VALUES ('phone_e164'),('email')) v(a) WHERE has_column_privilege('app_user','app.candidates',a,'SELECT')`));
show('A10 owners of SECURITY DEFINER functions that can NOT bypass RLS (would silently see nothing)', await q(`SELECT DISTINCT r.rolname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname='app' AND p.prosecdef AND NOT (r.rolsuper OR r.rolbypassrls)`));
show('A11 audit_log: privileges app_user holds (must be INSERT/SELECT only)', await q(`SELECT privilege_type FROM information_schema.role_table_grants WHERE grantee='app_user' AND table_schema='app' AND table_name='audit_log' AND privilege_type IN ('UPDATE','DELETE','TRUNCATE')`));
const cnt = await q(`SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='app' AND c.relkind='r') AS tables, (SELECT count(*) FROM pg_policy) AS policies, (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.prosecdef) AS secdef`);
console.log(`INFO  inventory: ${JSON.stringify(cnt[0])}`);
await admin.end();
const failed = results.filter((x) => !x).length;
console.log(`\ncontext checks failed: ${failed}`);
