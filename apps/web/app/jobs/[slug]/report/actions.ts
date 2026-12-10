'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api';
import { getPublicJob } from '../../../../lib/candidate';
import { REPORT_REASONS } from '../../../../lib/labels';
import { reportJob } from '../../../../lib/privacy';
import { requireAccessToken } from '../../../../lib/session';

export interface ReportState {
  sent?: boolean;
  error?: string;
}

export async function reportAction(_prev: ReportState, form: FormData): Promise<ReportState> {
  const slug = String(form.get('slug') ?? '');
  const here = `/jobs/${encodeURIComponent(slug)}/report`;
  const token = await requireAccessToken(here);
  const reason_code = String(form.get('reason_code') ?? '');
  const body = String(form.get('body') ?? '').trim();
  if (!Object.hasOwn(REPORT_REASONS, reason_code)) return { error: 'اختار السبب.' };
  try {
    const job = await getPublicJob(slug);
    if (!job.ok) return { error: job.problem.message_ar };
    const r = await reportJob(job.data.id, { reason_code, ...(body ? { body } : {}) }, token);
    if (r.ok) return { sent: true };
    if (r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(here)}`);
    return { error: r.problem.message_ar };
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.' };
    throw e;
  }
}
