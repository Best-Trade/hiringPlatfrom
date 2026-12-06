// Proves that applied migrations are byte-identical to the recorded hashes.
// Usage: node scripts/check-migrations.mjs          verify
//        node scripts/check-migrations.mjs --list   print the current hashes (to review before recording a new migration)
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const dir = path.join(root, 'supabase', 'migrations');
const lockFile = path.join(root, 'supabase', 'migrations.lock.json');

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

if (process.argv.includes('--list')) {
  for (const f of files) console.log(`${sha256(path.join(dir, f))}  ${f}`);
  process.exit(0);
}

const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')).frozen;
const problems = [];
for (const [name, hash] of Object.entries(lock)) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) problems.push(`${name}: missing`);
  else if (sha256(file) !== hash) problems.push(`${name}: changed after it was recorded as frozen`);
}
console.log(`migrations: ${files.length} files, ${Object.keys(lock).length} frozen`);
if (problems.length > 0) {
  for (const p of problems) console.error(`FAIL ${p}`);
  process.exit(1);
}
console.log('OK: every frozen migration is byte-identical to its recorded hash');
