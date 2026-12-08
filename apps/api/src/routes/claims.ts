import type { Claims } from '../auth/jwt.js';
import { unauthorized } from '../errors.js';
import type { Ctx } from '../types.js';

/** The verified token claims. Only routes behind the auth middleware may call this. */
export function claimsOf(c: Ctx): Claims {
  const claims = c.get('claims');
  if (!claims) throw unauthorized();
  return claims;
}
