import { getConnInfo } from '@hono/node-server/conninfo';
import type { Ctx } from '../types.js';

/**
 * The caller's IP. Behind a trusted proxy that appends the address it saw to X-Forwarded-For, the last entry is
 * the real client; earlier entries are whatever the client claimed and can be forged. Without a trusted proxy
 * the header is ignored and the socket address is used.
 */
export function pickClientIp(socketIp: string | undefined, forwardedFor: string | undefined, trustProxy: boolean): string {
  if (trustProxy && forwardedFor) {
    const last = forwardedFor.split(',').at(-1)?.trim();
    if (last) return last;
  }
  return socketIp ?? 'unknown';
}

export const nodeClientIp =
  (trustProxy: boolean) =>
  (c: Ctx): string =>
    pickClientIp(getConnInfo(c).remote.address, c.req.header('x-forwarded-for'), trustProxy);
