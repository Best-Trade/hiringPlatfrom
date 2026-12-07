// Creates the local env files that are not in git, with fresh random secrets. Never overwrites an existing file.
//   node scripts/init-local-env.mjs        (or: pnpm setup:env)
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const api = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'api');
const secret = () => randomBytes(48).toString('base64url');

function create(name, content) {
  const path = join(api, name);
  if (existsSync(path)) return console.log(`kept     apps/api/${name} (already exists)`);
  writeFileSync(path, content);
  console.log(`created  apps/api/${name}`);
}

// Node API (pnpm dev): the template, with the two secrets filled in.
create(
  '.env.local',
  readFileSync(join(api, '.env.example'), 'utf8')
    .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret()}`)
    .replace(/^OTP_PEPPER=.*$/m, `OTP_PEPPER=${secret()}`)
    .replace(/^# TOTP_ENC_KEY=$/m, `TOTP_ENC_KEY=${randomBytes(32).toString('base64url')}`),
);

// Worker (wrangler dev): only the secrets; the rest of its settings are in wrangler.jsonc.
create('.dev.vars', `JWT_SECRET=${secret()}\nOTP_PEPPER=${secret()}\n`);
