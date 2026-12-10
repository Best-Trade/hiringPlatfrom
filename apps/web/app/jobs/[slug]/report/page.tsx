import Link from 'next/link';
import { requireAccessToken } from '../../../../lib/session';
import { ReportForm } from './report-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'بلاغ عن وظيفة — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

export default async function Report({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireAccessToken(`/jobs/${encodeURIComponent(slug)}/report`);
  return (
    <main>
      <h1>بلاغ عن الوظيفة</h1>
      <p className="crumb">
        <Link href={`/jobs/${encodeURIComponent(slug)}`}>ارجع للوظيفة</Link>
      </p>
      <ReportForm slug={slug} />
    </main>
  );
}
