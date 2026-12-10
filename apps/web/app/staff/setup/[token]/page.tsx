import { notFound } from 'next/navigation';
import { isLinkToken } from '../../../../lib/link-token';
import { SetupForm } from './setup-form';

export const dynamic = 'force-dynamic';
// The address holds the credential: keep it out of search engines and out of any Referer header (rule K2).
export const metadata = {
  title: 'اعمل الباسورد — منصة التوظيف بالدليل',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};

export default async function StaffSetup({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // The API has no way to look at a link without using it, so only its shape is checked here; the rest on save.
  if (!isLinkToken(token)) notFound();
  return (
    <main>
      <h1>اعمل الباسورد بتاعك</h1>
      <p>هتدخل بيه بعد كده مع إيميل الشغل. اللينك ده بيشتغل مرة واحدة.</p>
      <SetupForm token={token} />
    </main>
  );
}
