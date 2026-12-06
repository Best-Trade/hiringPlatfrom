// Baseline secret scan over every git-tracked text file. It looks for credential shapes, not for entropy, so it is quiet
// enough to block a pull request. It complements, and does not replace, a dedicated scanner and GitHub push protection.
// Reviewed placeholders are listed in ALLOWED_VALUES; add a value there only with a reason.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
  .toString()
  .split('\0')
  .filter(Boolean);

const SKIP_FILES = /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$|\.(png|jpe?g|gif|pdf|ico|woff2?|zip|bundle)$/i;

const PATTERNS = [
  ['private key block', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['JSON Web Token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['Supabase access token', /\bsbp_[0-9a-f]{40}\b/],
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{16,}/],
  ['Cloudflare API token assignment', /CLOUDFLARE_API_TOKEN\s*[=:]\s*['"]?[A-Za-z0-9_-]{30,}/],
  ['database URL with a password', /\bpostgres(?:ql)?:\/\/[^\s:@/'"]+:([^\s@/'"]{3,})@(?!\$)/],
];

// Values that are fixtures for local containers or tests, not credentials.
// 'hunter2' is the fake password in apps/api/test/env.test.ts, which proves that error messages never echo a secret.
const ALLOWED_VALUES = new Set(['local-only', 'CHANGE_ME', 'password', 'postgres', 'ci-only-throwaway', 'hunter2']);

const hits = [];
for (const file of files) {
  if (SKIP_FILES.test(file)) continue;
  let text;
  try {
    text = fs.readFileSync(path.join(root, file), 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\0')) continue;
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [label, re] of PATTERNS) {
      const m = re.exec(line);
      if (!m) continue;
      if (label === 'database URL with a password' && ALLOWED_VALUES.has(m[1])) continue;
      hits.push(`${file}:${i + 1}: ${label}`); // never print the matched text
    }
  });
}
console.log(`secret-scan: ${files.length} tracked files`);
if (hits.length > 0) {
  for (const h of hits) console.error(`FAIL ${h}`);
  process.exit(1);
}
console.log('OK: no credential-shaped strings found');
