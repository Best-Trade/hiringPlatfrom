import Link from 'next/link';
import { requireStaffToken } from '../../../../lib/staff-session';
import { JobForm } from '../job-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'وظيفة جديدة — منصة التوظيف بالدليل' };

export default async function NewJob() {
  await requireStaffToken('/employer/jobs/new');
  return (
    <main>
      <p className="crumb">
        <Link href="/employer">← كل الوظايف</Link>
      </p>
      <h1>وظيفة جديدة</h1>
      <p>الوظيفة بتتحفظ مسودة. بعد كده تبعتها للمراجعة قبل ما تتنشر.</p>
      <JobForm initial={{ shift: 'none', salary_basis: 'net', salary_structure: 'fixed', shortlist_size: '5' }} />
    </main>
  );
}
