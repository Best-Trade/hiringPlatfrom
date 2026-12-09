import { fail } from '../../http/errors/index.js';
import { hashToken, newRandomToken, TOKEN_SHAPE, type RandomToken } from '../../shared/random-token.js';

/**
 * SMS link tokens (AB-2): 32 random bytes in base64url. Only the SHA-256 goes to the database; the token itself exists only in the
 * SMS. The URL carries nothing else, so it holds no personal data.
 */
/** The hash is SHA-256 hex: the database decodes it to the 32-byte hash it stores. */
export type LinkToken = RandomToken;

export const hashLinkToken = hashToken;
export const newLinkToken = newRandomToken;

/** The hash of a token from a URL. A token of the wrong shape cannot exist, so it is the same 410 as an unknown one. */
export function hashFromPath(token: string | undefined): string {
  if (!token || !TOKEN_SHAPE.test(token)) throw fail('link_invalid');
  return hashLinkToken(token);
}

export const interviewLink = (base: string, token: string): string => `${base}/i/${token}`;
export const absenceLink = (base: string, token: string): string => `${base}/a/${token}`;
