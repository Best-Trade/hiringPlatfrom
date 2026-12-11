import type { ReactNode } from 'react';
import { NavLink } from './nav-link';

export interface MenuGroup {
  title: string;
  links: { href: string; label: string; exact?: boolean }[];
}

/**
 * The signed-in menu of the company and the admin: a dark column beside the page on a wide screen, one row that scrolls
 * sideways on a phone (docs/product/source/1-Core/screens).
 */
export function SideMenu({
  label,
  tone,
  groups,
  footer,
  children,
}: {
  label: string;
  tone: 'admin' | 'company';
  groups: MenuGroup[];
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="shell">
      <nav className={`side ${tone}`} aria-label={label}>
        {groups.map((g) => (
          <div key={g.title} className="side-group">
            <p aria-hidden="true">{g.title}</p>
            {g.links.map((l) => (
              <NavLink key={l.href} href={l.href} exact={l.exact}>
                {l.label}
              </NavLink>
            ))}
          </div>
        ))}
        {footer}
      </nav>
      <div className="shell-main">{children}</div>
    </div>
  );
}
