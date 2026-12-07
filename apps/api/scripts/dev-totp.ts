// LOCAL ONLY. Prints the demo admin's current TOTP code (the secret dev-seed-auth stored in apps/api/.env.local).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base32Decode, currentStep, totpCode } from '../src/auth/totp.js';

const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.env.local');
const b32 = existsSync(envFile) ? /^DEV_ADMIN_TOTP_SECRET=(.+)$/m.exec(readFileSync(envFile, 'utf8'))?.[1]?.trim() : undefined;
if (!b32) {
  console.error('no DEV_ADMIN_TOTP_SECRET in apps/api/.env.local: run `pnpm --filter recruit-server dev:seed-auth` first');
  process.exit(1);
}
const now = Date.now();
const left = 30 - (Math.floor(now / 1000) % 30);
console.log(`${await totpCode(base32Decode(b32), currentStep(now))}   (valid about ${left}s more; each code works once)`);
