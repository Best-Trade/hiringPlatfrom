import Link from 'next/link';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ADMIN_ACCESS_COOKIE, ADMIN_REFRESH_COOKIE } from '../../lib/admin-session';
import { MoreMenu } from '../employer/more-menu';
import { adminLogout } from './actions';

// The admin menu, shown only to a signed-in admin (the sign-in page has none).
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const signedIn = Boolean(jar.get(ADMIN_ACCESS_COOKIE)?.value || jar.get(ADMIN_REFRESH_COOKIE)?.value);
  return (
    <>
      {signedIn ? (
        <nav className="subnav" aria-label="قايمة الإدارة">
          <Link href="/admin/jobs">مراجعة الوظايف</Link>
          <Link href="/admin/companies">الشركات</Link>
          <Link href="/admin/reports">البلاغات</Link>
          <MoreMenu>
            <Link href="/admin/companies/all">التوثيق والاشتراكات</Link>
            <Link href="/admin/appeals">الاعتراضات</Link>
            <Link href="/admin/deletions">مسح البيانات</Link>
            <Link href="/admin/settings">الإعدادات</Link>
            <Link href="/admin/audit">سجل العمليات</Link>
            <Link href="/admin/runs">المهام المجدولة</Link>
          </MoreMenu>
          <form action={adminLogout}>
            <button className="button secondary" type="submit">
              خروج
            </button>
          </form>
        </nav>
      ) : null}
      {children}
    </>
  );
}
