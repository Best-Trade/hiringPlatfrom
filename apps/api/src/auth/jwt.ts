import { decodeProtectedHeader, jwtVerify } from 'jose';
import { z } from 'zod';

const uuid = z.string().uuid();
export const ClaimsSchema = z.discriminatedUnion('actor_kind', [
  z.object({ actor_kind: z.literal('candidate'), sub: uuid, candidate_id: uuid }),
  // دور الموظف مابيتاخدش من التوكن: بيتقرا من الداتابيز (staff_users) في كل طلب
  z.object({ actor_kind: z.literal('staff'), sub: uuid, company_id: uuid }),
  z.object({ actor_kind: z.literal('admin'), sub: uuid }),
]);
export type Claims = z.infer<typeof ClaimsSchema>;

/**
 * Token rules (S11, S17). A token is accepted only if all of these hold:
 *  - its header names a `kid` that is in `keys` (several keys can be listed while a key is being rotated out);
 *  - it is signed with HS256 by that key;
 *  - `iss` and `aud` equal the configured values;
 *  - `exp`, `iat` and `sub` are present and the token has not expired.
 * New tokens are always signed with `activeKid`.
 */
export interface JwtConfig {
  keys: Readonly<Record<string, string>>;
  activeKid: string;
  issuer: string;
  audience: string;
}

const encoder = new TextEncoder();

export function activeKey(cfg: JwtConfig): { kid: string; key: Uint8Array } {
  const secret = cfg.keys[cfg.activeKid];
  if (!secret) throw new Error(`active JWT key "${cfg.activeKid}" is not in the key ring`);
  return { kid: cfg.activeKid, key: encoder.encode(secret) };
}

export async function verifyToken(token: string, cfg: JwtConfig): Promise<Claims> {
  const kid = decodeProtectedHeader(token).kid;
  const secret = typeof kid === 'string' && Object.hasOwn(cfg.keys, kid) ? cfg.keys[kid] : undefined;
  if (!secret) throw new Error('unknown_kid');
  const { payload } = await jwtVerify(token, encoder.encode(secret), {
    algorithms: ['HS256'],
    issuer: cfg.issuer,
    audience: cfg.audience,
    requiredClaims: ['exp', 'iat', 'sub'],
  });
  return ClaimsSchema.parse(payload); // توكن ناقص أو بنوع تاني = يترفض
}
