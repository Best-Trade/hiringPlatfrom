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
 *  - `iss` equals the configured value, and `aud` is the audience of the token's own actor type: the configured audience for a
 *    candidate, `<audience>:staff` for staff and `<audience>:admin` for an admin (security.md: a separate audience per actor
 *    type, so a token minted for one kind of actor is never accepted as another);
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

export type ActorKind = Claims['actor_kind'];
export const audienceFor = (cfg: Pick<JwtConfig, 'audience'>, kind: ActorKind): string =>
  kind === 'candidate' ? cfg.audience : `${cfg.audience}:${kind}`;

export async function verifyToken(token: string, cfg: JwtConfig): Promise<Claims> {
  const kid = decodeProtectedHeader(token).kid;
  const secret = typeof kid === 'string' && Object.hasOwn(cfg.keys, kid) ? cfg.keys[kid] : undefined;
  if (!secret) throw new Error('unknown_kid');
  const { payload } = await jwtVerify(token, encoder.encode(secret), {
    algorithms: ['HS256'],
    issuer: cfg.issuer,
    audience: [audienceFor(cfg, 'candidate'), audienceFor(cfg, 'staff'), audienceFor(cfg, 'admin')],
    requiredClaims: ['exp', 'iat', 'sub'],
  });
  const claims = ClaimsSchema.parse(payload); // توكن ناقص أو بنوع تاني = يترفض
  if (payload.aud !== audienceFor(cfg, claims.actor_kind)) throw new Error('audience_actor_mismatch');
  return claims;
}
