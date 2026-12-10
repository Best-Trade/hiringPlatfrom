'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { uploadDocument } from '../../../lib/company';
import { MAX_DOCUMENT_BYTES } from '../../../lib/documents';
import { requireStaffToken } from '../../../lib/staff-session';

export interface UploadState {
  done?: boolean;
  error?: string;
}

const HERE = '/employer/verification';

export async function uploadDocumentAction(_prev: UploadState, form: FormData): Promise<UploadState> {
  const token = await requireStaffToken(HERE);
  const doc_type = String(form.get('doc_type') ?? '');
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'اختار الملف الأول.' };
  if (file.size > MAX_DOCUMENT_BYTES) return { error: 'الملف أكبر من 5 ميجا.' };
  const body = new FormData();
  body.set('doc_type', doc_type);
  body.set('file', file, file.name);
  try {
    const r = await uploadDocument(body, token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(HERE)}`);
      return { error: r.problem.message_ar };
    }
  } catch (e) {
    // The API answers files_unavailable with a 503, which reaches here as an ApiError.
    if (e instanceof ApiError) return { error: 'مقدرناش نرفع الملف دلوقتي. جرّب تاني بعد شوية.' };
    throw e;
  }
  revalidatePath(HERE);
  return { done: true };
}
