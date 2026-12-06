import type { Ctx } from '../types.js';

/** Cloudflare sets CF-Connecting-IP itself and overwrites any value a client sends, so it is the caller's address. */
export const workersClientIp = (c: Ctx): string => c.req.header('cf-connecting-ip') ?? 'unknown';
