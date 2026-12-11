import Link from 'next/link';
import { unwrapForCompanyPage } from '../../../../lib/company';
import { getTemplate } from '../../../../lib/post-hire';
import { requireStaffToken } from '../../../../lib/staff-session';
import { EmployeeFlash } from '../flash';
import { templateAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'قالب الاستلام — وظفني' };

const HERE = '/employer/employees/template';

export default async function Template({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const items = unwrapForCompanyPage(await getTemplate(await requireStaffToken(HERE)), HERE);
  const text = (keep: (i: (typeof items)[number]) => boolean) =>
    items
      .filter(keep)
      .map((i) => i.title)
      .join('\n');

  return (
    <main>
      <p className="crumb">
        <Link href="/employer/employees">← الموظفين الجداد</Link>
      </p>
      <h1>قالب الاستلام</h1>
      <p>القايمة دي بتتعمل لكل موظف جديد. التعديل ما بيغيّرش قوايم الموظفين الحاليين.</p>
      <EmployeeFlash sp={sp} done="حفظنا القالب." />
      <form action={templateAction} className="form">
        <label htmlFor="documents">مستندات من الموظف (كل واحد في سطر)</label>
        <textarea id="documents" name="documents" rows={5} defaultValue={text((i) => i.kind === 'document')} />
        <label htmlFor="company">مهام على الشركة (كل مهمة في سطر)</label>
        <textarea id="company" name="company" rows={4} defaultValue={text((i) => i.kind === 'task' && i.assignee !== 'manager')} />
        <label htmlFor="manager">مهام على المدير المباشر</label>
        <textarea id="manager" name="manager" rows={4} defaultValue={text((i) => i.assignee === 'manager')} />
        <button className="button" type="submit">
          احفظ القالب
        </button>
      </form>
    </main>
  );
}
