import type { CompanyJob, JobBody } from './company';

// The job form: what the page shows, what the server action checks, and the body the API takes. The API checks the same rules and
// answers a generic 400 for any of them, so the form tells the person which field is wrong before sending.

export const MUST_ROWS = 5;
export const NICE_ROWS = 5;
export const QUESTION_ROWS = 5;

export type FormValues = Record<string, string | string[]>;

export const CATEGORY_LABELS: Record<string, string> = {
  social_media: 'سوشيال ميديا',
  content: 'محتوى',
  design: 'تصميم',
  performance_marketing: 'تسويق بالأداء',
  ai_automation: 'ذكاء اصطناعي وأتمتة',
  marketing: 'تسويق',
  admin_secretarial: 'إدارة وسكرتارية',
  office_management: 'إدارة مكتب',
  human_resources: 'موارد بشرية',
  accounting: 'محاسبة',
  sales: 'مبيعات',
  customer_service: 'خدمة عملاء',
};
export const CATEGORIES = Object.keys(CATEGORY_LABELS);
const EMPLOYMENT = ['full_time', 'part_time', 'freelance', 'internship'];
const WORKPLACE = ['onsite', 'remote', 'hybrid'];
const SHIFT = ['none', 'morning_evening', 'rotating'];
const BASIS = ['net', 'gross'];
const STRUCTURE = ['fixed', 'fixed_plus_commission'];
const QTYPES = ['yes_no', 'choice', 'text'];
const TIME = /^[0-2][0-9]:[0-5][0-9]$/;

/** ٠١٢٣ and ۰۱۲۳ become 0123, so a number typed on an Arabic keyboard still counts. */
export function toAsciiDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.');
}
const num = (s: string): number => (s.trim() === '' ? NaN : Number(toAsciiDigits(s).trim()));

export function formToValues(form: FormData): FormValues {
  const out: FormValues = {};
  for (const key of new Set([...form.keys()])) {
    if (key.startsWith('$ACTION')) continue;
    const all = form.getAll(key).map(String);
    out[key] = key === 'work_days' ? all : (all[0] ?? '');
  }
  return out;
}
const s = (v: FormValues, k: string): string => {
  const x = v[k];
  return (Array.isArray(x) ? (x[0] ?? '') : (x ?? '')).trim();
};
const on = (v: FormValues, k: string): boolean => s(v, k) === 'on';

export function jobToValues(j: CompanyJob): FormValues {
  const v: FormValues = {
    category: j.category,
    title: j.title,
    description: j.description ?? '',
    city: j.city,
    area: j.area ?? '',
    employment_type: j.employment_type,
    workplace: j.workplace,
    work_days: (j.schedule?.work_days ?? []).map(String),
    start_time: j.schedule?.start_time ?? '',
    end_time: j.schedule?.end_time ?? '',
    shift: j.schedule?.shift ?? 'none',
    weekly_hours: j.schedule?.weekly_hours === undefined ? '' : String(j.schedule.weekly_hours),
    salary_min: j.salary ? String(j.salary.min) : '',
    salary_max: j.salary ? String(j.salary.max) : '',
    salary_basis: j.salary?.basis ?? 'net',
    salary_structure: j.salary?.structure ?? 'fixed',
    salary_show_in_ad: j.salary?.show_in_ad ? 'on' : '',
    confidential: j.confidential ? 'on' : '',
    shortlist_size: String(j.shortlist_size ?? 5),
    job_title_id: j.job_title_id ?? '',
    track: j.track ?? 'standard',
  };
  let m = 0;
  let n = 0;
  for (const r of j.requirements ?? []) {
    if (r.kind === 'must' && m < MUST_ROWS) {
      m++;
      v[`must_${m}`] = r.text;
      v[`must_${m}_uncertain`] = r.is_uncertain ? 'on' : '';
    } else if (r.kind === 'nice' && n < NICE_ROWS) {
      n++;
      v[`nice_${n}`] = r.text;
    }
  }
  (j.screening_questions ?? []).slice(0, QUESTION_ROWS).forEach((q, i) => {
    v[`q_${i + 1}_type`] = q.qtype;
    v[`q_${i + 1}_prompt`] = q.prompt;
    v[`q_${i + 1}_options`] = (q.options ?? []).join('\n');
    v[`q_${i + 1}_required`] = q.required ? 'on' : '';
  });
  return v;
}

export type Parsed = { ok: true; body: JobBody } | { ok: false; errors: Record<string, string> };

export function parseJobForm(v: FormValues): Parsed {
  const e: Record<string, string> = {};
  const category = s(v, 'category');
  if (!CATEGORIES.includes(category)) e.category = 'اختار القطاع.';
  const title = s(v, 'title');
  if (!title) e.title = 'اكتب مسمى الوظيفة.';
  else if (title.length > 120) e.title = 'المسمى أطول من 120 حرف.';
  const description = s(v, 'description');
  if (!description) e.description = 'اكتب وصف الوظيفة.';
  else if (description.length > 5000) e.description = 'الوصف أطول من 5000 حرف.';
  const city = s(v, 'city');
  if (!city) e.city = 'اكتب المدينة.';
  const employment = s(v, 'employment_type');
  if (!EMPLOYMENT.includes(employment)) e.employment_type = 'اختار نوع التوظيف.';
  const workplace = s(v, 'workplace');
  if (!WORKPLACE.includes(workplace)) e.workplace = 'اختار مكان الشغل.';

  const days = (Array.isArray(v.work_days) ? v.work_days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (days.length === 0) e.work_days = 'اختار يوم شغل واحد على الأقل.';
  const start = s(v, 'start_time');
  const end = s(v, 'end_time');
  if ((start && !TIME.test(start)) || (end && !TIME.test(end)) || Boolean(start) !== Boolean(end))
    e.times = 'اكتب ميعاد البداية والنهاية مع بعض، أو سيبهم الاتنين فاضيين.';
  const hours = num(s(v, 'weekly_hours'));
  if (!(hours > 0 && hours <= 84)) e.weekly_hours = 'ساعات الأسبوع لازم تكون من 1 لـ 84.';
  const shift = s(v, 'shift') || 'none';
  if (!SHIFT.includes(shift)) e.shift = 'نظام الورديات مش صح.';

  const min = num(s(v, 'salary_min'));
  const max = num(s(v, 'salary_max'));
  if (!(min > 0 && min <= 10_000_000)) e.salary_min = 'اكتب أقل مرتب.';
  if (!(max > 0 && max <= 10_000_000)) e.salary_max = 'اكتب أعلى مرتب.';
  else if (min > 0 && max < min) e.salary_max = 'أعلى مرتب أقل من أقل مرتب.';
  const basis = s(v, 'salary_basis');
  if (!BASIS.includes(basis)) e.salary_basis = 'اختار صافي ولا إجمالي.';
  const structure = s(v, 'salary_structure') || 'fixed';
  if (!STRUCTURE.includes(structure)) e.salary_structure = 'شكل المرتب مش صح.';

  const size = num(s(v, 'shortlist_size') || '5');
  if (!(Number.isInteger(size) && size >= 1 && size <= 50)) e.shortlist_size = 'حجم القايمة المختصرة من 1 لـ 50.';

  const requirements: JobBody['requirements'] = [];
  for (let i = 1; i <= MUST_ROWS; i++) {
    const t = s(v, `must_${i}`);
    if (!t) continue;
    if (t.length > 300) e[`must_${i}`] = 'الشرط أطول من 300 حرف.';
    requirements.push({ kind: 'must', text: t, is_uncertain: on(v, `must_${i}_uncertain`) });
  }
  for (let i = 1; i <= NICE_ROWS; i++) {
    const t = s(v, `nice_${i}`);
    if (!t) continue;
    if (t.length > 300) e[`nice_${i}`] = 'الشرط أطول من 300 حرف.';
    requirements.push({ kind: 'nice', text: t, is_uncertain: false });
  }

  const questions: NonNullable<JobBody['screening_questions']> = [];
  for (let i = 1; i <= QUESTION_ROWS; i++) {
    const prompt = s(v, `q_${i}_prompt`);
    if (!prompt) continue;
    const qtype = s(v, `q_${i}_type`) || 'yes_no';
    if (!QTYPES.includes(qtype)) e[`q_${i}`] = 'نوع السؤال مش صح.';
    if (prompt.length > 300) e[`q_${i}`] = 'السؤال أطول من 300 حرف.';
    const required = on(v, `q_${i}_required`);
    if (qtype === 'choice') {
      const options = s(v, `q_${i}_options`)
        .split('\n')
        .map((o) => o.trim())
        .filter(Boolean);
      if (options.length < 2 || options.length > 10) e[`q_${i}`] = 'سؤال الاختيار محتاج من 2 لـ 10 اختيارات، كل واحد في سطر.';
      questions.push({ qtype: 'choice', prompt, options, required });
    } else questions.push({ qtype: qtype as 'yes_no' | 'text', prompt, required });
  }

  if (Object.keys(e).length) return { ok: false, errors: e };
  const titleId = s(v, 'job_title_id');
  return {
    ok: true,
    body: {
      category,
      job_title_id: titleId || null,
      title,
      description,
      city,
      area: s(v, 'area') || null,
      employment_type: employment,
      workplace,
      schedule: {
        work_days: [...new Set(days)].sort((a, b) => a - b),
        ...(start ? { start_time: start, end_time: end } : {}),
        shift,
        weekly_hours: hours,
      },
      salary: { min, max, basis, structure, show_in_ad: on(v, 'salary_show_in_ad') },
      confidential: on(v, 'confidential'),
      track: s(v, 'track') === 'pilot' ? 'pilot' : 'standard',
      shortlist_size: size,
      requirements,
      screening_questions: questions,
    },
  };
}
