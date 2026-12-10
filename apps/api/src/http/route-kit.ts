import { z, type ZodTypeAny } from 'zod';
import type { ActorKind, Claims } from '../auth/jwt.js';
import type { SmsSender } from '../auth/otp.js';
import type { Db } from '../db/session.js';
import type { FileStore } from '../shared/file-store.js';
import type { Ctx, Logger } from '../types.js';
import { fail, forbidden, notFound, unauthorized } from './errors/index.js';

/** What every module's routes receive. */
export interface ModuleDeps {
  db: Db;
  log: Logger;
  /** For messages a module sends after its transaction commits (interview links). */
  sms: SmsSender;
  /** The web app's origin, for links sent by SMS. */
  webBaseUrl: string;
  /** Uploaded files; absent where there is no bucket. */
  files?: FileStore;
}

export type ClaimsOf<K extends ActorKind> = Extract<Claims, { actor_kind: K }>;

/** The verified token claims. Only routes behind the auth middleware may call this. */
export function claimsOf(c: Ctx): Claims {
  const claims = c.get('claims');
  if (!claims) throw unauthorized();
  return claims;
}

/** The caller, who must be this kind of actor (candidate, staff or admin); anyone else gets 403. */
export function requireActor<K extends ActorKind>(c: Ctx, kind: K): ClaimsOf<K> {
  const claims = claimsOf(c);
  if (claims.actor_kind !== kind) throw forbidden();
  return claims as ClaimsOf<K>;
}

const Uuid = z.string().uuid();

/** A path parameter that must be a uuid. Anything else cannot name a row, so it is a 404, never a 400 or a 500. */
export function idParam(c: Ctx, name = 'id'): string {
  const parsed = Uuid.safeParse(c.req.param(name));
  if (!parsed.success) throw notFound();
  return parsed.data;
}

/** The JSON body checked against a schema. An unreadable body is a 400 bad_request; a body that breaks the schema, 400 invalid_input. */
export async function readBody<S extends ZodTypeAny>(c: Ctx, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw fail('bad_request');
  }
  return schema.parse(raw) as z.infer<S>;
}

/** The query string checked against a schema. */
export function readQuery<S extends ZodTypeAny>(c: Ctx, schema: S): z.infer<S> {
  return schema.parse(c.req.query()) as z.infer<S>;
}
