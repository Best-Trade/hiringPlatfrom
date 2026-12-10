import { BaseRepository } from '../../db/base-repository.js';
import { withSession } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { sniffDocument, type FileStore } from '../../shared/file-store.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { Ctx, Router } from '../../types.js';
import { AuditLog } from '../platform/index.js';

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
/** A company that keeps uploading is stopped here, so the bucket cannot be filled by one account. */
const MAX_DOCUMENTS_PER_COMPANY = 30;
const DOC_TYPES = ['commercial_register', 'tax_card', 'other'];

/** The company may write the three columns migration 004 grants; the storage key is never readable through them. */
class DocumentRepository extends BaseRepository {
  async count(): Promise<number> {
    return this.scalar<number>('SELECT count(*)::int AS v FROM app.company_documents WHERE company_id = app.current_company()');
  }

  insert(docType: string, key: string): Promise<{ id: string }> {
    return this.one<{ id: string }>(
      'INSERT INTO app.company_documents(company_id, doc_type, storage_key) VALUES (app.current_company(), $1, $2) RETURNING id',
      [docType, key],
      'internal_error',
    );
  }

  ofCompany(companyId: string) {
    return this.many<{ id: string; doc_type: string; status: string; created_at: Date | string }>(
      `SELECT id, doc_type, status::text AS status, created_at
         FROM app.company_documents WHERE company_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [companyId],
    );
  }

  /** Admins only, and audited by the database function; it is the one way to a storage key. */
  async open(documentId: string): Promise<{ key: string; docType: string }> {
    const doc = await this.one<{ doc_type: string }>('SELECT doc_type FROM app.company_documents WHERE id = $1', [documentId]);
    const key = await this.scalar<string>('SELECT app.open_company_document($1) AS v', [documentId]);
    return { key, docType: doc.doc_type };
  }
}

async function readUpload(c: Ctx): Promise<{ docType: string; bytes: ArrayBuffer }> {
  let form: Record<string, unknown>;
  try {
    form = await c.req.parseBody();
  } catch {
    throw fail('bad_request');
  }
  const docType = typeof form.doc_type === 'string' ? form.doc_type : '';
  const file = form.file;
  if (!DOC_TYPES.includes(docType) || !(file instanceof Blob) || file.size === 0) throw fail('bad_request');
  if (file.size > MAX_DOCUMENT_BYTES) throw fail('payload_too_large');
  return { docType, bytes: await file.arrayBuffer() };
}

/** Verification documents: the owner uploads, an admin lists and downloads. */
export function registerDocumentRoutes(app: Router, { db, files }: ModuleDeps): void {
  const store = (): FileStore => {
    if (!files) throw fail('files_unavailable');
    return files;
  };

  app.post('/employer/verification/documents', async (c) => {
    const claims = requireActor(c, 'staff');
    // Who may upload is settled before anything is read or stored.
    await withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require('company_owner');
      if ((await new DocumentRepository(tx).count()) >= MAX_DOCUMENTS_PER_COMPANY) throw fail('too_many_documents');
    });
    const bucket = store();
    const { docType, bytes } = await readUpload(c);
    const type = sniffDocument(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8)));
    if (!type) throw fail('file_type_not_allowed');
    const key = `company/${claims.company_id}/${crypto.randomUUID()}.${type.extension}`;
    await bucket.put(key, bytes, type.contentType);
    try {
      const id = await withSession(db, claims, async (tx) => {
        const { id } = await new DocumentRepository(tx).insert(docType, key);
        await new AuditLog(tx).staffAction('company_document.upload', 'company_document', id, { doc_type: docType });
        return id;
      });
      return c.json({ id }, 201);
    } catch (e) {
      await bucket.delete(key);
      throw e;
    }
  });

  app.get('/admin/companies/:id/documents', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const rows = await withSession(db, claims, (tx) => new DocumentRepository(tx).ofCompany(id));
    return c.json(rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() })));
  });

  app.post('/admin/company-documents/:id/open', async (c) => {
    const claims = requireActor(c, 'admin');
    const id = idParam(c);
    const bucket = store();
    const doc = await withSession(db, claims, (tx) => new DocumentRepository(tx).open(id));
    const file = await bucket.get(doc.key);
    if (!file) throw fail('not_found');
    const extension = doc.key.split('.').pop() ?? 'bin';
    // Always a download: an uploaded file is never rendered inside the app's own origin.
    return c.body(file.bytes, 200, {
      'content-type': file.contentType,
      'content-disposition': `attachment; filename="${doc.docType}.${extension}"`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
  });
}
