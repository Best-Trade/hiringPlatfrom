/**
 * Admin second factor: TOTP (RFC 6238; HMAC-SHA1, 30-second steps, 6 digits), the kind every authenticator app reads.
 *
 * The secret is stored encrypted (AES-256-GCM with TOTP_ENC_KEY, a server secret the database never sees). A code is
 * accepted for the current step and one step either side (clock drift); the database keeps the last accepted step, so a
 * code is used once (app.admin_login_record).
 */
const STEP_SECONDS = 30;
const DIGITS = 6;
const VERSION = 1;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array<ArrayBuffer>): string {
  let bits = 0,
    value = 0,
    out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0,
    value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('invalid_base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

export const newTotpSecret = (): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(20));

export async function totpCode(secret: Uint8Array<ArrayBuffer>, step: number): Promise<string> {
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(step));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}

export const currentStep = (nowMs = Date.now()): number => Math.floor(nowMs / 1000 / STEP_SECONDS);

/** The step the code belongs to (current, previous or next), or null. Comparison does not stop at the first match. */
export async function verifyTotp(secret: Uint8Array<ArrayBuffer>, code: string, nowMs = Date.now()): Promise<number | null> {
  if (!/^[0-9]{6}$/.test(code)) return null;
  const now = currentStep(nowMs);
  let found: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    const expected = await totpCode(secret, step);
    let diff = 0;
    for (let i = 0; i < DIGITS; i++) diff |= expected.charCodeAt(i) ^ code.charCodeAt(i);
    if (diff === 0 && found === null) found = step;
  }
  return found;
}

export const otpauthUri = (issuer: string, account: string, secret: Uint8Array<ArrayBuffer>): string =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${base32Encode(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

// ---------------------------------------------------------------------------------------------------------------------
// Encryption of the secret at rest: [version 1 byte][iv 12 bytes][ciphertext + GCM tag]

async function aesKey(rawKey: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (rawKey.length !== 32) throw new Error('totp_key_must_be_32_bytes');
  return crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptTotpSecret(
  rawKey: Uint8Array<ArrayBuffer>,
  secret: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(rawKey), secret));
  const out = new Uint8Array(1 + iv.length + ct.length);
  out[0] = VERSION;
  out.set(iv, 1);
  out.set(ct, 1 + iv.length);
  return out;
}

export async function decryptTotpSecret(rawKey: Uint8Array<ArrayBuffer>, blob: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (blob.length < 1 + 12 + 16 || blob[0] !== VERSION) throw new Error('totp_secret_unreadable');
  return new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(1, 13) }, await aesKey(rawKey), blob.subarray(13)),
  );
}

/** TOTP_ENC_KEY is 32 random bytes in base64url. */
export function parseTotpKey(value: string): Uint8Array<ArrayBuffer> {
  const b = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  if (b.length !== 32) throw new Error('totp_key_must_be_32_bytes');
  return b;
}
