const PROBLEMS: Record<string, string> = {
  title_required: 'اكتب المهمة.',
  document_required: 'اكتب اسم المستند.',
  reject_note_required: 'اكتب سبب الرفض.',
  rating_required: 'اختار التقييم.',
  targets_required: 'قول الأهداف اتحققت ولا لأ.',
  outcome_required: 'اختار القرار.',
  end_reason_required: 'اختار سبب الإنهاء.',
  probation_already_decided: 'القرار اتاخد قبل كده.',
  mentor_note: 'اختار التقييم واكتب ملاحظة 10 حروف على الأقل.',
  feedback_required: 'اكتب ملاحظتك على التسليم.',
  recommendation_short: 'اكتب التوصية (30 حرف على الأقل).',
  no_seats_left: 'مفيش أماكن فاضية.',
  talent_pool_consent_missing: 'المرشح لسه ما وافقش إنكم تحتفظوا ببياناته. هو اللي يوافق من «طلباتي».',
  talent_pool_not_in_plan: 'بنك المواهب مش في باقتكم.',
  forbidden: 'مالكش صلاحية للخطوة دي.',
  failed: 'حصل خطأ ومقدرناش نكمّل. جرّب تاني.',
};

export function EmployeeFlash({ sp, done }: { sp: Record<string, string | string[] | undefined>; done: string }) {
  if (sp.done)
    return (
      <p className="notice" role="status">
        {done}
      </p>
    );
  if (typeof sp.problem !== 'string') return null;
  return (
    <p className="error" role="alert">
      {PROBLEMS[sp.problem] ?? PROBLEMS.failed}
    </p>
  );
}
