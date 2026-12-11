'use client';

import { startTransition, useActionState, useState, type FormEvent } from 'react';
import type { Offer } from '../../../../../lib/post-hire';
import { offerAction, type OfferState } from './actions';

/** The offer's terms. The letter beside them is redrawn as they are typed. */
export function OfferForm({ applicationId, name, draft }: { applicationId: string; name: string; draft: Offer | null }) {
  const [state, action, pending] = useActionState<OfferState, FormData>(offerAction, {});
  const [v, setV] = useState({
    title: draft?.title ?? '',
    start_date: draft?.start_date ?? '',
    salary_amount: draft ? String(draft.salary_amount) : '',
    salary_basis: draft?.salary_basis ?? 'net',
    commission_text: draft?.commission_text ?? '',
    schedule_text: draft?.schedule_text ?? '',
    probation_months: String(draft?.probation_months ?? 3),
    benefits_text: draft?.benefits_text ?? '',
    targets_text: draft?.targets_text ?? '',
    expiry_days: '3',
  });
  const field = (k: keyof typeof v) => ({
    id: k,
    name: k,
    value: v[k],
    onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })),
  });
  // Sent by hand so that React does not empty the form after a refusal; the pressed button says whether to send.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(data));
  };

  return (
    <div className="offer-layout">
      <form onSubmit={submit} className="form panel" noValidate>
        <h2>تفاصيل العرض</h2>
        <input type="hidden" name="application_id" value={applicationId} />
        <input type="hidden" name="offer_id" value={draft?.id ?? ''} />
        <div className="fields">
          <div>
            <label htmlFor="title">المسمى</label>
            <input {...field('title')} type="text" maxLength={120} />
          </div>
          <div>
            <label htmlFor="start_date">تاريخ البداية</label>
            <input {...field('start_date')} type="date" dir="ltr" />
          </div>
          <div>
            <label htmlFor="salary_amount">المرتب الشهري (جنيه)</label>
            <input {...field('salary_amount')} type="text" inputMode="numeric" dir="ltr" />
          </div>
          <div>
            <label htmlFor="salary_basis">صافي ولا إجمالي</label>
            <select {...field('salary_basis')}>
              <option value="net">صافي</option>
              <option value="gross">إجمالي</option>
            </select>
          </div>
          <div>
            <label htmlFor="schedule_text">المواعيد</label>
            <input {...field('schedule_text')} type="text" maxLength={300} placeholder="الأحد–الخميس · 9 ص – 5 م" />
          </div>
          <div>
            <label htmlFor="commission_text">العمولة (اختياري)</label>
            <input {...field('commission_text')} type="text" maxLength={500} />
          </div>
          <div>
            <label htmlFor="probation_months">فترة التجربة</label>
            <select {...field('probation_months')}>
              <option value="3">3 شهور (الحد الأقصى)</option>
              <option value="2">شهرين</option>
              <option value="1">شهر</option>
              <option value="0">من غير تجربة</option>
            </select>
          </div>
          <div>
            <label htmlFor="expiry_days">العرض ينتهي بعد</label>
            <select {...field('expiry_days')}>
              <option value="3">3 أيام</option>
              <option value="5">5 أيام</option>
              <option value="7">7 أيام</option>
            </select>
          </div>
        </div>
        <label htmlFor="benefits_text">مزايا أو ملاحظات (اختياري)</label>
        <textarea {...field('benefits_text')} rows={2} maxLength={1000} />
        <label htmlFor="targets_text">أهداف أول 3 شهور (اختياري)</label>
        <textarea {...field('targets_text')} rows={2} maxLength={1000} />
        <p className="caution">خطاب العرض مش عقد عمل. العقد الرسمي مسؤولية الشركة.</p>
        {state.error ? (
          <p className="error" role="alert">
            {state.error}
          </p>
        ) : null}
        <button className="button" type="submit" name="intent" value="send" disabled={pending}>
          ابعت العرض
        </button>
        <button className="button secondary" type="submit" name="intent" value="save" disabled={pending}>
          احفظ مسودة
        </button>
      </form>

      <div>
        <section className="panel letter" aria-label="معاينة العرض">
          <p className="hint">معاينة</p>
          <p>أهلًا {name}،</p>
          <p>
            يسعدنا نعرض عليك وظيفة <strong>{v.title || '…'}</strong> بالشروط دي:
          </p>
          <ul className="terms">
            <li>تاريخ البداية: {v.start_date || '…'}</li>
            <li>
              المرتب: {v.salary_amount || '…'} جنيه {v.salary_basis === 'net' ? 'صافي' : 'إجمالي'}
              {v.commission_text ? ` + ${v.commission_text}` : ''}
            </li>
            <li>المواعيد: {v.schedule_text || '…'}</li>
            <li>فترة التجربة: {v.probation_months === '0' ? 'مفيش' : `${v.probation_months} شهور`}</li>
          </ul>
          <p>العرض سارٍ {v.expiry_days} أيام من وقت الإرسال. تقدر تقبله أو تعتذر من اللينك.</p>
        </section>
        <section className="panel">
          <h2>بعد القبول، أوتوماتيك</h2>
          <ol>
            <li>ملف الموظف بيتعمل في «الموظفين الجداد».</li>
            <li>قايمة الاستلام بتتجهز من قالب الشركة.</li>
            <li>تقييمات يوم 30 و60 و90 بتتجدول.</li>
          </ol>
        </section>
      </div>
    </div>
  );
}
