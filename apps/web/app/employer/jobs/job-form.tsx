'use client';

import { useActionState, useEffect, useRef } from 'react';
import { CATEGORY_LABELS, MUST_ROWS, NICE_ROWS, QUESTION_ROWS, type FormValues } from '../../../lib/job-form';
import { keepFields } from '../../../lib/keep-fields';
import { saveJob, type JobFormState } from './actions';

const EMPLOYMENT = [
  ['full_time', 'دوام كامل'],
  ['part_time', 'دوام جزئي'],
  ['freelance', 'عمل حر'],
  ['internship', 'تدريب'],
];
const WORKPLACE = [
  ['onsite', 'من مقر الشركة'],
  ['remote', 'عن بُعد'],
  ['hybrid', 'هجين'],
];
const SHIFT = [
  ['none', 'من غير ورديات'],
  ['morning_evening', 'صباحي ومسائي'],
  ['rotating', 'ورديات متغيرة'],
];
const DAYS = ['الأحد', 'الإثنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

export function JobForm({ id, initial }: { id?: string; initial: FormValues }) {
  const [state, action, pending] = useActionState<JobFormState, FormData>(saveJob, { errors: {} });
  const v = state.values ?? initial;
  const str = (k: string) => {
    const x = v[k];
    return Array.isArray(x) ? '' : (x ?? '');
  };
  const checked = (k: string) => str(k) === 'on';
  const err = (k: string) => state.errors[k];
  const Err = ({ k }: { k: string }) =>
    err(k) ? (
      <p id={`${k}-error`} className="error" role="alert" tabIndex={-1}>
        {err(k)}
      </p>
    ) : null;
  const invalid = (k: string) => (err(k) ? { 'aria-invalid': true as const, 'aria-describedby': `${k}-error` } : {});
  const days = Array.isArray(v.work_days) ? v.work_days : [];

  // After a refused save the person is still at the button, far below: take them to the first thing to fix.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = formRef.current;
    if (!form || !state.formError) return;
    const target =
      form.querySelector<HTMLElement>('[aria-invalid="true"], p.error:not(#form-error)') ?? form.querySelector<HTMLElement>('#form-error');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  }, [state]);

  return (
    <form ref={formRef} action={action} onSubmit={keepFields(action)} className="form" noValidate>
      {id ? <input type="hidden" name="id" value={id} /> : null}
      <input type="hidden" name="job_title_id" value={str('job_title_id')} />
      <input type="hidden" name="track" value={str('track') || 'standard'} />
      {state.formError ? (
        <p className="error" role="alert" id="form-error" tabIndex={-1}>
          {state.formError}
        </p>
      ) : null}

      <h2 className="step-title">١. الوظيفة</h2>
      <label htmlFor="category">القطاع</label>
      <select id="category" name="category" defaultValue={str('category')} {...invalid('category')}>
        <option value="" disabled>
          اختار القطاع
        </option>
        {Object.entries(CATEGORY_LABELS).map(([c, l]) => (
          <option key={c} value={c}>
            {l}
          </option>
        ))}
      </select>
      <Err k="category" />

      <label htmlFor="title">مسمى الوظيفة</label>
      <input id="title" name="title" type="text" maxLength={120} defaultValue={str('title')} {...invalid('title')} />
      <Err k="title" />

      <label htmlFor="description">وصف الوظيفة</label>
      <textarea
        id="description"
        name="description"
        rows={6}
        maxLength={5000}
        defaultValue={str('description')}
        {...invalid('description')}
      />
      <Err k="description" />

      <label htmlFor="city">المدينة</label>
      <input id="city" name="city" type="text" defaultValue={str('city')} {...invalid('city')} />
      <Err k="city" />
      <label htmlFor="area">المنطقة (اختياري)</label>
      <input id="area" name="area" type="text" defaultValue={str('area')} />

      <label htmlFor="employment_type">نوع التوظيف</label>
      <select id="employment_type" name="employment_type" defaultValue={str('employment_type')} {...invalid('employment_type')}>
        <option value="" disabled>
          اختار
        </option>
        {EMPLOYMENT.map(([c, l]) => (
          <option key={c} value={c}>
            {l}
          </option>
        ))}
      </select>
      <Err k="employment_type" />
      <label htmlFor="workplace">مكان الشغل</label>
      <select id="workplace" name="workplace" defaultValue={str('workplace')} {...invalid('workplace')}>
        <option value="" disabled>
          اختار
        </option>
        {WORKPLACE.map(([c, l]) => (
          <option key={c} value={c}>
            {l}
          </option>
        ))}
      </select>
      <Err k="workplace" />

      <h2 className="step-title">٢. المواعيد والمرتب</h2>
      <fieldset className="days">
        <legend>أيام الشغل</legend>
        {DAYS.map((d, i) => (
          <label key={d} className="check">
            <input type="checkbox" name="work_days" value={String(i)} defaultChecked={days.includes(String(i))} />
            <span>{d}</span>
          </label>
        ))}
        <Err k="work_days" />
      </fieldset>
      <label htmlFor="start_time">من الساعة (اختياري)</label>
      <input
        id="start_time"
        name="start_time"
        type="text"
        inputMode="numeric"
        dir="ltr"
        placeholder="09:00"
        defaultValue={str('start_time')}
        {...invalid('times')}
      />
      <label htmlFor="end_time">لحد الساعة</label>
      <input
        id="end_time"
        name="end_time"
        type="text"
        inputMode="numeric"
        dir="ltr"
        placeholder="17:00"
        defaultValue={str('end_time')}
        {...invalid('times')}
      />
      <Err k="times" />
      <label htmlFor="weekly_hours">ساعات الشغل في الأسبوع</label>
      <input
        id="weekly_hours"
        name="weekly_hours"
        type="text"
        inputMode="decimal"
        dir="ltr"
        defaultValue={str('weekly_hours')}
        {...invalid('weekly_hours')}
      />
      <Err k="weekly_hours" />
      <label htmlFor="shift">الورديات</label>
      <select id="shift" name="shift" defaultValue={str('shift') || 'none'}>
        {SHIFT.map(([c, l]) => (
          <option key={c} value={c}>
            {l}
          </option>
        ))}
      </select>

      <fieldset>
        <legend>المرتب (داخلي، مش بيظهر للمرشحين إلا لو اخترت)</legend>
        <label htmlFor="salary_min">أقل مرتب (جنيه)</label>
        <input
          id="salary_min"
          name="salary_min"
          type="text"
          inputMode="numeric"
          dir="ltr"
          defaultValue={str('salary_min')}
          {...invalid('salary_min')}
        />
        <Err k="salary_min" />
        <label htmlFor="salary_max">أعلى مرتب (جنيه)</label>
        <input
          id="salary_max"
          name="salary_max"
          type="text"
          inputMode="numeric"
          dir="ltr"
          defaultValue={str('salary_max')}
          {...invalid('salary_max')}
        />
        <Err k="salary_max" />
        <label htmlFor="salary_basis">صافي ولا إجمالي</label>
        <select id="salary_basis" name="salary_basis" defaultValue={str('salary_basis') || 'net'}>
          <option value="net">صافي</option>
          <option value="gross">إجمالي</option>
        </select>
        <label htmlFor="salary_structure">شكل المرتب</label>
        <select id="salary_structure" name="salary_structure" defaultValue={str('salary_structure') || 'fixed'}>
          <option value="fixed">ثابت</option>
          <option value="fixed_plus_commission">ثابت وعمولة</option>
        </select>
        <label className="check">
          <input type="checkbox" name="salary_show_in_ad" defaultChecked={checked('salary_show_in_ad')} />
          <span>اظهر المرتب في الإعلان</span>
        </label>
      </fieldset>

      <label className="check">
        <input type="checkbox" name="confidential" defaultChecked={checked('confidential')} />
        <span>اخفي اسم الشركة في الإعلان</span>
      </label>
      <label htmlFor="shortlist_size">حجم القايمة المختصرة</label>
      <input
        id="shortlist_size"
        name="shortlist_size"
        type="text"
        inputMode="numeric"
        dir="ltr"
        defaultValue={str('shortlist_size') || '5'}
        {...invalid('shortlist_size')}
      />
      <Err k="shortlist_size" />

      <h2 className="step-title">٣. الشروط والأسئلة</h2>
      <fieldset>
        <legend>الشروط الأساسية (لحد {MUST_ROWS})</legend>
        <p className="hint">لو مش هتقدر تتأكد من الشرط من السيرة، علّم عليه «مش متأكد منه»، وهيتحول لسؤال أيوه/لأ إجباري وقت التقديم.</p>
        {range(MUST_ROWS).map((i) => (
          <div key={i}>
            <label htmlFor={`must_${i}`}>شرط أساسي {i}</label>
            <input id={`must_${i}`} name={`must_${i}`} type="text" defaultValue={str(`must_${i}`)} {...invalid(`must_${i}`)} />
            <Err k={`must_${i}`} />
            <label className="check">
              <input type="checkbox" name={`must_${i}_uncertain`} defaultChecked={checked(`must_${i}_uncertain`)} />
              <span>مش متأكد منه</span>
            </label>
          </div>
        ))}
      </fieldset>
      <fieldset>
        <legend>الشروط المفضّلة (لحد {NICE_ROWS})</legend>
        {range(NICE_ROWS).map((i) => (
          <div key={i}>
            <label htmlFor={`nice_${i}`}>شرط مفضّل {i}</label>
            <input id={`nice_${i}`} name={`nice_${i}`} type="text" defaultValue={str(`nice_${i}`)} {...invalid(`nice_${i}`)} />
            <Err k={`nice_${i}`} />
          </div>
        ))}
      </fieldset>

      <fieldset>
        <legend>أسئلة للمتقدم (اختياري، لحد {QUESTION_ROWS})</legend>
        {range(QUESTION_ROWS).map((i) => (
          <div key={i}>
            <label htmlFor={`q_${i}_prompt`}>سؤال {i}</label>
            <input id={`q_${i}_prompt`} name={`q_${i}_prompt`} type="text" defaultValue={str(`q_${i}_prompt`)} {...invalid(`q_${i}`)} />
            <label htmlFor={`q_${i}_type`}>نوع السؤال {i}</label>
            <select id={`q_${i}_type`} name={`q_${i}_type`} defaultValue={str(`q_${i}_type`) || 'yes_no'}>
              <option value="yes_no">أيوه / لأ</option>
              <option value="choice">اختيار من متعدد</option>
              <option value="text">إجابة مكتوبة</option>
            </select>
            <label htmlFor={`q_${i}_options`}>اختيارات السؤال {i} (كل اختيار في سطر، للاختيار من متعدد بس)</label>
            <textarea id={`q_${i}_options`} name={`q_${i}_options`} rows={3} defaultValue={str(`q_${i}_options`)} />
            <label className="check">
              <input type="checkbox" name={`q_${i}_required`} defaultChecked={checked(`q_${i}_required`)} />
              <span>إجباري</span>
            </label>
            <Err k={`q_${i}`} />
          </div>
        ))}
      </fieldset>

      <button className="button" type="submit" disabled={pending}>
        {pending ? 'بنحفظ…' : id ? 'احفظ التعديل' : 'احفظ كمسودة'}
      </button>
    </form>
  );
}
