/**
 * Password hashing for staff and admins (security.md: "chosen by testing on the target runtime").
 *
 * PBKDF2-HMAC-SHA256 through WebCrypto, which both Node and Cloudflare Workers provide natively; native add-ons such as
 * argon2 or bcrypt do not load on Workers. Workers refuses PBKDF2 above 100,000 iterations, so that is the count used for
 * new hashes. The count is stored in each hash (PHC string format), so it can be raised later and old hashes still verify;
 * a hash with fewer iterations than the current count is reported by `needsRehash` so the server can upgrade it at login.
 */
const ALG = 'pbkdf2-sha256';
export const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;
const MAX_ITERATIONS = 10_000_000;

const enc = new TextEncoder();
const b64 = (u: Uint8Array<ArrayBuffer>): string => btoa(String.fromCharCode(...u)).replace(/=+$/, '');
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, KEY_BITS));
}

/** Compares in time that depends only on the length, never on where the first difference is. */
export function constantTimeEqual(a: Uint8Array<ArrayBuffer>, b: Uint8Array<ArrayBuffer>): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return `$${ALG}$i=${iterations}$${b64(salt)}$${b64(await derive(password, salt, iterations))}`;
}

function parse(phc: string): { iterations: number; salt: Uint8Array<ArrayBuffer>; hash: Uint8Array<ArrayBuffer> } | null {
  const m = /^\$pbkdf2-sha256\$i=(\d{1,8})\$([A-Za-z0-9+/]{16,})\$([A-Za-z0-9+/]{32,})$/.exec(phc);
  if (!m) return null;
  const iterations = Number(m[1]);
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) return null;
  try {
    return { iterations, salt: unb64(m[2]!), hash: unb64(m[3]!) };
  } catch {
    return null;
  }
}

/** False for a wrong password and for a hash it cannot read; it never throws on bad input. */
export async function verifyPassword(password: string, phc: string): Promise<boolean> {
  const p = parse(phc);
  if (!p) return false;
  return constantTimeEqual(await derive(password, p.salt, p.iterations), p.hash);
}

export function needsRehash(phc: string): boolean {
  const p = parse(phc);
  return !p || p.iterations < PBKDF2_ITERATIONS;
}

let dummy: Promise<string> | undefined;
/**
 * A hash nobody's password matches. Checking a password against it takes as long as a real check, so an unknown email
 * answers in the same time as a wrong password (no account enumeration by timing).
 */
export const dummyHash = (): Promise<string> => (dummy ??= hashPassword(crypto.randomUUID()));
