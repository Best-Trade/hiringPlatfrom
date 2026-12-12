/**
 * Every error code the API answers with, its HTTP status and the Arabic message the user sees. One place, so a message is
 * written once and a code always answers with the same status. Codes raised by the database (RAISE EXCEPTION '<code> ...')
 * are looked up here too. Reference: specs/openapi/openapi.yaml and openapi-growth.yaml.
 */
interface Entry {
  status: number;
  message_ar: string;
}

const NOT_FOUND = 'مش موجود.';
const BAD_REQUEST = 'الطلب مش صح.';

export const ERRORS = {
  // Generic
  bad_request: { status: 400, message_ar: BAD_REQUEST },
  invalid_input: { status: 400, message_ar: 'البيانات المبعوتة مش صح.' },
  unauthorized: { status: 401, message_ar: 'سجّل دخول الأول.' },
  forbidden: { status: 403, message_ar: 'مالكش صلاحية.' },
  not_found: { status: 404, message_ar: NOT_FOUND },
  conflict: { status: 409, message_ar: 'العملية دي اتعملت قبل كده.' },
  file_type_not_allowed: { status: 422, message_ar: 'الملف لازم يكون PDF أو صورة JPG أو PNG.' },
  too_many_documents: { status: 409, message_ar: 'رفعتوا مستندات كتير. كلّمونا.' },
  files_unavailable: { status: 503, message_ar: 'رفع الملفات مش متاح دلوقتي.' },
  payload_too_large: { status: 413, message_ar: 'الطلب كبير أوي.' },
  too_many_requests: { status: 429, message_ar: 'طلبات كتير. استنى شوية وحاول تاني.' },
  internal_error: { status: 500, message_ar: 'حصل خطأ عندنا. جرّب تاني.' },

  // Identity (auth)
  session_revoked: { status: 401, message_ar: 'الحساب ده مابقاش له صلاحية. سجّل دخول تاني.' },
  invalid_credentials: { status: 401, message_ar: 'الإيميل أو الباسورد غلط، أو الحساب مقفول مؤقتًا. حاول تاني بعد شوية.' },
  totp_required: { status: 401, message_ar: 'اكتب كود التطبيق (6 أرقام).' },
  totp_not_set_up: { status: 401, message_ar: 'التحقق بخطوتين مش متفعّل للحساب ده. كلّم مسؤول المنصة.' },
  otp_locked: { status: 429, message_ar: 'جرّبت كتير. استنى 10 دقايق وحاول تاني.' },
  otp_expired: { status: 401, message_ar: 'الكود انتهى. اطلب كود جديد.' },
  otp_invalid: { status: 401, message_ar: 'الكود غلط.' },
  invalid_refresh: { status: 401, message_ar: 'سجّل دخول تاني.' },
  not_authenticated: { status: 401, message_ar: 'لازم تكون مسجّل دخول برقم موبايل موثّق.' },
  invalid_phone: { status: 400, message_ar: 'رقم الموبايل مش صح.' },
  purpose_not_supported: { status: 400, message_ar: 'العملية دي مش متاحة لسه.' },

  // Subscriptions and companies
  subscription_inactive: { status: 402, message_ar: 'اشتراك الشركة منتهي.' },
  plan_open_jobs_limit: { status: 409, message_ar: 'وصلت للحد الأقصى للوظايف المفتوحة في باقتك.' },
  plan_team_limit: { status: 409, message_ar: 'وصلت للحد الأقصى لأعضاء الفريق في باقتك.' },
  company_not_verified: { status: 403, message_ar: 'الشركة لسه مش موثّقة.' },
  company_not_found: { status: 404, message_ar: NOT_FOUND },
  documents_incomplete: { status: 409, message_ar: 'ارفع السجل التجاري والبطاقة الضريبية الأول.' },
  verification_not_requestable: { status: 409, message_ar: 'مينفعش تطلب التوثيق في الحالة دي.' },
  verification_not_pending: { status: 409, message_ar: 'الطلب مش في انتظار المراجعة.' },
  phone_call_required: { status: 409, message_ar: 'لازم مكالمة توثيق ناجحة قبل الاعتماد.' },

  // Jobs (migration 018)
  job_not_found: { status: 404, message_ar: NOT_FOUND },
  job_not_open: { status: 410, message_ar: 'الوظيفة دي مش متاحة دلوقتي.' },
  job_title_required: { status: 400, message_ar: 'اختار المسمى الوظيفي من القايمة.' },
  job_title_category_mismatch: { status: 400, message_ar: 'المسمى الوظيفي مش من نفس القطاع.' },
  job_not_editable: { status: 409, message_ar: 'الوظيفة دي مينفعش تتعدل في حالتها دي.' },
  job_requirements_locked: {
    status: 409,
    message_ar: 'فيه متقدمين خلاص، فالشروط والأسئلة مابقتش تتغير. اقفل الوظيفة واعمل واحدة جديدة.',
  },
  job_not_draft: { status: 409, message_ar: 'الوظيفة لازم تكون مسودة عشان تتبعت للمراجعة.' },
  job_not_pending_review: { status: 409, message_ar: 'الوظيفة مش في انتظار المراجعة.' },
  job_not_closable: { status: 409, message_ar: 'الوظيفة دي مقفولة أو منتهية خلاص.' },
  salary_exception_required: { status: 409, message_ar: 'المرتب «يتحدد في المقابلة» محتاج موافقة على طلب استثناء الأول.' },
  invalid_decision: { status: 400, message_ar: 'القرار مش صح.' },
  reason_required: { status: 400, message_ar: 'لازم تكتب السبب.' },

  // Applications (migrations 013, 014, 019)
  weekly_application_limit_reached: { status: 429, message_ar: 'خلّصت حصة التقديم لهذا الأسبوع. بتتجدد يوم السبت.' },
  already_applied: { status: 409, message_ar: 'إنت قدّمت على الوظيفة دي قبل كده.' },
  idempotency_key_reused: { status: 409, message_ar: 'المفتاح ده اتستخدم قبل كده لطلب تاني.' },
  application_not_found: { status: 404, message_ar: NOT_FOUND },
  application_not_withdrawable: { status: 409, message_ar: 'الطلب ده مينفعش يتسحب في حالته دي.' },
  candidate_not_found: { status: 404, message_ar: NOT_FOUND },
  // The company's side (migration 020)
  stage_change_not_allowed: { status: 409, message_ar: 'مينفعش تنقل الطلب للمرحلة دي من حالته الحالية.' },
  invalid_reason: { status: 400, message_ar: 'اختار سبب من القايمة.' },
  note_too_long: { status: 400, message_ar: 'الملاحظة طويلة أوي (1000 حرف بالكتير).' },
  bulk_size_invalid: { status: 400, message_ar: 'اختار من 1 لـ 100 طلب، من غير تكرار.' },
  bulk_operation_not_found: { status: 404, message_ar: NOT_FOUND },
  undo_expired: { status: 409, message_ar: 'وقت التراجع (30 ثانية) خلص.' },
  already_undone: { status: 409, message_ar: 'اتعمل تراجع عن النقل ده قبل كده.' },
  contact_locked: { status: 409, message_ar: 'بيانات التواصل بتتفتح بعد ما المرشح يدخل القايمة المختصرة.' },
  // Offers and new employees (migration 002)
  offer_not_found: { status: 404, message_ar: NOT_FOUND },
  offer_link_invalid: { status: 404, message_ar: 'اللينك ده انتهى أو مش صحيح.' },
  offer_not_draft: { status: 409, message_ar: 'العرض ده اتبعت قبل كده.' },
  offer_locked_after_send: { status: 409, message_ar: 'العرض اتبعت ومينفعش يتعدل.' },
  offer_already_closed: { status: 409, message_ar: 'العرض ده اتقفل قبل كده.' },
  offer_not_withdrawable: { status: 409, message_ar: 'العرض ده مينفعش يتسحب.' },
  application_not_ready_for_offer: { status: 422, message_ar: 'الطلب لسه مش في مرحلة تسمح بعرض.' },
  external_employee_limit_reached: { status: 402, message_ar: 'وصلتوا للحد المجاني للموظفين من بره المنصة.' },
  document_not_uploaded_yet: { status: 422, message_ar: 'الموظف لسه ما رفعش المستند.' },
  reject_note_required: { status: 422, message_ar: 'اكتب سبب رفض المستند.' },
  item_status_not_allowed: { status: 422, message_ar: 'الحالة دي مش مناسبة للبند ده.' },
  item_not_found: { status: 404, message_ar: NOT_FOUND },
  item_not_uploadable: { status: 409, message_ar: 'البند ده مش مستني مستند.' },
  document_not_available: { status: 404, message_ar: 'مفيش مستند متاح. يا إما ما اترفعش، يا إما اتمسح بعد مدة الاحتفاظ.' },
  not_allowed_sensitive_document: { status: 403, message_ar: 'المستند ده حساس، وبيفتحه صاحب الشركة أو مسؤول التوظيف بس.' },
  end_reason_required: { status: 422, message_ar: 'اختار سبب الإنهاء.' },
  no_probation_for_employee: { status: 422, message_ar: 'الموظف ده مالوش فترة تجربة.' },
  employee_not_in_probation: { status: 409, message_ar: 'الموظف ده مش في فترة تجربة.' },
  probation_already_decided: { status: 409, message_ar: 'القرار اتاخد قبل كده.' },
  // Talent pool (migration 001)
  talent_pool_not_in_plan: { status: 403, message_ar: 'بنك المواهب مش في باقتكم.' },
  talent_pool_consent_missing: { status: 409, message_ar: 'المرشح لسه ما وافقش إنكم تحتفظوا ببياناته.' },
  // Internships (migration 003)
  internship_not_open: { status: 410, message_ar: 'التدريب ده مش مفتوح للتقديم.' },
  application_not_acceptable: { status: 409, message_ar: 'حالة الطلب مش بتسمح بكده.' },
  no_seats_left: { status: 409, message_ar: 'مفيش أماكن فاضية.' },
  repeat_internship_needs_admin_exception: { status: 409, message_ar: 'المتدرب ده اتدرب عندكم في نفس التخصص قبل كده.' },
  placement_not_found: { status: 404, message_ar: NOT_FOUND },
  placement_not_active: { status: 422, message_ar: 'التدريب ده مش شغال دلوقتي.' },
  terms_already_handled: { status: 409, message_ar: 'وافقت على الشروط قبل كده.' },
  payment_not_found: { status: 404, message_ar: NOT_FOUND },
  payment_not_markable: { status: 409, message_ar: 'الدفعة دي مينفعش تتعلّم مدفوعة.' },
  payment_already_closed: { status: 422, message_ar: 'الدفعة دي اتقفلت.' },
  payment_not_due_yet: { status: 422, message_ar: 'ميعاد الدفعة لسه ما جاش.' },
  outcome_not_in_plan: { status: 422, message_ar: 'المخرج ده مش في خطة التعلّم.' },
  recommendation_required: { status: 422, message_ar: 'اكتب التوصية (30 حرف على الأقل).' },
  internship_not_found: { status: 404, message_ar: NOT_FOUND },
  internship_not_editable: { status: 409, message_ar: 'التدريب ده اتنشر ومينفعش يتعدل.' },
  company_internships_on_hold: { status: 422, message_ar: 'نشر التدريبات موقوف لشركتكم لحد ما البلاغ يتراجع.' },
  company_commitment_required: { status: 422, message_ar: 'لازم توافقوا على التزام المكافأة والإشراف.' },
  learning_plan_needs_3_outcomes: { status: 422, message_ar: 'خطة التعلّم محتاجة 3 مخرجات على الأقل.' },
  learning_outcome_outside_duration: { status: 422, message_ar: 'فيه مخرج أسابيعه برة مدة التدريب.' },
  mentor_must_be_active_company_staff: { status: 422, message_ar: 'المدرب لازم يكون من فريقكم وحسابه شغال.' },
  stipend_below_platform_minimum: { status: 422, message_ar: 'المكافأة أقل من الحد الأدنى للمنصة.' },
  open_internships_not_enabled: { status: 422, message_ar: 'التدريب لازم يكون جوه دفعة.' },
  program_not_recruiting: { status: 422, message_ar: 'الدفعة دي مش بتستقبل دلوقتي.' },
  internship_must_match_program: { status: 422, message_ar: 'القطاع وتاريخ البداية والمدة لازم يطابقوا الدفعة.' },
  program_full: { status: 422, message_ar: 'الدفعة اكتملت.' },
  // Interviews by SMS link (migrations 012, 021)
  link_invalid: { status: 410, message_ar: 'اللينك ده انتهى أو مش صحيح.' },
  interview_not_found: { status: 404, message_ar: NOT_FOUND },
  interview_needs_shortlist: { status: 409, message_ar: 'المقابلة بتتحدد للي في القايمة المختصرة بس.' },
  interview_already_active: { status: 409, message_ar: 'فيه مقابلة مفتوحة للطلب ده. الغيها الأول لو عايز مواعيد جديدة.' },
  invalid_slots: { status: 400, message_ar: 'المواعيد مش صح: من 1 لـ 6 مواعيد جاية، كل واحد 4 ساعات بالكتير ومن غير تكرار.' },
  invalid_location: { status: 400, message_ar: 'اكتب مكان المقابلة.' },
  invalid_confirm_deadline: { status: 400, message_ar: 'آخر ميعاد للتأكيد لازم يكون جاي وقبل أول ميعاد.' },
  interview_not_open: { status: 409, message_ar: 'المقابلة دي مابقتش مفتوحة للتعديل.' },
  confirm_deadline_passed: { status: 409, message_ar: 'آخر ميعاد للتأكيد عدّى.' },
  invalid_slot: { status: 400, message_ar: 'اختار ميعاد من المواعيد المعروضة.' },
  slot_passed: { status: 409, message_ar: 'الميعاد ده عدّى. اختار ميعاد تاني.' },
  invalid_action: { status: 400, message_ar: BAD_REQUEST },
  interview_not_confirmed: { status: 422, message_ar: 'المرشح لسه ماأكدش المقابلة.' },
  interview_not_started: { status: 422, message_ar: 'المقابلة لسه مابدأتش.' },
  apology_window_closed: { status: 409, message_ar: 'الاعتذار من اللينك متاح لحد ساعتين قبل المقابلة. كلّم الشركة مباشرة.' },
  reason_too_long: { status: 400, message_ar: 'السبب طويل أوي (500 حرف بالكتير).' },
  invalid_attendance: { status: 400, message_ar: BAD_REQUEST },
  invalid_response: { status: 400, message_ar: 'اختار رد من القايمة.' },
  already_answered: { status: 409, message_ar: 'إنت رديت قبل كده.' },
  // A single application the database refused (A13). The batch route puts the same codes in `reason`.
  rejected: { status: 422, message_ar: 'الطلب اترفض.' },
  consent_required: { status: 422, message_ar: 'لازم توافق على معالجة طلبات التقديم الأول.' },
  consent_version_required: { status: 422, message_ar: 'لازم توافق على نص الموافقة وسياسة الخصوصية الساريين.' },
  consent_text_not_current: { status: 422, message_ar: 'نص الموافقة اتحدّث. راجعه ووافق تاني.' },
  policy_version_not_current: { status: 422, message_ar: 'سياسة الخصوصية اتحدّثت. راجعها ووافق تاني.' },
  answers_missing: { status: 422, message_ar: 'فيه أسئلة إجبارية لسه ماجاوبتش عليها.' },
  answers_invalid: { status: 422, message_ar: 'فيه إجابات مش مظبوطة.' },

  // Consents
  consent_purpose_not_available: { status: 422, message_ar: 'الموافقة دي مش متاحة لسه.' },
  consent_already_withdrawn: { status: 409, message_ar: 'الموافقة دي اتسحبت قبل كده.' },
  consent_withdrawal_is_final: { status: 409, message_ar: 'الموافقة دي اتسحبت قبل كده.' },

  plan_not_found: { status: 404, message_ar: 'الباقة دي مش موجودة.' },
  invalid_trial_days: { status: 400, message_ar: 'عدد أيام التجربة مش صح.' },
  invalid_payment: { status: 400, message_ar: 'بيانات الدفع مش صح.' },
  phone_required: { status: 400, message_ar: 'اكتب الرقم اللي اتكلمت عليه.' },
  document_not_found: { status: 404, message_ar: NOT_FOUND },
  complaint_not_found: { status: 404, message_ar: NOT_FOUND },

  // Trust and safety
  duplicate_report: { status: 409, message_ar: 'إنت بلّغت عن ده قبل كده.' },
  event_not_found: { status: 404, message_ar: NOT_FOUND },
  response_window_closed: { status: 409, message_ar: 'مهلة الرد خلصت.' },
  already_decided: { status: 409, message_ar: 'القرار اتاخد قبل كده.' },
  resolution_too_short: { status: 400, message_ar: 'اكتب السبب (10 حروف على الأقل).' },
  response_too_short: { status: 400, message_ar: 'اكتب الرد (10 حروف على الأقل).' },

  // Pilot operations (batch 9)
  job_gone: { status: 410, message_ar: 'الوظيفة دي انتهت أو اتقفلت.' },
  invalid_lead: { status: 400, message_ar: 'اكتب اسم الشركة واسمك واللي محتاجه.' },
  invalid_company: { status: 400, message_ar: 'بيانات الشركة أو صاحبها مش كاملة.' },
  email_taken: { status: 409, message_ar: 'الإيميل ده مستخدم لحساب تاني.' },
  lead_not_found: { status: 404, message_ar: NOT_FOUND },
  staff_not_found: { status: 404, message_ar: NOT_FOUND },
  invalid_token_hash: { status: 500, message_ar: 'حصل خطأ عندنا. جرّب تاني.' },
  setup_link_invalid: { status: 410, message_ar: 'اللينك ده مش شغال أو انتهى. اطلب لينك جديد من مسؤول المنصة.' },
  decision_not_allowed: { status: 422, message_ar: 'القرار النهائي بيتاخد بعد القايمة المختصرة.' },
  start_date_required: { status: 422, message_ar: 'اكتب تاريخ بداية الشغل.' },
  start_date_invalid: { status: 422, message_ar: 'تاريخ بداية الشغل مش مناسب.' },
  fact_change_not_allowed: { status: 403, message_ar: 'المعلومة دي اتأكدت من فريقنا ومينفعش تتغير من هنا.' },
  fact_not_found: { status: 404, message_ar: NOT_FOUND },

  // Privacy and admin (batch 10)
  appeal_not_found: { status: 404, message_ar: NOT_FOUND },
  appeal_kind_not_available: { status: 422, message_ar: 'النوع ده من الاعتراضات لسه مش متاح.' },
  appeal_body_invalid: { status: 400, message_ar: 'اكتب سبب الاعتراض (10 حروف على الأقل).' },
  appeal_already_open: { status: 409, message_ar: 'عندك اعتراض مفتوح على نفس الحاجة. هنرد عليك قريب.' },
  appeal_closed: { status: 409, message_ar: 'الاعتراض ده اتقفل.' },
  deletion_not_found: { status: 404, message_ar: NOT_FOUND },
  deletion_not_open: { status: 409, message_ar: 'طلب المسح ده اتنفذ أو اتقفل.' },
  senior_admin_required: { status: 403, message_ar: 'العملية دي محتاجة مسؤول أعلى.' },
  second_admin_required: { status: 403, message_ar: 'تعليق شركة محتاج موافقة مسؤول تاني.' },
  approval_not_needed: { status: 400, message_ar: 'العملية دي مش محتاجة موافقة.' },
  invalid_target: { status: 400, message_ar: 'نوع الهدف مش مناسب للإجراء ده.' },
  action_not_supported: { status: 422, message_ar: 'الإجراء ده بيتعمل من مكان تاني.' },
  action_not_applicable: { status: 409, message_ar: 'الحالة الحالية مش مناسبة للإجراء ده.' },
  action_not_found: { status: 404, message_ar: NOT_FOUND },
  already_reverted: { status: 409, message_ar: 'الإجراء ده اترجع فيه قبل كده.' },
  unknown_setting: { status: 400, message_ar: 'إعداد مش معروف.' },
  setting_out_of_range: { status: 400, message_ar: 'القيمة برا الحدود المسموحة.' },
} as const satisfies Record<string, Entry>;

export type ErrorCode = keyof typeof ERRORS;

export function isErrorCode(code: string): code is ErrorCode {
  return Object.hasOwn(ERRORS, code);
}
