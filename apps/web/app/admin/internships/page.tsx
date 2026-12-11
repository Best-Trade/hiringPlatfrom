import { requireAdminToken } from '../../../lib/admin-session';
import { CATEGORY_LABELS } from '../../../lib/job-form';
import { Outcome } from '../outcome';
import { programAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'دفعات التدريب — وظفني', robots: { index: false, follow: false } };

export default async function AdminInternships({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminToken('/admin/internships');
  const sp = await searchParams;
  return (
    <main>
      <h1>دفعات التدريب</h1>
      <p>افتح دفعة جديدة، والشركات تضيف تدريباتها جواها. الصفحة العامة بتظهر بس لما الإطلاق يتفعّل.</p>
      <Outcome sp={sp} done="فتحنا الدفعة." />
      <form action={programAction} className="form">
        <label htmlFor="title">اسم الدفعة</label>
        <input id="title" name="title" type="text" maxLength={120} required />
        <label htmlFor="slug">الرابط (حروف إنجليزي صغيرة وشرطة)</label>
        <input id="slug" name="slug" type="text" dir="ltr" pattern="[a-z0-9\-]{3,60}" required />
        <label htmlFor="category">القطاع</label>
        <select id="category" name="category" defaultValue="content">
          {Object.entries(CATEGORY_LABELS).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <label htmlFor="starts_on">تاريخ البداية</label>
        <input id="starts_on" name="starts_on" type="date" dir="ltr" required />
        <label htmlFor="weeks">عدد الأسابيع (4 لـ 12)</label>
        <input id="weeks" name="weeks" type="text" inputMode="numeric" dir="ltr" defaultValue="8" />
        <label htmlFor="max_companies">أقصى عدد شركات</label>
        <input id="max_companies" name="max_companies" type="text" inputMode="numeric" dir="ltr" defaultValue="5" />
        <label htmlFor="max_interns">أقصى عدد متدربين</label>
        <input id="max_interns" name="max_interns" type="text" inputMode="numeric" dir="ltr" defaultValue="12" />
        <label htmlFor="shared_session">الجلسة المشتركة (اختياري)</label>
        <input id="shared_session" name="shared_session" type="text" maxLength={300} />
        <button className="button" type="submit">
          افتح الدفعة
        </button>
      </form>
    </main>
  );
}
