import { Hono } from 'hono';
import { env } from 'cloudflare:workers';
import pg from 'pg';
const app = new Hono();
app.get('/health/live', (c) => c.json({ ok: true }));
async function withCtx(ctx, fn) {
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.actor_kind',$1,true), set_config('app.company_id',$2,true), set_config('app.user_id',$3,true), set_config('app.candidate_id','',true)`, [ctx.kind, ctx.company, ctx.user]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { await client.end(); }
}
app.get('/db/jobs', async (c) => {
  const company = c.req.header('x-test-company') ?? '';
  const r = await withCtx({ kind: 'staff', company, user: c.req.header('x-test-user') ?? '' }, (cl) => cl.query('SELECT count(*)::int AS jobs, current_user AS u, current_setting(\'app.company_id\', true) AS ctx FROM app.jobs'));
  return c.json(r.rows[0]);
});
app.get('/db/noctx', async (c) => {   // no BEGIN, no context: must see nothing
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try { const r = await client.query('SELECT count(*)::int AS jobs FROM app.jobs'); return c.json(r.rows[0]); } finally { await client.end(); }
});
app.get('/db/role', async (c) => {
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try { const r = await client.query(`SELECT current_user u, r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user`); return c.json(r.rows[0]); } finally { await client.end(); }
});
export default app;
