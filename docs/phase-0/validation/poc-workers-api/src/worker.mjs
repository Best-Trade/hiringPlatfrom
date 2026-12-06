import Fastify from 'fastify';
import { httpServerHandler } from 'cloudflare:node';
import { env } from 'cloudflare:workers';
import pg from 'pg';

const app = Fastify({ logger: false });
app.get('/health/live', async () => ({ ok: true, runtime: typeof navigator !== 'undefined' ? navigator.userAgent : 'node' }));
app.post('/echo', async (req) => ({ got: req.body }));
app.get('/db/me', async (req) => {
  // one connection per request, as the Hyperdrive docs require for Workers; one tx; SET LOCAL context; always end
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    const company = req.headers['x-test-company'] ?? '';
    await client.query(`SELECT set_config('app.actor_kind','staff',true), set_config('app.company_id',$1,true), set_config('app.user_id','',true), set_config('app.candidate_id','',true)`, [company]);
    const r = await client.query('SELECT count(*)::int AS jobs, current_user AS u FROM app.jobs');
    await client.query('COMMIT');
    return r.rows[0];
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { await client.end(); }
});
app.server.listen(8080);
const handler = httpServerHandler({ port: 8080 });
let ready;
export default {
  async fetch(request, env, ctx) {
    ready ??= app.ready();   // per-isolate, done on first request: top-level await on app.ready() never settles in workerd
    await ready;
    return handler.fetch(request, env, ctx);
  },
};
