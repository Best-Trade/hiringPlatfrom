import Fastify from 'fastify';
let startupEval = 'n/a', requestEval = 'n/a';
try { startupEval = new Function('return 41+1')(); } catch (e) { startupEval = 'blocked: ' + e.message; }
const app = Fastify({ logger: false });
app.get('/x', async () => ({ ok: 1 }));
let state = 'pending', err = null;
app.ready().then(() => { state = 'ready'; }, (e) => { state = 'failed'; err = String(e).slice(0, 200); });   // started at global scope, not awaited
export default { async fetch() {
  try { requestEval = new Function('return 1')(); } catch (e) { requestEval = 'blocked: ' + e.message; }
  await new Promise((r) => setTimeout(r, 300));
  let inj = null;
  if (state === 'ready') { const r = await app.inject({ method: 'GET', url: '/x' }); inj = r.statusCode + ' ' + r.body; }
  return Response.json({ startupEval, requestEval, fastifyState: state, err, inject: inj });
}};
