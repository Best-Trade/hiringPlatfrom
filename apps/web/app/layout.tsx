import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
// Self-hosted: the font files ship with the app (served from /_next/static), so no request ever goes to a font CDN.
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import Link from 'next/link';
import './globals.css';
import { NavLink } from './nav-link';

export const metadata: Metadata = {
  title: 'وظفني',
  description: 'دوّر على وظيفة وقدّم من موبايلك.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <header className="site">
          <nav aria-label="التنقل">
            <Link href="/" className="brand" aria-label="الرئيسية">
              <span className="mark" aria-hidden="true">
                و
              </span>
              <span className="brand-name" aria-hidden="true">
                وظفني
              </span>
            </Link>
            <NavLink href="/jobs">الوظايف</NavLink>
            <NavLink href="/me/applications">طلباتي</NavLink>
            <NavLink href="/employer">للشركات</NavLink>
          </nav>
        </header>
        {children}
        <footer className="foot">
          <nav aria-label="روابط تانية">
            <Link href="/jobs">كل الوظايف</Link>
            <Link href="/me/privacy">خصوصيتي</Link>
            <Link href="/companies/join">سجّل شركتك</Link>
            <Link href="/employer/login">دخول الشركات</Link>
            <Link href="/privacy">سياسة الخصوصية</Link>
            <Link href="/terms">الشروط</Link>
          </nav>
          <p>وظفني — وظايف متراجعة قبل النشر</p>
        </footer>
      </body>
    </html>
  );
}
