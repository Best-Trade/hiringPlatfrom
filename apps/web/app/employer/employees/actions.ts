'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { addEmployee } from '../../../lib/post-hire';
import { requireStaffToken } from '../../../lib/staff-session';

export interface AddState {
  error?: string;
}

const HERE = '/employer/employees';

export async function addEmployeeAction(_prev: AddState, form: FormData): Promise<AddState> {
  const token = await requireStaffToken(HERE);
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const full_name = text('full_name');
  const job_title = text('job_title');
  const start_date = text('start_date');
  if (!full_name || !job_title) return { error: 'اكتب الاسم والمسمى.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start_date)) return { error: 'اختار تاريخ البداية.' };
  try {
    const r = await addEmployee({ full_name, job_title, start_date, probation_months: Number(text('probation_months') || 3) }, token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(HERE)}`);
      return { error: r.problem.message_ar };
    }
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.' };
    throw e;
  }
  redirect(`${HERE}?added=1`);
}
