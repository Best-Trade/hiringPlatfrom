'use server';

import { redirect } from 'next/navigation';
import { createCompany } from '../../../lib/admin';
import { requireAdminToken } from '../../../lib/admin-session';
import { ApiError } from '../../../lib/api';

export interface CreateCompanyState {
  error?: string;
  /** Which field to mark. */
  field?: 'name' | 'owner_name' | 'owner_email';
  /** The setup link is a credential: it is answered to this form only, never put in an address or a cookie. */
  created?: { name: string; email: string; link: string; expires: string };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HERE = '/admin/companies';

export async function createCompanyAction(_prev: CreateCompanyState, form: FormData): Promise<CreateCompanyState> {
  const token = await requireAdminToken(HERE);
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const name = text('name');
  const industry = text('industry');
  const owner_name = text('owner_name');
  const owner_email = text('owner_email');
  const lead_id = text('lead_id');
  if (!name) return { error: 'اكتب اسم الشركة.', field: 'name' };
  if (!owner_name) return { error: 'اكتب اسم صاحب الحساب.', field: 'owner_name' };
  if (!EMAIL.test(owner_email)) return { error: 'اكتب إيميل صح.', field: 'owner_email' };
  try {
    const r = await createCompany(
      { name, owner_name, owner_email, ...(industry ? { industry } : {}), ...(lead_id ? { lead_id } : {}) },
      token,
    );
    if (r.ok) return { created: { name, email: owner_email, link: r.data.setup_link, expires: r.data.setup_link_expires_at } };
    if (r.problem.status === 401) redirect(`/admin/session/refresh?next=${encodeURIComponent(HERE)}`);
    return { error: r.problem.message_ar, field: r.problem.code === 'email_taken' ? 'owner_email' : undefined };
  } catch (e) {
    // The company may have been created before the answer was lost, so a second try can say the email is taken.
    if (e instanceof ApiError) return { error: 'مقدرناش نتأكد إن الشركة اتعملت. لو جرّبت تاني وقال الإيميل مستخدم يبقى اتعملت.' };
    throw e;
  }
}
