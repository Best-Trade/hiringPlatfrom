// Phase 1 criterion 5: a request never leaks its context to the next one, tested with a pool of size 1 on REAL PostgreSQL.
// With one connection, every request after the first reuses the connection the previous request used, which is the worst
// case for a leak. It needs a database built by scripts/local-db.sh (locally: pnpm db:up; CI starts the same container).
// Not part of `pnpm test`, which needs no Docker. Run it with `pnpm test:pool`.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import pg from 'pg';
import { createPgDb } from '../../src/db/pg.js';
import { withSession } from '../../src/db/session.js';
import type { Claims } from '../../src/auth/jwt.js';

// The same throwaway local-only credentials as scripts/local-db.sh. Override both to point at another throwaway database.
const OWNER_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:local-only@127.0.0.1:54317/hiring';
const APP_URL = process.env.TEST_APP_DATABASE_URL ?? 'postgresql://app_api:local-only@127.0.0.1:54317/hiring';

const P1 = 'e0000000-0000-0000-0000-0000000000a1';
const P2 = 'e0000000-0000-0000-0000-0000000000a2';
const STAFF1 = ['e1000000-0000-0000-0000-0000000000a1', 'e1000000-0000-0000-0000-0000000000a2'];
const STAFF2 = ['e1000000-0000-0000-0000-0000000000b1', 'e1000000-0000-0000-0000-0000000000b2', 'e1000000-0000-0000-0000-0000000000b3'];

const staff = (company_id: string, sub: string): Claims => ({ actor_kind: 'staff', sub, company_id }) as Claims;
const claims = { p1: staff(P1, STAFF1[0]!), p2: staff(P2, STAFF2[0]!), none: null } as const;
const expected = { p1: { ctx: P1, rows: 2 }, p2: { ctx: P2, rows: 3 }, none: { ctx: '', rows: 0 } } as const;

const owner = new pg.Client({ connectionString: OWNER_URL });
const db = createPgDb(APP_URL, { max: 1 });

before(async () => {
  await owner.connect();
  await cleanup();
  await owner.query(
    `INSERT INTO app.companies(id, name, status, verification) VALUES ($1, 'POOL-TEST one', 'active', 'verified'), ($2, 'POOL-TEST two', 'active', 'verified')`,
    [P1, P2],
  );
  for (const [i, id] of STAFF1.entries())
    await owner.query(`INSERT INTO app.staff_users(id, company_id, full_name, email, role) VALUES ($1, $2, 'Pool test', $3, 'recruiter')`, [
      id,
      P1,
      `pool-p1-${i}@pool.test`,
    ]);
  for (const [i, id] of STAFF2.entries())
    await owner.query(`INSERT INTO app.staff_users(id, company_id, full_name, email, role) VALUES ($1, $2, 'Pool test', $3, 'recruiter')`, [
      id,
      P2,
      `pool-p2-${i}@pool.test`,
    ]);
});
after(async () => {
  await cleanup();
  await owner.end();
  await db.close();
});
async function cleanup() {
  await owner.query('DELETE FROM app.companies WHERE id = ANY($1)', [[P1, P2]]); // staff go with their company
}

/** What one request sees: its context value and how many staff rows row-level security lets it read. */
const whatISee = (who: keyof typeof claims) =>
  withSession(db, claims[who], async (tx) => {
    const r = await tx.query<{ ctx: string | null; rows: string; ids: string[] }>(
      `SELECT current_setting('app.company_id', true) AS ctx, count(*)::text AS rows, coalesce(array_agg(id::text), '{}') AS ids FROM app.staff_users`,
    );
    return { ctx: r.rows[0]!.ctx ?? '', rows: Number(r.rows[0]!.rows), ids: r.rows[0]!.ids };
  });

/** What a bare transaction (no session set up at all) can read of the previous request's context: must be nothing. */
const bareContext = () =>
  db.transaction(async (tx) => {
    const r = await tx.query<{ c: string | null; a: string | null; k: string | null; u: string | null }>(
      "SELECT current_setting('app.company_id', true) AS c, current_setting('app.actor_kind', true) AS a, current_setting('app.candidate_id', true) AS k, current_setting('app.user_id', true) AS u",
    );
    return Object.values(r.rows[0]!).map((v) => v ?? '');
  });

test('the pool really has one connection (otherwise this test proves nothing)', async () => {
  const pids = new Set<number>();
  await Promise.all(
    Array.from({ length: 20 }, () =>
      withSession(db, null, async (tx) => pids.add(Number((await tx.query<{ p: number }>('SELECT pg_backend_pid() AS p')).rows[0]!.p))),
    ),
  );
  assert.equal(pids.size, 1);
});

test('300 requests of three different callers share one connection and each sees only its own context and rows', async () => {
  const order = Array.from({ length: 300 }, (_, i) => (['p1', 'none', 'p2', 'p2', 'none', 'p1'] as const)[i % 6]!);
  const seen = await Promise.all(order.map((who) => whatISee(who)));
  seen.forEach((s, i) => {
    const want = expected[order[i]!];
    assert.equal(s.ctx, want.ctx, `request ${i} (${order[i]}) saw context "${s.ctx}"`);
    assert.equal(s.rows, want.rows, `request ${i} (${order[i]}) saw ${s.rows} rows`);
  });
  // The rows themselves belong to the caller's company, not just the right number of them.
  assert.deepEqual((await whatISee('p1')).ids.sort(), [...STAFF1].sort());
  assert.deepEqual((await whatISee('p2')).ids.sort(), [...STAFF2].sort());
});

test('after a request ends, the very next one with no context sees nothing, and a bare transaction reads no context at all', async () => {
  await whatISee('p1');
  assert.deepEqual(await bareContext(), ['', '', '', ''], 'the previous request left its context on the connection');
  const next = await whatISee('none');
  assert.deepEqual({ ctx: next.ctx, rows: next.rows }, { ctx: '', rows: 0 });
});

test('a failed request rolls back and does not leave its context behind', async () => {
  await assert.rejects(
    withSession(db, claims.p1, async () => {
      throw new Error('boom');
    }),
  );
  assert.deepEqual(await bareContext(), ['', '', '', '']);
  const next = await whatISee('none');
  assert.deepEqual({ ctx: next.ctx, rows: next.rows }, { ctx: '', rows: 0 });
});

test('negative control: a session-level setting WOULD leak on this pool, so the test can tell (and the lint rule forbids it)', async () => {
  // Deliberately wrong code, written as a variable so the lint rule that forbids it does not stop this probe.
  const leaky = 'SELECT set_config($1, $2, false)';
  await db.transaction(async (tx) => {
    await tx.query(leaky, ['app.company_id', P1]);
    await tx.query(leaky, ['app.actor_kind', 'staff']);
  });
  const next = await db.transaction(
    async (tx) => (await tx.query<{ rows: string }>('SELECT count(*)::text AS rows FROM app.staff_users')).rows[0]!.rows,
  );
  assert.equal(Number(next), 2, 'the leak should have shown company one to the next request');
  // withSession sets its own values every time, which is what stops this from happening in the real code.
  const fixed = await whatISee('none');
  assert.deepEqual({ ctx: fixed.ctx, rows: fixed.rows }, { ctx: '', rows: 0 });
});
