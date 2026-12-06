// Canonical company routes: rename /employer -> /company in a COPY of the OpenAPI specs, report collisions.
// Usage: node company-route-check.mjs <openapi dir>   (reads *.yaml, no YAML library: path keys are 2-space-indented lines)
import fs from 'node:fs'; import path from 'node:path';
const dir = process.argv[2];
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const ops = []; // {file, path, method, id}
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.yaml'))) {
  const lines = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r/g, '').split('\n');
  let inPaths = false, cur = null, m = null;
  for (const l of lines) {
    if (/^paths:/.test(l)) { inPaths = true; continue; }
    if (inPaths && /^\S/.test(l)) inPaths = false;
    if (!inPaths) continue;
    const p = l.match(/^  (\/[^\s:]*):\s*$/); if (p) { cur = p[1]; m = null; continue; }
    const mm = l.match(/^    (get|post|put|patch|delete):\s*$/); if (mm && cur) { m = mm[1]; ops.push({ file: f, path: cur, method: m, id: null }); continue; }
    const id = l.match(/^      operationId:\s*(\S+)/); if (id && ops.length) ops[ops.length - 1].id = id[1];
  }
}
const emp = ops.filter((o) => o.path.startsWith('/employer'));
const comp = ops.filter((o) => o.path.startsWith('/company'));
const key = (o, root) => o.method + ' ' + o.path.replace(/^\/(employer|company)/, root);
const compSet = new Set(comp.map((o) => key(o, '/company')));
const collisions = emp.filter((o) => compSet.has(key(o, '/company')));
console.log(JSON.stringify({ totalOps: ops.length, employerOps: emp.length, companyOps: comp.length, collisionsAfterRename: collisions.length, byFile: Object.fromEntries([...new Set(emp.map((o) => o.file))].map((f) => [f, emp.filter((o) => o.file === f).length])) }, null, 1));
for (const c of collisions) console.log('COLLISION', c.method.toUpperCase(), c.path, c.id, c.file);
const ids = ops.map((o) => o.id).filter(Boolean); console.log('duplicate operationIds:', ids.length - new Set(ids).size);
console.log('employer ops:\n' + emp.map((o) => `  ${o.method.toUpperCase().padEnd(6)} ${o.path}  [${o.file}]`).join('\n'));
