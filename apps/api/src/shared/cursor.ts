import { z } from 'zod';
import { fail } from '../http/errors/index.js';

/**
 * Keyset pagination cursor: the sort timestamp and id of the last row of the page, as opaque base64url JSON.
 * A cursor that does not decode is a 400 bad_request.
 */
export interface Cursor {
  ts: string;
  id: string;
}

const Shape = z.object({ p: z.string().max(40), i: z.string().uuid() });

export function decodeCursor(raw: string): Cursor {
  try {
    const parsed = Shape.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    return { ts: parsed.p, id: parsed.i };
  } catch {
    throw fail('bad_request');
  }
}

export const encodeCursor = (ts: string, id: string): string => Buffer.from(JSON.stringify({ p: ts, i: id })).toString('base64url');
