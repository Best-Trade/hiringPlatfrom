'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/** The less-used company links. The layout stays between pages, so each page gets a new (closed) list. */
export function MoreMenu({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <details key={path} className="more">
      <summary>المزيد</summary>
      <div>{children}</div>
    </details>
  );
}
