'use server';

import { ApiError } from '../../../lib/api';
import { toE164 } from '../../../lib/phone';
import { sendCompanyLead } from '../../../lib/privacy';

export interface JoinState {
  sent?: boolean;
  error?: string;
}

export async function joinAction(_prev: JoinState, form: FormData): Promise<JoinState> {
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const company_name = text('company_name');
  const contact_name = text('contact_name');
  const email = text('email');
  const need = text('need');
  const phone = toE164(text('phone'));
  if (!company_name || !contact_name || !need) return { error: 'املا اسم الشركة واسمك ومحتاج إيه.' };
  if (!phone) return { error: 'اكتب رقم موبايل مصري صح، زي 01012345678.' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'اكتب إيميل صح أو سيبه فاضي.' };
  try {
    const r = await sendCompanyLead({ company_name, contact_name, phone, need, ...(email ? { email } : {}) });
    return r.ok ? { sent: true } : { error: r.problem.message_ar };
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.' };
    throw e;
  }
}
