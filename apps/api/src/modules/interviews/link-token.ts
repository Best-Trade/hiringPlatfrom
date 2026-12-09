import { createHash, randomBytes } from 'node:crypto';
import { fail } from '../../http/errors/index.js';

/**
 * SMS link tokens (AB-2): 32 random bytes in base64url. Only the SHA-256 goes to the database; the token itself exists only in the
 * SMS. The URL carries nothing else, so it holds no personal data.
 */
export interface LinkToken {
  token: string;
  /** SHA-256 of the token, hex: the database decodes it to the 32-byte hash it stores. */
  hash: string;
}

const SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const hashLinkToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function newLinkToken(): LinkToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashLinkToken(token) };
}

/** The hash of a token from a URL. A token of the wrong shape cannot exist, so it is the same 410 as an unknown one. */
export function hashFromPath(token: string | undefined): string {
  if (!token || !SHAPE.test(token)) throw fail('link_invalid');
  return hashLinkToken(token);
}

export const interviewLink = (base: string, token: string): string => `${base}/i/${token}`;
export const absenceLink = (base: string, token: string): string => `${base}/a/${token}`;
