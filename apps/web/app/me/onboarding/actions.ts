'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { MAX_DOCUMENT_BYTES } from '../../../lib/documents';
import { uploadMyDocument } from '../../../lib/onboarding';
import { requireAccessToken } from '../../../lib/session';

export interface UploadState {
  done?: boolean;
  error?: string;
}

const HERE = '/me/onboarding';

export async function uploadAction(_prev: UploadState, form: FormData): Promise<UploadState> {
  const token = await requireAccessToken(HERE);
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'اختار الملف الأول.' };
  if (file.size > MAX_DOCUMENT_BYTES) return { error: 'الملف أكبر من 5 ميجا.' };
  const body = new FormData();
  body.set('file', file, file.name);
  try {
    const r = await uploadMyDocument(String(form.get('id') ?? ''), body, token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(HERE)}`);
      return { error: r.problem.message_ar };
    }
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نرفع الملف دلوقتي. جرّب تاني بعد شوية.' };
    throw e;
  }
  revalidatePath(HERE);
  return { done: true };
}
