import { safeAdminNext } from '../../../lib/safe-path';
import { AdminLoginForm } from './login-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'دخول الإدارة — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

export default async function AdminLogin({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeAdminNext((await searchParams).next);
  return (
    <main>
      <h1>دخول الإدارة</h1>
      <p>لمشرفي المنصة بس.</p>
      <AdminLoginForm next={next} />
    </main>
  );
}
