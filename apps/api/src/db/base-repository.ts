import { fail, type ErrorCode } from '../http/errors/index.js';
import type { Tx } from './session.js';

/**
 * The base of every repository: it holds the request's transaction and gives the four query shapes. A repository is built
 * per request (`new JobRepository(tx)`), so it never outlives the transaction or carries one caller's context to another.
 * SQL stays a literal with $1, $2 parameters in each subclass; the lint rules on query() apply here too.
 */
export abstract class BaseRepository {
  constructor(protected readonly tx: Tx) {}

  protected async many<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.tx.query<T>(sql, params)).rows;
  }

  protected async maybeOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.many<T>(sql, params))[0] ?? null;
  }

  /** Exactly the first row; none is the given error (404 not_found unless said otherwise). */
  protected async one<T>(sql: string, params: unknown[] = [], missing: ErrorCode = 'not_found'): Promise<T> {
    const row = await this.maybeOne<T>(sql, params);
    if (row === null) throw fail(missing);
    return row;
  }

  /** The column `v` of the first row. For SELECT app.some_function(...) AS v. */
  protected async scalar<T>(sql: string, params: unknown[] = []): Promise<T> {
    return (await this.one<{ v: T }>(sql, params, 'internal_error')).v;
  }

  protected async exec(sql: string, params: unknown[] = []): Promise<void> {
    await this.tx.query(sql, params);
  }
}
