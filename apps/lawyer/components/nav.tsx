'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApi } from '@/lib/api';

const NAV = [
  ['/tasks/', 'My cases'],
  ['/earnings/', 'Earnings'],
  ['/account/', 'Profile'],
] as const;

export function LawyerNav() {
  const path = usePathname();
  const { call, me } = useApi();
  return (
    <header>
      <div className="in">
        <Link className="logo" href="/tasks/">
          Naam<span>Saathi</span> <small className="admin-tag">lawyer</small>
        </Link>
        {me ? (
          <nav className="top" aria-label="Lawyer">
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
