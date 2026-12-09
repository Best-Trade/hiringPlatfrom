import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
// Self-hosted: the font files ship with the app (served from /_next/static), so no request ever goes to a font CDN.
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'منصة التوظيف بالدليل',
  description: 'دوّر على وظيفة وقدّم من موبايلك.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <header className="site">
          <nav aria-label="التنقل">
            <Link href="/">الرئيسية</Link>
            <Link href="/jobs">الوظايف</Link>
            <Link href="/me/applications">طلباتي</Link>
            <Link href="/employer">للشركات</Link>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
