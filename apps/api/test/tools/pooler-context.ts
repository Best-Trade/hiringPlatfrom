// Tenant-context probe for a deployed API (Preview). Run it by hand; it is not part of `pnpm test`.
//
// It fires many requests at once, interleaving three kinds of caller, and checks that every answer belongs to its own caller:
//   owner of company A  -> 200 with plan A       owner of company B  -> 200 with plan B       recruiter of company C -> 403
// Each request sets its tenant context inside its own transaction (SET LOCAL). If a pooler ever carried that context over to
// another request, some answer would be another tenant's plan, or a recruiter would be treated as an owner.
//
// Needs the synthetic rows below in the target database and a JWT_SECRET the deployed Worker currently uses.
//   BASE_URL=https://... JWT_SECRET=... JWT_ISSUER=... JWT_AUDIENCE=... [JWT_KID=k1] [RESOLVE_IP=104.18.2.35] [ROUNDS=60] tsx test/tools/pooler-context.ts
import https from 'node:https';
import { SignJWT } from 'jose';

const need = (n: string): string => {
  const v = process.env[n];
  if (!v) throw new Error(`${n} is required`);
  return v;
};
const base = new URL(need('BASE_URL'));
const secret = new TextEncoder().encode(need('JWT_SECRET'));
const kid = process.env.JWT_KID ?? 'k1';
const rounds = Number(process.env.ROUNDS ?? 60);
const resolveIp = process.env.RESOLVE_IP;

const COMPANY = (x: string) => `e0000000-0000-0000-0000-00000000000${x}`;
const STAFF = (x: string) => `e1000000-0000-0000-0000-00000000000${x}`;
const callers = [
  { name: 'owner A', staff: STAFF('a'), company: COMPANY('a'), status: 200, plan: 'growth' },
  { name: 'owner B', staff: STAFF('b'), company: COMPANY('b'), status: 200, plan: 'pro' },
  { name: 'recruiter C', staff: STAFF('c'), company: COMPANY('c'), status: 403, plan: undefined },
] as const;

async function tokenFor(c: (typeof callers)[number]): Promise<string> {
  return new SignJWT({ actor_kind: 'staff', company_id: c.company })
    .setProtectedHeader({ alg: 'HS256', kid })
    .setSubject(c.staff)
    .setIssuer(need('JWT_ISSUER'))
    .setAudience(need('JWT_AUDIENCE'))
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(secret);
}

function get(path: string, token: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: base.hostname,
        servername: base.hostname,
        path,
        headers: { authorization: `Bearer ${token}`, host: base.hostname },
        lookup: resolveIp ? (_h, o, cb) => (o.all ? cb(null, [{ address: resolveIp, family: 4 }]) : cb(null, resolveIp, 4)) : undefined,
        timeout: 60_000,
      },
      (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

const tokens = await Promise.all(callers.map(tokenFor));
const concurrency = Number(process.env.CONCURRENCY ?? 15);
const jobs = Array.from({ length: rounds * callers.length }, (_, i) => i % callers.length);
type Result = { caller: string; verdict: 'ok' | 'wrong' | 'error'; got: string };
const results: Result[] = [];
let next = 0;
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (next < jobs.length) {
      const k = jobs[next++]!;
      const c = callers[k]!;
      let got: string;
      let verdict: Result['verdict'];
      try {
        const r = await get('/v1/employer/subscription', tokens[k]!);
        const plan = r.status === 200 ? (JSON.parse(r.body) as { plan_code?: string }).plan_code : undefined;
        got = `${r.status} ${plan ?? ''}`.trim();
        if (r.status !== 200 && r.status !== 403) got += ` ${r.body.slice(0, 160)}`;
        // Only 200 and 403 are answers about the caller; anything else is a failure to answer, not a leak.
        verdict = r.status === c.status && plan === c.plan ? 'ok' : r.status === 200 || r.status === 403 ? 'wrong' : 'error';
      } catch (e) {
        got = e instanceof Error ? e.message : 'error';
        verdict = 'error';
      }
      results.push({ caller: c.name, verdict, got });
    }
  }),
);
for (const c of callers)
  console.log(`${c.name}: ${results.filter((r) => r.caller === c.name && r.verdict === 'ok').length}/${rounds} as expected`);
const wrong = results.filter((r) => r.verdict === 'wrong');
const errors = results.filter((r) => r.verdict === 'error');
if (errors.length) console.log(`errors (no answer): ${errors.length}, kinds: ${[...new Set(errors.map((e) => e.got))].join(', ')}`);
if (wrong.length) {
  console.error(`FAIL: ${wrong.length} answers belonged to the wrong tenant or role, e.g. ${JSON.stringify(wrong.slice(0, 5))}`);
  process.exit(1);
}
if (errors.length) process.exit(2);
console.log(`PASS: ${results.length} requests at concurrency ${concurrency}, every answer matched its own caller`);
