'use client';

import { startTransition, useActionState, type FormEvent } from 'react';
import { PAY_METHODS, type Program } from '../../../../lib/internships';
import { setupAction, type SetupState } from './actions';

export function SetupForm({ programs, mentors }: { programs: Program[]; mentors: { id: string; full_name: string }[] }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(setupAction, {});
  // Sent by hand so React keeps what was typed after a refusal; the pressed button says whether to publish.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(data));
  };

  return (
    <form onSubmit={submit} noValidate>
      <section className="panel form" aria-labelledby="s1">
        <h2 id="s1">١. الأساسيات</h2>
        <label htmlFor="program_id">الدفعة</label>
        <select id="program_id" name="program_id" defaultValue="">
          <option value="">اختار الدفعة</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} · تبدأ {p.starts_on} · {p.weeks} أسابيع
            </option>
          ))}
        </select>
        <label htmlFor="title">المسمى</label>
        <input id="title" name="title" type="text" maxLength={120} />
        <label htmlFor="description">وصف التدريب</label>
        <textarea id="description" name="description" rows={3} maxLength={3000} />
        <div className="fields">
          <div>
            <label htmlFor="seats">عدد الأماكن</label>
            <input id="seats" name="seats" type="text" inputMode="numeric" dir="ltr" defaultValue="2" />
          </div>
          <div>
            <label htmlFor="hours_per_week">الساعات أسبوعيًا</label>
            <input id="hours_per_week" name="hours_per_week" type="text" inputMode="numeric" dir="ltr" defaultValue="25" />
          </div>
          <div>
            <label htmlFor="workplace">مكان التدريب</label>
            <select id="workplace" name="workplace" defaultValue="hybrid">
              <option value="onsite">من مقر الشركة</option>
              <option value="remote">عن بُعد</option>
              <option value="hybrid">هجين</option>
            </select>
          </div>
        </div>
        <p className="hint">ممنوع شرط «سنين خبرة» في التدريب. الفرز بمهمة الدخول.</p>
      </section>

      <section className="panel form" aria-labelledby="s2">
        <h2 id="s2">٢. المكافأة</h2>
        <div className="fields">
          <div>
            <label htmlFor="stipend_monthly">المكافأة الشهرية (صافي، جنيه)</label>
            <input id="stipend_monthly" name="stipend_monthly" type="text" inputMode="numeric" dir="ltr" />
          </div>
          <div>
            <label htmlFor="stipend_method">طريقة الدفع</label>
            <select id="stipend_method" name="stipend_method" defaultValue="instapay">
              {Object.entries(PAY_METHODS).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="hint">الشركة بتدفع للمتدرب مباشرة، والمتدرب بيأكد الوصول.</p>
      </section>

      <section className="panel form" aria-labelledby="s3">
        <h2 id="s3">٣. المدرب</h2>
        <div className="fields">
          <div>
            <label htmlFor="mentor_staff_id">المدرب (من فريقك)</label>
            <select id="mentor_staff_id" name="mentor_staff_id" defaultValue="">
              <option value="">اختار</option>
              {mentors.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="mentor_hours_per_week">ساعات إشراف أسبوعيًا</label>
            <input id="mentor_hours_per_week" name="mentor_hours_per_week" type="text" inputMode="numeric" dir="ltr" defaultValue="3" />
          </div>
        </div>
        <label htmlFor="mentor_background">خبرته في التخصص</label>
        <textarea id="mentor_background" name="mentor_background" rows={2} maxLength={1000} />
      </section>

      <section className="panel form" aria-labelledby="s4">
        <h2 id="s4">٤. خطة التعلّم (3 مخرجات على الأقل)</h2>
        {[1, 2, 3, 4].map((n) => (
          <fieldset key={n}>
            <legend>
              مخرج {n}
              {n === 4 ? ' (اختياري)' : ''}
            </legend>
            <div className="fields">
              <div>
                <label htmlFor={`from_${n}`}>من أسبوع</label>
                <input id={`from_${n}`} name={`from_${n}`} type="text" inputMode="numeric" dir="ltr" defaultValue={String(n * 2 - 1)} />
              </div>
              <div>
                <label htmlFor={`to_${n}`}>لأسبوع</label>
                <input id={`to_${n}`} name={`to_${n}`} type="text" inputMode="numeric" dir="ltr" defaultValue={String(n * 2)} />
              </div>
            </div>
            <label htmlFor={`goal_${n}`}>هيتعلم إيه {n}</label>
            <input id={`goal_${n}`} name={`goal_${n}`} type="text" maxLength={120} />
            <label htmlFor={`deliverable_${n}`}>هيسلّم إيه {n}</label>
            <input id={`deliverable_${n}`} name={`deliverable_${n}`} type="text" maxLength={300} />
          </fieldset>
        ))}
      </section>

      <section className="panel form" aria-labelledby="s5">
        <h2 id="s5">٥. مهمة الدخول</h2>
        <label htmlFor="entry_task">المهمة</label>
        <textarea id="entry_task" name="entry_task" rows={2} maxLength={1000} />
        <label htmlFor="entry_task_minutes">المدة المتوقعة</label>
        <select id="entry_task_minutes" name="entry_task_minutes" defaultValue="30">
          <option value="15">15 دقيقة</option>
          <option value="30">30 دقيقة</option>
          <option value="60">ساعة</option>
          <option value="90">ساعة ونص</option>
        </select>
        <p className="caution">المهمة لازم تبقى قصيرة ومش شغل تجاري الشركة تستخدمه.</p>
      </section>

      <section className="panel form decision" aria-labelledby="s6">
        <h2 id="s6">جاهز للنشر؟</h2>
        <label className="check">
          <input type="checkbox" name="commitment" />
          <span>نلتزم بدفع المكافأة في ميعادها وبساعات الإشراف المكتوبة.</span>
        </label>
        {state.error ? (
          <p className="error" role="alert">
            {state.error}
          </p>
        ) : null}
        <button className="button" type="submit" name="intent" value="publish" disabled={pending}>
          انشر التدريب
        </button>
        <button className="button secondary" type="submit" name="intent" value="save" disabled={pending}>
          احفظ مسودة
        </button>
      </section>
    </form>
  );
}
