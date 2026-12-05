// Runs every SQL suite in supabase/tests against a fresh database with all migrations applied.
// PGlite is a quick local check; it does not replace a run against real PostgreSQL.
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const supabase = path.join(import.meta.dirname, '../../../../supabase');
const sqlFiles = (dir: string) =>
  fs
    .readdirSync(path.join(supabase, dir))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({ name: f, sql: fs.readFileSync(path.join(supabase, dir, f), 'utf8') }));

const migrations = sqlFiles('migrations');

for (const suite of sqlFiles('tests')) {
  test(suite.name, async (t) => {
    const db = new PGlite({ extensions: { citext, pgcrypto } });
    t.after(() => db.close());
    for (const m of migrations) await db.exec(m.sql);
    let passes = 0;
    await db.exec(suite.sql, {
      onNotice: (n) => {
        if (n.message?.startsWith('PASS')) passes++;
      },
    });
    assert.ok(passes > 0, 'the suite reported no PASS lines');
    t.diagnostic(`${passes} PASS lines`);
  });
}
