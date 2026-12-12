import Link from 'next/link';
import { notFound } from 'next/navigation';
import { unwrapForCompanyPage } from '../../../../../lib/company';
import { dateLabel, numberLabel } from '../../../../../lib/labels';
import { getEmployee, ITEM_STATUS, listOnboarding, type OnboardingItem } from '../../../../../lib/post-hire';
import { requireStaffToken } from '../../../../../lib/staff-session';
import { EmployeeFlash } from '../../flash';
import { UUID } from '../../staff-act';
import { addDocumentAction, addTaskAction, itemAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'استلام موظف — وظفني' };

const WHO = { employee: 'الموظف', company: 'الشركة', manager: 'المدير' } as const;
const done = (i: OnboardingItem) => i.status === 'accepted' || i.status === 'done';

export default async function Onboarding({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const here = `/employer/employees/${id}/onboarding`;
  const token = await requireStaffToken(here);
  const employee = unwrapForCompanyPage(await getEmployee(id, token), here);
  const items = unwrapForCompanyPage(await listOnboarding(id, token), here);
  const documents = items.filter((i) => i.kind === 'document');
  const tasks = items.filter((i) => i.kind === 'task');
  const finished = items.filter(done).length;

  const button = (item: OnboardingItem, status: string, label: string) => (
    <form action={itemAction}>
      <input type="hidden" name="employee" value={id} />
      <input type="hidden" name="item" value={item.id} />
      <input type="hidden" name="status" value={status} />
      <button className="button secondary" type="submit" aria-label={`${label}: ${item.title}`}>
        {label}
      </button>
    </form>
  );

  return (
    <main className="wide">
      <p className="crumb">
        <Link href="/employer/employees">← الموظفين الجداد</Link>
      </p>
      <h1>
        استلام {employee.full_name} · {employee.job_title}
      </h1>
      <p>أول يوم: {dateLabel(employee.start_date)}</p>
      {items.length ? (
        <>
          <p>
            الاستلام: {numberLabel(finished)} من {numberLabel(items.length)}
          </p>
          <progress value={finished} max={items.length} aria-label="تقدم الاستلام" />
        </>
      ) : null}
      <EmployeeFlash sp={sp} done="اتسجّل." />

      <div className="pair">
        <section className="panel" aria-labelledby="docs">
          <h2 id="docs">مستندات من الموظف</h2>
          {documents.length === 0 ? <p className="hint">مفيش مستندات مطلوبة.</p> : null}
          <ul className="rows">
            {documents.map((i) => (
              <li key={i.id} className="row-head">
                <div>
                  <h3>{i.title}</h3>
                  {i.reject_note ? <p className="hint">{i.reject_note}</p> : null}
                </div>
                <span className={`pill ${done(i) ? 'on' : 'off'}`}>{ITEM_STATUS[i.status]}</span>
                {i.status === 'uploaded' || i.status === 'accepted' ? (
                  <form action={`/employer/employees/documents/${i.id}?employee=${id}`} method="post">
                    <button className="button secondary" type="submit" aria-label={`نزّل: ${i.title}`}>
                      نزّل
                    </button>
                  </form>
                ) : null}
                {i.status === 'uploaded' ? (
                  <>
                    {button(i, 'accepted', 'اقبل')}
                    <form action={itemAction} className="inline-form">
                      <input type="hidden" name="employee" value={id} />
                      <input type="hidden" name="item" value={i.id} />
                      <input type="hidden" name="status" value="rejected" />
                      <label htmlFor={`n-${i.id}`}>سبب الرفض</label>
                      <input id={`n-${i.id}`} name="reject_note" type="text" maxLength={200} />
                      <button className="button secondary" type="submit" aria-label={`ارفض: ${i.title}`}>
                        ارفض
                      </button>
                    </form>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          {employee.source === 'external' ? (
            <p className="hint">الموظف ده اتضاف من بره المنصة، فمش هيقدر يرفع من حسابه.</p>
          ) : (
            <p className="hint">الموظف بيرفع من «طلباتي» ثم «استلامي».</p>
          )}
          <form action={addDocumentAction} className="form">
            <input type="hidden" name="employee" value={id} />
            <label htmlFor="doc-title">اطلب مستند</label>
            <input id="doc-title" name="title" type="text" maxLength={120} />
            <label className="check">
              <input type="checkbox" name="sensitive" /> حساس (صاحب الشركة والتوظيف بس)
            </label>
            <button className="button secondary" type="submit">
              أضف المستند
            </button>
          </form>
        </section>

        <section className="panel" aria-labelledby="tasks">
          <h2 id="tasks">مهام على الشركة</h2>
          {tasks.length === 0 ? <p className="hint">مفيش مهام.</p> : null}
          <ul className="rows">
            {tasks.map((i) => (
              <li key={i.id} className="row-head">
                <div>
                  <h3>{i.title}</h3>
                  <p className="hint">{WHO[i.assignee]}</p>
                </div>
                <span className={`pill ${done(i) ? 'on' : 'off'}`}>{ITEM_STATUS[i.status]}</span>
                {done(i) ? button(i, 'pending', 'رجّعها') : button(i, 'done', 'خلصت')}
              </li>
            ))}
          </ul>
          <form action={addTaskAction} className="form">
            <input type="hidden" name="employee" value={id} />
            <label htmlFor="title">مهمة جديدة</label>
            <input id="title" name="title" type="text" maxLength={120} />
            <label htmlFor="assignee">على مين</label>
            <select id="assignee" name="assignee" defaultValue="company">
              <option value="company">الشركة</option>
              <option value="manager">المدير</option>
            </select>
            <button className="button secondary" type="submit">
              أضف المهمة
            </button>
          </form>
        </section>
      </div>
      <p className="notice">
        لما الاستلام يكمل، الموظف بيدخل فترة التجربة أوتوماتيك. <Link href={`/employer/employees/${id}/probation`}>شوف فترة التجربة</Link>
      </p>
      <p className="crumb">
        <Link href="/employer/employees/template">عدّل قالب الاستلام</Link>
      </p>
    </main>
  );
}
