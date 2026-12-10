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
export const candidateDateTimeLabel = (iso: string | null | undefined): string | null =>
  iso ? `${dayFormat.format(new Date(iso))}، ${clockFormat.format(new Date(iso))}` : null;
/** A proposed time: the day, then from and to. */
export const slotLabel = (s: { start: string; end: string }): string =>
  `${dayFormat.format(new Date(s.start))}، من ${clockFormat.format(new Date(s.start))} إلى ${clockFormat.format(new Date(s.end))}`;

const CANDIDATE_INTERVIEW_STATUS: Record<string, string> = {
  proposed: 'مستني تأكيدك',
  reschedule_requested: 'طلبت ميعاد تاني',
  confirmed: 'اتأكدت',
  cancelled_by_company: 'الشركة لغت المقابلة',
  cancelled_by_candidate: 'إنت اعتذرت عن المقابلة',
  attended: 'المقابلة اتعملت',
  no_show: 'اتسجّل إنك ماحضرتش',
};
export const candidateInterviewStatusLabel = (c: string): string => CANDIDATE_INTERVIEW_STATUS[c] ?? c;

const ABSENCE_RESPONSE: Record<string, string> = {
  attended: 'أنا حضرت المقابلة',
  company_changed: 'الشركة غيّرت الميعاد أو المكان',
  emergency: 'حصلت لي ظرف طارئ',
  other: 'سبب تاني',
};
export const absenceResponseLabel = (c: string): string => ABSENCE_RESPONSE[c] ?? c;
const INTERVIEW: Record<string, string> = {
  proposed: 'مواعيد مقترحة، مستنيين رد المرشح',
  confirmed: 'المرشح أكّد',
  reschedule_requested: 'المرشح طلب ميعاد تاني',
  cancelled_by_candidate: 'المرشح لغى',
  cancelled_by_company: 'الشركة لغت',
  attended: 'حضر',
  no_show: 'ماحضرش',
};
export const interviewStatusLabel = (c: string): string => INTERVIEW[c] ?? c;

const dateTime = new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo' });
export const dateTimeLabel = (iso: string | null | undefined): string | null => (iso ? dateTime.format(new Date(iso)) : null);

/** "2026-12-20T14:30" typed as Cairo time (datetime-local has no zone) as an exact moment. null when it is not a date. */
export function cairoLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Cairo's offset at that moment (+2 in winter, +3 in summer time), found by asking the formatter what Cairo time `asUtc` is.
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(asUtc));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const shown = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  const offset = shown - asUtc;
  const t = asUtc - offset;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const SUB: Record<string, string> = { trial: 'تجريبي', active: 'شغّال', grace: 'فترة سماح', lapsed: 'منتهي', deleted: 'محذوف' };
const VERIF: Record<string, string> = {
  not_submitted: 'لسه ماتقدّمش للتوثيق',
  pending: 'في انتظار المراجعة',
  verified: 'موثّقة',
  needs_correction: 'محتاج تصحيح',
  rejected: 'مرفوض',
};
const APPEAL: Record<string, string> = { submitted: 'اتقدّم', in_review: 'قيد المراجعة', accepted: 'اتقبل', rejected: 'اترفض' };
const HIDE: Record<string, string> = { restored: 'اتعاد نشرها', kept_hidden: 'فضلت مخفية' };
export const subscriptionStatusLabel = (c: string): string => SUB[c] ?? c;
export const verificationLabel = (c: string): string => VERIF[c] ?? c;
export const appealStatusLabel = (c: string): string => APPEAL[c] ?? c;
export const hideDecisionLabel = (c: string | null): string => (c ? (HIDE[c] ?? c) : 'مستنيين قرار الإدارة');

const TEAM_ROLES: Record<string, string> = { company_owner: 'صاحب الشركة', recruiter: 'مسؤول توظيف', dept_manager: 'مدير قسم' };
export const teamRoleLabel = (r: string): string => TEAM_ROLES[r] ?? r;
const TEAM_STATUS: Record<string, string> = { invited: 'الدعوة اتبعتت', active: 'شغّال', disabled: 'موقوف' };
export const teamStatusLabel = (s: string): string => TEAM_STATUS[s] ?? s;
// Only the API's own result: the page never decides "success" itself.
const HIRE_RESULTS: Record<string, string> = {
  pending: 'لسه مستني تقييم الـ 90 يوم',
  not_retained: 'مكمّلش',
  retained_successful: 'كمّل وناجح',
  retained_not_successful: 'كمّل وغير ناجح',
  not_measurable: 'مش قابل للقياس',
};
export const hireResultLabel = (r: string): string => HIRE_RESULTS[r] ?? r;

/** Why an admin returned a job. The API takes any short code; these are the ones this app sends. */
export const JOB_RETURN_REASONS: Record<string, string> = {
  unclear: 'الإعلان مش واضح',
  missing_info: 'بيانات ناقصة',
  misleading: 'مرتب أو شغل غير الحقيقي',
  discrimination: 'شروط فيها تمييز أو مخالفة للقانون',
  asks_for_money: 'بيطلب فلوس أو بيانات حساسة من المتقدّم',
  duplicate: 'وظيفة مكررة',
  other: 'سبب تاني',
};
export const jobReturnReasonLabel = (c: string): string => JOB_RETURN_REASONS[c] ?? c;

const REVIEW_FLAGS: Record<string, string> = {
  no_working_hours_times: 'مفيش مواعيد شغل',
  no_must_requirements: 'مفيش شرط أساسي',
  salary_hidden_from_ad: 'المرتب مخفي من الإعلان',
  company_not_verified: 'الشركة مش موثّقة',
};
export const reviewFlagLabel = (c: string): string => REVIEW_FLAGS[c] ?? c;

export const REPORT_REASONS: Record<string, string> = {
  money_request: 'طلب فلوس أو رسوم',
  sensitive_data_request: 'طلب بيانات حساسة (بطاقة أو بنك)',
  fake_job: 'وظيفة وهمية أو مش موجودة',
  discriminatory: 'تمييز أو شروط غير قانونية',
  misleading: 'مضللة (المرتب أو الشغل غير الحقيقي)',
  other: 'سبب تاني',
};
const OTHER_REPORT_REASONS: Record<string, string> = { fake_data: 'بيانات مزيفة', inappropriate_behavior: 'سلوك غير لائق' };
export const reportReasonLabel = (c: string): string => REPORT_REASONS[c] ?? OTHER_REPORT_REASONS[c] ?? c;

/** The appeals a candidate can open from their applications. A data correction needs the profile screens (not built yet). */
export const CANDIDATE_APPEAL_KINDS: Record<string, string> = {
  human_review: 'عايز إنسان يراجع طلبي',
  result_dispute: 'معترض على النتيجة',
};
const OTHER_APPEAL_KINDS: Record<string, string> = { data_correction: 'تصحيح بيانات', transcription_error: 'خطأ في التفريغ' };
export const appealKindLabel = (c: string): string => CANDIDATE_APPEAL_KINDS[c] ?? OTHER_APPEAL_KINDS[c] ?? c;

export const JOB_SEARCH: Record<string, string> = {
  immediate: 'متاح فورًا',
  open_to_offers: 'مفتوح للعروض',
  not_looking: 'مش بدوّر دلوقتي',
};
export const FACT_TYPES: Record<string, string> = {
  experience: 'خبرة',
  education: 'تعليم',
  skill: 'مهارة',
  language: 'لغة',
  certificate: 'شهادة',
  location: 'مكان',
  expected_salary: 'المرتب المتوقع',
  availability: 'متاح من',
  other: 'معلومة تانية',
};
export const FACT_STATUS: Record<string, string> = {
  extracted: 'مستنية تأكيدك',
  candidate_confirmed: 'أكدتها',
  candidate_corrected: 'صححتها',
  verified: 'متحقق منها',
  disputed: 'عليها اعتراض',
};
export const SETTING_LABELS: Record<string, string> = {
  weekly_application_limit: 'أقصى تقديمات للمرشح في الأسبوع',
  default_shortlist_size: 'عدد القايمة المختصرة',
  coverage_threshold_pct: 'أقل نسبة تغطية (%)',
  data_refresh_months: 'تحديث بيانات المرشح كل (شهور)',
  inactive_delete_months: 'مسح الحساب الخامل بعد (شهور)',
  recording_retention_days: 'حفظ التسجيلات (أيام)',
  appeal_sla_working_days: 'مهلة الرد على الاعتراض (أيام عمل)',
  deletion_sla_days: 'مهلة مسح البيانات (أيام)',
  default_trial_days: 'الفترة التجريبية (أيام)',
  founding_trial_days: 'الفترة التجريبية للمؤسسين (أيام)',
  otp_ttl_seconds: 'صلاحية كود الدخول (ثواني)',
  otp_max_attempts: 'محاولات كود الدخول',
  otp_lock_minutes: 'قفل الكود (دقايق)',
  login_max_failures: 'محاولات دخول الموظف',
  login_lock_minutes: 'قفل الدخول (دقايق)',
};

export const VERIFICATION_LABELS: Record<string, string> = {
  not_submitted: 'لسه ما طلبتش التوثيق',
  pending: 'مستنية مراجعة التوثيق',
  verified: 'موثّقة',
  needs_correction: 'محتاجة تصحيح',
  rejected: 'التوثيق اترفض',
};
export const SUBSCRIPTION_LABELS: Record<string, string> = {
  trial: 'فترة تجريبية',
  active: 'شغّال',
  grace: 'في فترة السماح',
  lapsed: 'انتهى',
  deleted: 'اتلغى',
};
export const VERIFICATION_REASONS: Record<string, string> = {
  doc_expired: 'مستند منتهي',
  name_mismatch: 'الاسم مش مطابق',
  phone_not_company: 'التليفون مش بتاع الشركة',
  activity_not_suitable: 'النشاط مش مناسب',
  docs_unclear: 'المستندات مش واضحة',
  other: 'سبب تاني',
};
