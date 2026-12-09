import type { Context } from 'hono';

interface Mapped { status: number; message_ar: string }

// الكود الثابت (رسالة RAISE EXCEPTION في الداتابيز) ← حالة HTTP ورسالة عربي. المرجع: openapi-growth.yaml
const CODES: Record<string, Mapped> = {
  weekly_application_limit_reached: { status: 429, message_ar: 'خلّصت حصة التقديم لهذا الأسبوع. بتتجدد يوم السبت.' },
  job_not_open: { status: 410, message_ar: 'الوظيفة دي مش متاحة دلوقتي.' },
  subscription_inactive: { status: 402, message_ar: 'اشتراك الشركة منتهي.' },
  plan_open_jobs_limit: { status: 409, message_ar: 'وصلت للحد الأقصى للوظايف المفتوحة في باقتك.' },
  plan_team_limit: { status: 409, message_ar: 'وصلت للحد الأقصى لأعضاء الفريق في باقتك.' },
  company_not_verified: { status: 403, message_ar: 'الشركة لسه مش موثّقة.' },
  job_title_required: { status: 400, message_ar: 'اختار المسمى الوظيفي من القايمة.' },
  job_title_category_mismatch: { status: 400, message_ar: 'المسمى الوظيفي مش من نفس القطاع.' },
  documents_incomplete: { status: 409, message_ar: 'ارفع السجل التجاري والبطاقة الضريبية الأول.' },
  verification_not_requestable: { status: 409, message_ar: 'مينفعش تطلب التوثيق في الحالة دي.' },
  verification_not_pending: { status: 409, message_ar: 'الطلب مش في انتظار المراجعة.' },
  phone_call_required: { status: 409, message_ar: 'لازم مكالمة توثيق ناجحة قبل الاعتماد.' },
  reason_required: { status: 400, message_ar: 'لازم تكتب السبب.' },
  not_authenticated: { status: 401, message_ar: 'لازم تكون مسجّل دخول برقم موبايل موثّق.' },
  duplicate_report: { status: 409, message_ar: 'إنت بلّغت عن ده قبل كده.' },
  event_not_found: { status: 404, message_ar: 'مش موجود.' },
  candidate_not_found: { status: 404, message_ar: 'مش موجود.' },
  job_not_found: { status: 404, message_ar: 'مش موجود.' },
  company_not_found: { status: 404, message_ar: 'مش موجود.' },
  response_window_closed: { status: 409, message_ar: 'مهلة الرد خلصت.' },
  already_decided: { status: 409, message_ar: 'القرار اتاخد قبل كده.' },
  resolution_too_short: { status: 400, message_ar: 'اكتب السبب (10 حروف على الأقل).' },
  response_too_short: { status: 400, message_ar: 'اكتب الرد (10 حروف على الأقل).' },
  too_many_requests: { status: 429, message_ar: 'طلبات كتير. استنى شوية وحاول تاني.' },
  invalid_phone: { status: 400, message_ar: 'رقم الموبايل مش صح.' },
  purpose_not_supported: { status: 400, message_ar: 'العملية دي مش متاحة لسه.' },
  forbidden: { status: 403, message_ar: 'مالكش صلاحية.' },
  // Phase 3, jobs (migration 018)
  job_not_pending_review: { status: 409, message_ar: 'الوظيفة مش في انتظار المراجعة.' },
  job_not_closable: { status: 409, message_ar: 'الوظيفة دي مقفولة أو منتهية خلاص.' },
  invalid_decision: { status: 400, message_ar: 'القرار مش صح.' },
  // Phase 3, applying (migration 019)
  idempotency_key_reused: { status: 409, message_ar: 'المفتاح ده اتستخدم قبل كده لطلب تاني.' },
  application_not_found: { status: 404, message_ar: 'مش موجود.' },
  application_not_withdrawable: { status: 409, message_ar: 'الطلب ده مينفعش يتسحب في حالته دي.' },
  consent_withdrawal_is_final: { status: 409, message_ar: 'الموافقة دي اتسحبت قبل كده.' },
  salary_exception_required: { status: 409, message_ar: 'المرتب «يتحدد في المقابلة» محتاج موافقة على طلب استثناء الأول.' },
};

export class HttpError extends Error {
  constructor(public status: number, public code: string, public message_ar: string) { super(code); }
}
export const forbidden = () => new HttpError(403, 'forbidden', CODES.forbidden!.message_ar);
export const unauthorized = () => new HttpError(401, 'unauthorized', 'سجّل دخول الأول.');

export function sendError(c: Context, err: unknown): Response {
  const e = err as { code?: string; message?: string; status?: number; issues?: unknown };
  let status = 500, code = 'internal_error', message_ar = 'حصل خطأ عندنا. جرّب تاني.';
  if (err instanceof HttpError) { status = err.status; code = err.code; message_ar = err.message_ar; }
  else if (e.issues) { status = 400; code = 'invalid_input'; message_ar = 'البيانات المبعوتة مش صح.'; }
  else if (e.code === '42501' || /row-level security/i.test(e.message ?? '')) { status = 403; code = 'forbidden'; message_ar = CODES.forbidden!.message_ar; }
  else if (e.code === '23505') { status = 409; code = 'conflict'; message_ar = 'العملية دي اتعملت قبل كده.'; }
  else if (e.code === '23514' || e.code === '22P02' || e.code === '23502' || e.code === '23503') { status = 400; code = 'invalid_input'; message_ar = 'البيانات المبعوتة مش صح.'; }
  else if (e.code === 'P0001' || typeof e.message === 'string') {
    // نص الاستثناء بيبدأ بالكود الثابت، وممكن يتبعه تفاصيل بين قوسين
    const key = (e.message ?? '').split(/[\s(]/)[0] ?? '';
    const m = CODES[key];
    if (m) { status = m.status; code = key; message_ar = m.message_ar; }
  }
  if (e.status && e.status >= 400 && e.status < 500 && status === 500) {
    status = e.status; code = 'bad_request'; message_ar = 'الطلب مش صح.';
  }
  return problem(c, status, code, message_ar);
}

export function problem(c: Context, status: number, code: string, message_ar: string): Response {
  return c.newResponse(JSON.stringify({ type: 'about:blank', title: code, status, code, message_ar }), status as 400, {
    'content-type': 'application/problem+json',
  });
}
