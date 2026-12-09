import { createHash, randomBytes } from 'node:crypto';

/**
 * One-time link tokens: 32 random bytes in base64url (43 characters). Only the SHA-256 (hex) goes to the database; the token
 * itself exists only in the link. A token of any other shape cannot exist.
 */
export interface RandomToken {
  token: string;
  hash: string;
}

export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function newRandomToken(): RandomToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}
