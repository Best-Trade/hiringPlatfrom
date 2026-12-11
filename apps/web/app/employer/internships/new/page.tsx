import Link from 'next/link';
import { unwrapForCompanyPage } from '../../../../lib/company';
import { listMentors, listOpenPrograms } from '../../../../lib/internships';
import { requireStaffToken } from '../../../../lib/staff-session';
import { SetupForm } from './setup-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'تدريب جديد — وظفني' };

const HERE = '/employer/internships/new';

export default async function NewInternship() {
  const token = await requireStaffToken(HERE);
  const programs = unwrapForCompanyPage(await listOpenPrograms(token), HERE);
  const mentors = unwrapForCompanyPage(await listMentors(token), HERE);
  return (
    <main>
      <p className="crumb">
        <Link href="/employer/internships">← التدريب المدفوع</Link>
      </p>
      <h1>تدريب جديد</h1>
      <p>التدريب مش وظيفة: ليه مكافأة ومدرب وخطة تعلّم. مايتنشرش غير لما كل البنود تكمل.</p>
      {programs.length === 0 ? (
        <section className="state">
          <p>مفيش دفعة بتستقبل تدريبات دلوقتي.</p>
        </section>
      ) : (
        <SetupForm programs={programs} mentors={mentors} />
      )}
    </main>
  );
}
