import { presentPublicJob } from '../../shared/presenters.js';
import type { MyApplicationRow } from './application.repository.js';

export const WITHDRAWABLE: readonly string[] = [
  'submitted',
  'voice_requested',
  'under_review',
  'shortlisted',
  'interview_scheduled',
  'offer',
];

export const STATUS_AR: Record<string, string> = {
  draft: 'مسودة',
  submitted: 'اتبعت',
  voice_requested: 'مطلوب مقابلة صوتية',
  under_review: 'بيتراجع',
  shortlisted: 'في القايمة المختصرة',
  interview_scheduled: 'ميعاد مقابلة',
  offer: 'عرض شغل',
  hired: 'اتعيّنت',
  offer_declined: 'العرض اترفض',
  rejected: 'مش مناسب المرة دي',
  withdrawn: 'سحبت الطلب',
  job_closed: 'الوظيفة اتقفلت',
};

/** The spec's MyApplication. No score, percentage or company note (C1). */
export function presentMyApplication(r: MyApplicationRow) {
  return {
    id: r.application_id,
    job: presentPublicJob(r.job_id, r),
    status: r.status,
    status_label_ar: STATUS_AR[r.status] ?? r.status,
    submitted_at: r.submitted_at,
    next_step: null,
    can_withdraw: WITHDRAWABLE.includes(r.status),
  };
}
export type MyApplication = ReturnType<typeof presentMyApplication>;
