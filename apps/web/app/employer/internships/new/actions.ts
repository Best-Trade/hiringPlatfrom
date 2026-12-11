'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api';
import { createInternship, listOpenPrograms, publishInternship, savePlan, type Outcome } from '../../../../lib/internships';
import { requireStaffToken } from '../../../../lib/staff-session';

export interface SetupState {
  error?: string;
}

const HERE = '/employer/internships/new';

/** Creates the draft with its learning plan; with "publish" it then publishes it. */
export async function setupAction(_prev: SetupState, form: FormData): Promise<SetupState> {
  const token = await requireStaffToken(HERE);
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const num = (k: string) => Number(text(k));
  const publish = form.get('intent') === 'publish';

  if (!text('program_id')) return { error: 'اختار الدفعة.' };
  if (text('title').length < 3) return { error: 'اكتب المسمى.' };
  if (text('description').length < 10) return { error: 'اكتب وصف التدريب.' };
  if (!(num('stipend_monthly') > 0)) return { error: 'اكتب المكافأة الشهرية. مفيش تدريب ببلاش.' };
  if (!text('mentor_staff_id')) return { error: 'اختار المدرب.' };
  if (text('mentor_background').length < 20) return { error: 'اكتب خبرة المدرب (20 حرف على الأقل).' };
  if (text('entry_task').length < 10) return { error: 'اكتب مهمة الدخول.' };
  const plan: Outcome[] = [1, 2, 3, 4]
    .map((n) => ({
      week_from: num(`from_${n}`),
      week_to: num(`to_${n}`),
      title: text(`goal_${n}`),
      deliverable: text(`deliverable_${n}`),
    }))
    .filter((o) => o.title || o.deliverable);
  if (plan.length < 3) return { error: 'خطة التعلّم محتاجة 3 مخرجات على الأقل.' };
  if (plan.some((o) => !o.title || o.deliverable.length < 10 || !(o.week_from >= 1 && o.week_to >= o.week_from))) {
    return { error: 'كل مخرج محتاج أسابيعه واسمه وهيتسلّم إيه (10 حروف على الأقل).' };
  }
  if (publish && form.get('commitment') !== 'on') return { error: 'لازم توافقوا على التزام المكافأة والإشراف.' };

  let outcome = 'saved=1';
  try {
    const programs = await listOpenPrograms(token);
    const program = programs.ok ? programs.data.find((p) => p.id === text('program_id')) : undefined;
    if (!program) return { error: 'الدفعة دي مش بتستقبل دلوقتي.' };
    const made = await createInternship(
      {
        program_id: program.id,
        // A program fixes these three: the internship must match them.
        category: program.category,
        starts_on: program.starts_on,
        weeks: program.weeks,
        title: text('title'),
        description: text('description'),
        workplace: text('workplace'),
        hours_per_week: num('hours_per_week'),
        seats: num('seats'),
        stipend_monthly: num('stipend_monthly'),
        stipend_method: text('stipend_method'),
        mentor_staff_id: text('mentor_staff_id'),
        mentor_hours_per_week: num('mentor_hours_per_week'),
        mentor_background: text('mentor_background'),
        entry_task: text('entry_task'),
        entry_task_minutes: num('entry_task_minutes'),
      },
      token,
    );
    if (!made.ok) {
      if (made.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(HERE)}`);
      return { error: made.problem.message_ar };
    }
    const planned = await savePlan(made.data.id, plan, token);
    if (!planned.ok) return { error: planned.problem.message_ar };
    if (publish) {
      const published = await publishInternship(made.data.id, token);
      // The draft is saved; say why it was not published.
      if (!published.ok) return { error: `اتحفظ كمسودة بس ما اتنشرش: ${published.problem.message_ar}` };
      outcome = 'published=1';
    }
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.' };
    throw e;
  }
  redirect(`/employer/internships?${outcome}`);
}
