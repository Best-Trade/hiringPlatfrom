import { BaseRepository } from '../../db/base-repository.js';
import { withSession } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { MAX_DOCUMENT_BYTES, sniffDocument, type FileStore } from '../../shared/file-store.js';
import type { Router } from '../../types.js';

interface CvRow {
  storage_key: string;
  size_bytes: string | number;
  created_at: Date | string;
}

/** The candidate's own file rows, and the company's one door to them (migration 032). */
class CvRepository extends BaseRepository {
  mine(): Promise<CvRow[]> {
    return this.many<CvRow>(
      `SELECT storage_key, size_bytes, created_at FROM app.candidate_files
        WHERE candidate_id = app.current_candidate() AND kind = 'cv' ORDER BY created_at DESC`,
    );
  }

  async replace(key: string, mime: string, size: number): Promise<void> {
    // The old row goes; migration 031 queues its object for deletion.
    await this.exec(`DELETE FROM app.candidate_files WHERE candidate_id = app.current_candidate() AND kind = 'cv'`);
    await this.exec(
      `INSERT INTO app.candidate_files(candidate_id, kind, storage_key, mime_type, size_bytes)
       VALUES (app.current_candidate(), 'cv', $1, $2, $3)`,
      [key, mime, size],
    );
  }

  async remove(): Promise<void> {
    await this.exec(`DELETE FROM app.candidate_files WHERE candidate_id = app.current_candidate() AND kind = 'cv'`);
  }

  open(applicationId: string): Promise<string> {
    return this.scalar<string>('SELECT app.open_candidate_cv($1) AS v', [applicationId]);
  }
}

const present = (r: CvRow | undefined) =>
  r ? { has_cv: true, size_bytes: Number(r.size_bytes), uploaded_at: new Date(r.created_at).toISOString() } : { has_cv: false };

export function registerCvRoutes(app: Router, { db, files }: ModuleDeps): void {
  const store = (): FileStore => {
    if (!files) throw fail('files_unavailable');
    return files;
  };

  app.get('/me/cv', async (c) => {
    const claims = requireActor(c, 'candidate');
    return c.json(present((await withSession(db, claims, (tx) => new CvRepository(tx).mine()))[0]));
  });

  app.post('/me/cv', async (c) => {
    const claims = requireActor(c, 'candidate');
    const bucket = store();
    let form: Record<string, unknown>;
    try {
      form = await c.req.parseBody();
    } catch {
      throw fail('bad_request');
    }
    const file = form.file;
    if (!(file instanceof Blob) || file.size === 0) throw fail('bad_request');
    if (file.size > MAX_DOCUMENT_BYTES) throw fail('payload_too_large');
    const bytes = await file.arrayBuffer();
    const type = sniffDocument(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8)));
    if (!type) throw fail('file_type_not_allowed');
    const key = `cv/${claims.candidate_id}/${crypto.randomUUID()}.${type.extension}`;
    await bucket.put(key, bytes, type.contentType);
    try {
      await withSession(db, claims, (tx) => new CvRepository(tx).replace(key, type.contentType, bytes.byteLength));
    } catch (e) {
      await bucket.delete(key);
      throw e;
    }
    return c.json({ has_cv: true, size_bytes: bytes.byteLength, uploaded_at: new Date().toISOString() }, 201);
  });

  app.delete('/me/cv', async (c) => {
    const claims = requireActor(c, 'candidate');
    await withSession(db, claims, (tx) => new CvRepository(tx).remove());
    return c.body(null, 204);
  });

  app.post('/company/applications/:id/cv', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const bucket = store();
    const key = await withSession(db, claims, (tx) => new CvRepository(tx).open(id));
    const file = await bucket.get(key);
    if (!file) throw fail('document_not_available');
    return c.body(file.bytes, 200, {
      'content-type': file.contentType,
      'content-disposition': `attachment; filename="cv.${key.split('.').pop() ?? 'bin'}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
  });
}
