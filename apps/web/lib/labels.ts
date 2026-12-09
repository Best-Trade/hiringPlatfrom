// Arabic labels for the codes the API sends. A code we do not know is shown as it is rather than hidden.
const EMPLOYMENT: Record<string, string> = { full_time: 'دوام كامل', part_time: 'دوام جزئي', freelance: 'عمل حر', internship: 'تدريب' };
const WORKPLACE: Record<string, string> = { onsite: 'من مقر الشركة', remote: 'عن بُعد', hybrid: 'هجين' };
const BASIS: Record<string, string> = { net: 'صافي', gross: 'إجمالي' };

export const employmentLabel = (code: string): string => EMPLOYMENT[code] ?? code;
export const workplaceLabel = (code: string): string => WORKPLACE[code] ?? code;

const money = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 0 });

export function salaryLabel(s: { min: number; max: number; basis: string } | null | undefined): string | null {
  if (!s) return null;
  const range = s.min === s.max ? money.format(s.min) : `من ${money.format(s.min)} إلى ${money.format(s.max)}`;
  return `${range} جنيه (${BASIS[s.basis] ?? s.basis})`;
}

const DAYS = ['الأحد', 'الإثنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const SHIFT: Record<string, string> = { morning_evening: 'صباحي ومسائي', rotating: 'ورديات متغيرة' };

/** "الأحد، الإثنين ..." from the API's 0 = Sunday ... 6 = Saturday. */
export const workDaysLabel = (days: number[]): string =>
  [...days]
    .sort((a, b) => a - b)
    .map((d) => DAYS[d] ?? String(d))
    .join('، ');
export const shiftLabel = (code: string | undefined): string | null => (code ? (SHIFT[code] ?? null) : null);

const dateFormat = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' });
export const dateLabel = (iso: string | null | undefined): string | null => (iso ? dateFormat.format(new Date(iso)) : null);

const count = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 0 });
/** A whole number in the digits the rest of the page uses (٣, not 3). */
export const numberLabel = (n: number): string => count.format(n);

const JOB_STATUS: Record<string, string> = {
  draft: 'مسودة',
  pending_review: 'في المراجعة',
  published: 'منشورة',
  paused: 'موقوفة مؤقتًا',
  hidden: 'مخفية',
  closed: 'مقفولة',
  expired: 'منتهية',
};
const APP_STATUS: Record<string, string> = {
  draft: 'مسودة',
  submitted: 'اتبعت',
  voice_requested: 'مطلوب تسجيل صوتي',
  under_review: 'قيد المراجعة',
  shortlisted: 'في القايمة المختصرة',
  interview_scheduled: 'مقابلة متحددة',
  offer: 'عرض',
  hired: 'اتعيّن',
  offer_declined: 'رفض العرض',
  rejected: 'مستبعد',
  withdrawn: 'سحب الطلب',
  job_closed: 'الوظيفة اتقفلت',
};
const MOVE: Record<string, string> = { under_review: 'نقل للمراجعة', shortlisted: 'ضمّ للقايمة المختصرة', rejected: 'استبعاد' };
const CHECK: Record<string, string> = { met: 'متحقق', not_met: 'غير متحقق', unverified: 'مش متأكد منه', partial: 'جزئي' };
export const jobStatusLabel = (c: string): string => JOB_STATUS[c] ?? c;
export const appStatusLabel = (c: string): string => APP_STATUS[c] ?? c;
export const moveLabel = (c: string): string => MOVE[c] ?? c;
export const checkLabel = (c: string): string => CHECK[c] ?? c;

// ---- the SMS-link pages: times are always Cairo time, in Arabic digits ----
const dayFormat = new Intl.DateTimeFormat('ar-EG', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Africa/Cairo',
});
const clockFormat = new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Cairo' });
/** "الأحد ١٣ ديسمبر ٢٠٢٦، ٥:٠٠ م". */
export const dateTimeLabel = (iso: string | null | undefined): string | null =>
  iso ? `${dayFormat.format(new Date(iso))}، ${clockFormat.format(new Date(iso))}` : null;
/** A proposed time: the day, then from and to. */
export const slotLabel = (s: { start: string; end: string }): string =>
  `${dayFormat.format(new Date(s.start))}، من ${clockFormat.format(new Date(s.start))} إلى ${clockFormat.format(new Date(s.end))}`;

const INTERVIEW_STATUS: Record<string, string> = {
  proposed: 'مستني تأكيدك',
  reschedule_requested: 'طلبت ميعاد تاني',
  confirmed: 'اتأكدت',
  cancelled_by_company: 'الشركة لغت المقابلة',
  cancelled_by_candidate: 'إنت اعتذرت عن المقابلة',
  attended: 'المقابلة اتعملت',
  no_show: 'اتسجّل إنك ماحضرتش',
};
export const interviewStatusLabel = (c: string): string => INTERVIEW_STATUS[c] ?? c;

const ABSENCE_RESPONSE: Record<string, string> = {
  attended: 'أنا حضرت المقابلة',
  company_changed: 'الشركة غيّرت الميعاد أو المكان',
  emergency: 'حصلت لي ظرف طارئ',
  other: 'سبب تاني',
};
export const absenceResponseLabel = (c: string): string => ABSENCE_RESPONSE[c] ?? c;
