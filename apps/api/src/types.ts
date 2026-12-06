import type { Context, Hono } from 'hono';
import type { Claims } from './auth/jwt.js';

/** `claims` is set by the auth middleware for every /v1 route that is not listed as public. */
export type AppEnv = { Variables: { claims: Claims | null; requestId: string } };
export type Router = Hono<AppEnv>;
export type Ctx = Context<AppEnv>;

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}
export const noopLogger: Logger = { info() {}, warn() {}, error() {} };
