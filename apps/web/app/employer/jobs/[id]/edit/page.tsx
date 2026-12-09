import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCompanyJob, unwrapForCompanyPage } from '../../../../../lib/company';
import { jobToValues } from '../../../../../lib/job-form';
import { requireStaffToken } from '../../../../../lib/staff-session';
import { JobForm } from '../../job-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'تعديل وظيفة — منصة التوظيف بالدليل' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDITABLE = ['draft', 'pending_review', 'published', 'paused'];

export default async function EditJob({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const here = `/employer/jobs/${id}/edit`;
  const token = await requireStaffToken(here);
  const job = unwrapForCompanyPage(await getCompanyJob(id, token), here);
  const editable = EDITABLE.includes(job.status);
  return (
    <main>
      <p className="crumb">
        <Link href={`/employer/jobs/${id}`}>← الوظيفة</Link>
      </p>
      <h1>تعديل: {job.title}</h1>
      {editable ? (
        <>
          {job.status === 'published' ? <p className="notice">لو غيّرت الشروط أو المرتب، الوظيفة المنشورة بترجع للمراجعة.</p> : null}
          <JobForm id={job.id} initial={jobToValues(job)} />
        </>
      ) : (
        <p className="error" role="alert">
          الوظيفة دي مينفعش تتعدل في حالتها دي.
        </p>
      )}
    </main>
  );
}
