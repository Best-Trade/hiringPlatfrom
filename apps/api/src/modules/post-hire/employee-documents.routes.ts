import { BaseRepository } from '../../db/base-repository.js';
import { withSession } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { MAX_DOCUMENT_BYTES, sniffDocument, type FileStore } from '../../shared/file-store.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { Router } from '../../types.js';
import { ProbationRepository } from './probation.repository.js';

interface MyItemRow {
  id: string;
  company_name: string;
  title: string;
  kind: string;
  status: string;
  reject_note: string | null;
}

/** The employee's own side and the opening of a document. The storage key is only ever handled by these two functions. */
class EmployeeDocumentRepository extends BaseRepository {
  mine(): Promise<MyItemRow[]> {
    return this.many<MyItemRow>(
      'SELECT item_id AS id, company_name, title, kind::text AS kind, status::text AS status, reject_note FROM app.my_onboarding()',
    );
  }

  async upload(itemId: string, key: string): Promise<void> {
    await this.scalar('SELECT app.employee_upload_document($1, $2) AS v', [itemId, key]);
  }

  /** Checks who may see it and writes the access log, in the database. */
  open(itemId: string): Promise<string> {
    return this.scalar<string>('SELECT app.open_employee_document($1, $2) AS v', [itemId, 'download']);
  }
}

const uploadable = (i: MyItemRow) => i.kind === 'document' && (i.status === 'pending' || i.status === 'rejected');

export function registerEmployeeDocumentRoutes(app: Router, { db, files }: ModuleDeps): void {
  const store = (): FileStore => {
    if (!files) throw fail('files_unavailable');
    return files;
  };

  app.get('/me/onboarding', async (c) => {
    const claims = requireActor(c, 'candidate');
    return c.json(await withSession(db, claims, (tx) => new EmployeeDocumentRepository(tx).mine()));
  });

  app.post('/me/onboarding/:id/upload', async (c) => {
    const claims = requireActor(c, 'candidate');
    const id = idParam(c);
    // Whether this person may upload this item is settled before anything is read or stored.
    const item = await withSession(db, claims, async (tx) => (await new EmployeeDocumentRepository(tx).mine()).find((i) => i.id === id));
    if (!item) throw fail('item_not_found');
    if (!uploadable(item)) throw fail('item_not_uploadable');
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
    const key = `onboarding/${id}/${crypto.randomUUID()}.${type.extension}`;
    await bucket.put(key, bytes, type.contentType);
    try {
      await withSession(db, claims, (tx) => new EmployeeDocumentRepository(tx).upload(id, key));
    } catch (e) {
      await bucket.delete(key);
      throw e;
    }
    return c.json({ ...item, status: 'uploaded', reject_note: null });
  });

  app.post('/employer/onboarding-items/:id/open', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const bucket = store();
    const key = await withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require('company_owner', 'recruiter', 'dept_manager');
      await new ProbationRepository(tx).item(id); // row-level security: an item the caller cannot see is not there
      return new EmployeeDocumentRepository(tx).open(id);
    });
    const file = await bucket.get(key);
    if (!file) throw fail('not_found');
    // Always a download: an uploaded file is never rendered inside the app's own origin.
    return c.body(file.bytes, 200, {
      'content-type': file.contentType,
      'content-disposition': `attachment; filename="document.${key.split('.').pop() ?? 'bin'}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
  });
}
