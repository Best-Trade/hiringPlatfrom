import type { Db } from '../db/session.js';
import type { FileStore } from '../shared/file-store.js';
import type { Logger } from '../types.js';

/**
 * Deletes from storage the objects the database no longer points at (migration 031). The row leaves the queue only after
 * its object is gone, so a failure is tried again on the next run. Uses the cron login, like the other jobs.
 */
export async function drainStorageDeletions(db: Db, files: FileStore, log: Logger, limit = 100): Promise<number> {
  const keys = await db.transaction(async (tx) =>
    (await tx.query<{ v: string }>('SELECT app.storage_deletions_pending($1) AS v', [limit])).rows.map((r) => r.v),
  );
  const gone: string[] = [];
  for (const key of keys) {
    try {
      await files.delete(key);
      gone.push(key);
    } catch {
      // the key names a person's document: log that one failed, not which
      log.error('storage_delete_failed', {});
    }
  }
  if (gone.length) await db.transaction((tx) => tx.query('SELECT app.storage_deletions_done($1::text[])', [gone]));
  return gone.length;
}
