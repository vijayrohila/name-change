'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApi } from '@naamsaathi/ui/staff/api';

export * from '@naamsaathi/ui/staff/widgets';

const NAV = [
  ['/orders/', 'Orders'],
  ['/documents/', 'Document review'],
  ['/lawyers/', 'Lawyers'],
  ['/catalogue/', 'Catalogue'],
  ['/payouts/', 'Payouts'],
  ['/gst-report/', 'GST report'],
  ['/reconciliation/', 'Payment check'],
  ['/requests/', 'Privacy requests'],
  ['/admins/', 'Admins'],
  ['/system/', 'System'],
  ['/account/', 'Account'],
] as const;

export function AdminNav() {
  const path = usePathname();
  const { call, me } = useApi();
  return (
    <header>
      <div className="in">
        <Link className="logo" href="/orders/">
          Naam<span>Saathi</span> <small className="admin-tag">admin</small>
        </Link>
        {me ? (
          <nav className="top" aria-label="Admin">
            {NAV.map(([href, label]) => (
              <Link key={href} href={href} aria-current={path?.startsWith(href.slice(0, -1)) ? 'page' : undefined}>
                {label}
              </Link>
            ))}
            <button
              type="button"
              className="lang"
              onClick={async () => {
                await call('/auth/logout', { method: 'POST' });
                window.location.assign('/');
              }}
            >
              Log out
            </button>
          </nav>
        ) : null}
      </div>
    </header>
  );
}

