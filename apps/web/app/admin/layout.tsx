import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ADMIN_ACCESS_COOKIE, ADMIN_REFRESH_COOKIE } from '../../lib/admin-session';
import { SideMenu } from '../side-menu';
import { adminLogout } from './actions';

// The admin menu, shown only to a signed-in admin (the sign-in page has none). A side column on a wide screen,
// a row that scrolls sideways on a phone.
const GROUPS = [
  {
    title: 'الشغل اليومي',
    links: [
      { href: '/admin', label: 'نظرة عامة', exact: true },
      { href: '/admin/jobs', label: 'مراجعة الوظايف' },
      { href: '/admin/reports', label: 'البلاغات' },
      { href: '/admin/appeals', label: 'الاعتراضات' },
      { href: '/admin/deletions', label: 'مسح البيانات' },
    ],
  },
  {
    title: 'الشركات',
    links: [
      { href: '/admin/companies', label: 'شركة جديدة', exact: true },
      { href: '/admin/companies/all', label: 'التوثيق والاشتراكات' },
      { href: '/admin/internships', label: 'دفعات التدريب' },
    ],
  },
  {
    title: 'المنصة',
    links: [
      { href: '/admin/settings', label: 'الإعدادات' },
      { href: '/admin/audit', label: 'سجل العمليات' },
      { href: '/admin/runs', label: 'المهام المجدولة' },
    ],
  },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const signedIn = Boolean(jar.get(ADMIN_ACCESS_COOKIE)?.value || jar.get(ADMIN_REFRESH_COOKIE)?.value);
  if (!signedIn) return <>{children}</>;
  return (
    <SideMenu
      label="قايمة الإدارة"
      tone="admin"
      groups={GROUPS}
      footer={
        <form action={adminLogout}>
          <button className="button secondary" type="submit">
            خروج
          </button>
        </form>
      }
    >
      {children}
    </SideMenu>
  );
}
