// Scans what the web app sends to browsers for things that must never be there: secrets, connection strings, server-only variable
// names and internal hostnames. Run it after a build:
//   node scripts/scan-web-bundle.mjs              scans apps/web/.next/static and apps/web/.open-next/assets (whichever exist)
//   node scripts/scan-web-bundle.mjs <dir> ...    scans the given directories
//   node scripts/scan-web-bundle.mjs --self-test  plants each forbidden string in a temporary folder and checks the scan finds it
// Only client-visible files are scanned: the server bundle legitimately names its own variables. Matches print as file, rule and
// position, never the matched text, so a real secret is not copied into a CI log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');

export const RULES = [
  ['a signed token (JWT)', /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ['a database connection string', /postgres(?:ql)?:\/\/[^\s"'`]+/i],
  [
    'a server-only variable name',
    /\b(?:DATABASE_URL|JWT_SECRET|OTP_PEPPER|SERVICE_ROLE|SUPABASE_SERVICE_ROLE_KEY|CLOUDFLARE_API_TOKEN|HYPERDRIVE)\b/,
  ],
  ['the API address variable', /\bAPI_URL\b/],
  ['a Supabase access token', /\bsbp_[A-Za-z0-9]{20,}/],
  ['a Cloudflare API token', /\bcf(?:ut|at)_[A-Za-z0-9]{20,}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an internal Worker or database host', /(?:hiring-api-preview|\.supabase\.co|\.pooler\.supabase\.com)/],
];

const TEXT = /\.(?:js|mjs|cjs|css|html|json|txt|map|svg|xml|rsc)$/i;

function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (TEXT.test(entry.name)) yield full;
  }
}

export function scan(dirs) {
  const findings = [];
  let count = 0;
  for (const dir of dirs) {
    for (const file of files(dir)) {
      count += 1;
      const text = fs.readFileSync(file, 'utf8');
      for (const [name, re] of RULES) {
        const m = re.exec(text);
        if (m) findings.push(`${path.relative(root, file)}: ${name} (at character ${m.index})`);
      }
    }
  }
  return { findings, count };
}

function selfTest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-web-bundle-'));
  const planted = [
    'x=' + ['eyJhbGciOiJI', 'eyJyb2xlIjoi', 'c2lnbmF0dXJlMTIz'].join('.'),
    'u="postgresql://user:pw@host:5432/db"',
    'process.env.JWT_SECRET',
    'fetch(process.env.API_URL)',
    'sbp_' + 'a'.repeat(24),
    'cfut_' + 'b'.repeat(24),
    '-----BEGIN ' + 'PRIVATE KEY-----',
    'https://hcgkcjjtbtvclhrkmbyd.supabase.co',
  ];
  planted.forEach((line, i) => fs.writeFileSync(path.join(dir, `p${i}.js`), line));
  fs.writeFileSync(path.join(dir, 'clean.js'), 'const a = 1; export default a; // خالي');
  const { findings } = scan([dir]);
  fs.rmSync(dir, { recursive: true, force: true });
  const hit = new Set(findings.map((f) => path.basename(f.split(': ')[0])));
  const missed = planted.map((_, i) => `p${i}.js`).filter((f) => !hit.has(f));
  if (missed.length > 0 || hit.has('clean.js')) {
    console.error(`FAIL  self-test: missed ${missed.join(', ') || 'none'}; clean file flagged: ${hit.has('clean.js')}`);
    process.exit(1);
  }
  console.log(`PASS  self-test: all ${planted.length} planted strings found, the clean file passed`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) selfTest();
  else {
    const dirs = (args.length > 0 ? args : ['apps/web/.next/static', 'apps/web/.open-next/assets'])
      .map((d) => path.resolve(root, d))
      .filter((d) => fs.existsSync(d));
    if (dirs.length === 0) {
      console.error('Nothing to scan: build the web app first (pnpm --filter @hiring/web build).');
      process.exit(2);
    }
    const { findings, count } = scan(dirs);
    if (findings.length > 0) {
      console.error(`FAIL  ${findings.length} finding(s) in ${count} browser-visible files:\n  ${findings.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`PASS  ${count} browser-visible files scanned, nothing forbidden found`);
  }
}
