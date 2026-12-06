// Fails on destructive SQL in migrations that are not frozen (policy: ENVIRONMENT-STRATEGY.md, "migrations").
// Frozen migrations (supabase/migrations.lock.json) were reviewed when they were applied and are protected by the hash check instead.
// A reviewed exception goes on the same line or the line above: `-- allow-destructive: <reason>`.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const dir = path.join(root, 'supabase', 'migrations');
const frozen = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'supabase', 'migrations.lock.json'), 'utf8')).frozen));

const FORBIDDEN = [
  [/\bDROP\s+TABLE\b/i, 'DROP TABLE'],
  [/\bDROP\s+SCHEMA\b/i, 'DROP SCHEMA'],
  [/\bDROP\s+DATABASE\b/i, 'DROP DATABASE'],
  [/\bDROP\s+COLUMN\b/i, 'DROP COLUMN'],
  [/\bTRUNCATE\b/i, 'TRUNCATE'],
  [/\bDELETE\s+FROM\b/i, 'DELETE FROM'],
];

const problems = [];
let scanned = 0;
for (const name of fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()) {
  if (frozen.has(name)) continue;
  scanned++;
  const lines = fs.readFileSync(path.join(dir, name), 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const code = line.replace(/--.*$/, '');
    for (const [re, label] of FORBIDDEN) {
      if (!re.test(code)) continue;
      const allowed = /--\s*allow-destructive:\s*\S/.test(line) || /^\s*--\s*allow-destructive:\s*\S/.test(lines[i - 1] ?? '');
      if (!allowed) problems.push(`${name}:${i + 1}: ${label}: ${line.trim()}`);
    }
  });
}
console.log(`sql-safety: scanned ${scanned} non-frozen migration(s)`);
if (problems.length > 0) {
  for (const p of problems) console.error(`FAIL ${p}`);
  process.exit(1);
}
console.log('OK: no destructive SQL outside frozen migrations');
