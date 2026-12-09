// Module boundaries of apps/api (docs/architecture/modules.md, "Dependencies"):
//  1. a module imports another module only through that module's index.ts;
//  2. only from the modules its row of the table allows (lower levels only, no cycles);
//  3. code outside modules/ (http, db, shared, auth, config) never imports a module; only app.ts and modules/index.ts compose them.
// Usage: node scripts/check-module-boundaries.mjs [srcDir]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.resolve(process.argv[2] ?? path.join(ROOT, 'apps/api/src'));
const MODULES = path.join(SRC, 'modules');

// The "May depend on" column of docs/architecture/modules.md. Keep the two in step.
const ALLOWED = {
  platform: [],
  identity: ['platform'],
  organizations: ['identity', 'platform'],
  candidates: ['platform'],
  subscriptions: ['organizations', 'platform'],
  jobs: ['organizations', 'subscriptions', 'platform'],
  matching: ['jobs', 'candidates', 'platform'],
  applications: ['jobs', 'candidates', 'subscriptions', 'matching', 'platform'],
  interviews: ['applications', 'candidates', 'platform'],
  'post-hire': ['applications', 'organizations', 'identity', 'platform'],
  'trust-safety': ['organizations', 'jobs', 'candidates', 'applications', 'interviews', 'platform'],
  internships: ['organizations', 'candidates', 'identity', 'platform'],
};
const COMPOSERS = new Set([path.join(SRC, 'app.ts'), path.join(MODULES, 'index.ts')]);

const files = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : e.name.endsWith('.ts') ? [p] : [];
  });
const moduleOf = (file) => {
  const rel = path.relative(MODULES, file);
  return rel.startsWith('..') || !rel.includes(path.sep) ? null : rel.split(path.sep)[0];
};
const IMPORT = /(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]/g;

const problems = [];
for (const file of files(SRC)) {
  const from = moduleOf(file);
  const where = path.relative(ROOT, file);
  if (from && !(from in ALLOWED)) problems.push(`${where}: module "${from}" is not in docs/architecture/modules.md`);
  for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(IMPORT)) {
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts'));
    const to = moduleOf(target);
    if (!to || to === from) continue;
    if (!from) {
      if (!COMPOSERS.has(file)) problems.push(`${where}: imports module "${to}"; only app.ts and modules/index.ts may`);
      if (target !== path.join(MODULES, to, 'index.ts')) problems.push(`${where}: imports ${spec}; go through modules/${to}/index.ts`);
      continue;
    }
    if (target !== path.join(MODULES, to, 'index.ts')) problems.push(`${where}: imports ${spec}; go through ../${to}/index.js`);
    if (!(ALLOWED[from] ?? []).includes(to))
      problems.push(`${where}: "${from}" may not depend on "${to}" (allowed: ${(ALLOWED[from] ?? []).join(', ') || 'nothing'})`);
  }
}

if (problems.length) {
  for (const p of problems) console.error(`FAIL  ${p}`);
  process.exit(1);
}
console.log(`PASS  module boundaries hold (${files(MODULES).length} files in ${path.relative(ROOT, MODULES)})`);
