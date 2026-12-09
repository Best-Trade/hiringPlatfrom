/** 32 random bytes in base64url (apps/api/src/shared/random-token.ts). Anything else cannot be a real SMS-link token. Pure, so tests can import it. */
export const isLinkToken = (v: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(v);
