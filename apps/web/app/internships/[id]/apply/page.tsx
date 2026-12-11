import Link from 'next/link';
import { requireAccessToken } from '../../../../lib/session';
import { ApplyForm } from './apply-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'التقديم على تدريب — وظفني', robots: { index: false, follow: false } };

export default async function ApplyInternship({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireAccessToken(`/internships/${encodeURIComponent(id)}/apply`);
  return (
    <main className="card-page">
      <p className="crumb">
        <Link href="/internships">← التدريب المدفوع</Link>
      </p>
      <h1>قدّم على التدريب</h1>
      <p>مش محتاج خبرة سابقة. الفرز بمهمة الدخول.</p>
      <ApplyForm id={id} />
    </main>
  );
}
