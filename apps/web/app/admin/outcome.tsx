const PROBLEMS: Record<string, string> = {
  note_required: 'اكتب 10 حروف على الأقل.',
  number_required: 'اكتب رقم صحيح.',
  setting_out_of_range: 'الرقم برة الحدود المسموحة.',
  senior_admin_required: 'محتاجة مشرف أول.',
  confirm_required: 'علّم على التأكيد الأول.',
  forbidden: 'مالكش صلاحية للخطوة دي (محتاجة مشرف أول).',
  failed: 'حصل خطأ ومقدرناش نكمّل. جرّب تاني.',
};

/** What happened to the last decision, from the address. */
export function Outcome({ sp, done }: { sp: Record<string, string | string[] | undefined>; done: string }) {
  if (sp.done)
    return (
      <p className="notice" role="status">
        {done}
      </p>
    );
  if (typeof sp.problem !== 'string') return null;
  return (
    <p className="error" role="alert">
      {PROBLEMS[sp.problem] ?? `الخطوة اترفضت (${sp.problem}).`}
    </p>
  );
}
