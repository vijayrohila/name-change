'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useApi } from './api';
import { ConfirmProvider } from './confirm';

/** Small line icons for the side menu (24×24, stroke). */
const ICON: Record<string, React.ReactNode> = {
  orders: <path d="M9 5h10M9 12h10M9 19h10M4 5h.01M4 12h.01M4 19h.01" />,
  documents: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6M9 15l2 2 4-4" />
    </>
  ),
  lawyers: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20c-.5-2.4-1.8-4-3.6-4.8" />
    </>
  ),
  catalogue: (
    <>
      <path d="M3 7l9-4 9 4-9 4z" />
      <path d="M3 12l9 4 9-4M3 17l9 4 9-4" />
    </>
  ),
  payouts: (
    <>
      <rect x="2.5" y="6" width="19" height="13" rx="2" />
      <path d="M2.5 10.5h19M7 15h3" />
    </>
  ),
  gst: (
    <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.5 2.5L16 9.5" />
    </>
  ),
  privacy: <path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z" />,
  admins: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1-4 4-6 8-6s7 2 8 6" />
    </>
  ),
  system: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  account: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  tasks: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  earnings: <path d="M7 4h10M7 8h10M7 4c4 0 6 2 6 4s-2 4-6 4l7 8" />,
  logout: <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />,
  overview: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
};

export const NavIcon = ({ name }: { name: string }) => (
  <svg className="nav-ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICON[name]}
  </svg>
);

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  /** other pages that belong to this item (e.g. a detail page '/order/') */
  also?: string[];
}
export interface NavGroup {
  title?: string;
  items: NavItem[];
}

/**
 * The staff panels' frame: a side menu on the left (grouped, with icons, the current page marked)
 * and the page on the right. On a phone the menu folds into a top bar with a menu button.
 * Before login only the page (the login card) is shown.
 */
export interface ShellSearch {
  /** where the search goes, e.g. '/orders/' (the text is added as ?q=) */
  to: string;
  placeholder: string;
  label: string;
}

export function StaffShell({
  role,
  groups,
  home,
  account,
  search,
  children,
}: {
  role: string;
  groups: NavGroup[];
  home: string;
  /** the page with the person's own settings (shown in the user menu) */
  account: string;
  search?: ShellSearch;
  children: React.ReactNode;
}) {
  const path = usePathname() ?? '';
  const { call, me } = useApi();
  const [open, setOpen] = useState(false);
  // a new page closes the phone menu
  useEffect(() => setOpen(false), [path]);
  // Escape closes it too
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!me) {
    return (
      <main id="main" className="staff-auth">
        <div className="staff-auth-brand">
          <Brand home="/" role={role} />
        </div>
        {children}
      </main>
    );
  }

  const under = (href: string) => path === href || path.startsWith(href) || (href.length > 1 && path === href.slice(0, -1));
  const current = (it: NavItem) => under(it.href) || (it.also ?? []).some(under);
  const logout = async () => {
    await call('/auth/logout', { method: 'POST' });
    window.location.assign('/');
  };
  return (
    <ConfirmProvider>
    <div className={`shell${open ? ' menu-open' : ''}`}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="side" id="side-nav">
        <Brand home={home} role={role} />
        <nav aria-label={`${role} menu`}>
          {groups.map((g, gi) => (
            <div className="side-group" key={g.title ?? gi}>
              {g.title ? <p className="side-title">{g.title}</p> : null}
              <ul>
                {g.items.map((it) => (
                  <li key={it.href}>
                    <Link href={it.href} aria-current={current(it) ? 'page' : undefined}>
                      <NavIcon name={it.icon} />
                      <span>{it.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <button type="button" className="side-scrim" aria-hidden="true" tabIndex={-1} onClick={() => setOpen(false)} />
      <div className="shell-col">
        <header className="topbar">
          <button type="button" className="menu-btn" aria-expanded={open} aria-controls="side-nav" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
            <NavIcon name={open ? 'close' : 'menu'} />
          </button>
          <div className="topbar-brand">
            <Brand home={home} role={role} />
          </div>
          {search ? <TopSearch search={search} /> : <span className="topbar-gap" />}
          <UserMenu name={me.name} role={role} account={account} logout={logout} />
        </header>
        <main id="main" className="shell-main">
          <div className="shell-in">{children}</div>
        </main>
      </div>
    </div>
    </ConfirmProvider>
  );
}

/** Logo mark, name and the panel's role. */
function Brand({ home, role }: { home: string; role: string }) {
  return (
    <Link className="brand" href={home} aria-label={`NaamSaathi ${role} panel, home`}>
      <span className="brand-mark" aria-hidden>
        न
      </span>
      <span className="brand-name">
        Naam<span>Saathi</span>
      </span>
      <span className="brand-role">{role}</span>
    </Link>
  );
}

/** The search box at the top: sends the text to the list page that can search. */
function TopSearch({ search }: { search: ShellSearch }) {
  const router = useRouter();
  const [text, setText] = useState('');
  return (
    <form
      className="top-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const q = text.trim();
        router.push(q ? `${search.to}?q=${encodeURIComponent(q)}` : search.to);
      }}
    >
      <label className="visually-hidden" htmlFor="top-search">
        {search.label}
      </label>
      <NavIcon name="search" />
      <input id="top-search" type="search" value={text} maxLength={254} placeholder={search.placeholder} onChange={(e) => setText(e.target.value)} autoComplete="off" />
    </form>
  );
}

/** The person: initial, name and role; opens a small menu (own account, log out). */
function UserMenu({ name, role, account, logout }: { name: string | null | undefined; role: string; account: string; logout: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);
  const shown = name?.trim() || (role === 'admin' ? 'Admin' : 'Lawyer');
  return (
    <div className="user-menu" ref={box}>
      <button type="button" className="user-btn" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden>
          {shown.charAt(0).toUpperCase()}
        </span>
        <span className="user-text">
          <b>{shown}</b>
          <small>{role}</small>
        </span>
        <span className="caret" aria-hidden>
          ▾
        </span>
      </button>
      {open ? (
        <div className="user-pop">
          <Link href={account} onClick={() => setOpen(false)}>
            <NavIcon name="account" />
            <span>Account</span>
          </Link>
          <button type="button" onClick={() => void logout()}>
            <NavIcon name="logout" />
            <span>Log out</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The top of a page: an optional way back, the title, and the page's main action on the right
 * (e.g. "Add lawyer" on a list).
 */
export function PageHead({ title, back, action, children }: { title: React.ReactNode; back?: { href: string; label: string }; action?: { href: string; label: string }; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      {back ? <BackLink {...back} /> : null}
      <div className="page-head-row">
        <h1>{title}</h1>
        {action ? (
          <Link className="btn sm" href={action.href}>
            <span aria-hidden>+</span> {action.label}
          </Link>
        ) : null}
      </div>
      {children}
    </div>
  );
}

const FLASH_KEY = 'staff-flash';

/** Leave a message for the next page (after a save, the list says what happened). */
export function flash(text: string) {
  try {
    sessionStorage.setItem(FLASH_KEY, text);
  } catch {
    /* private mode: no message, nothing else breaks */
  }
}

/** Shows (once) the message the previous page left. */
export function Flash() {
  const [text, setText] = useState('');
  useEffect(() => {
    try {
      const t = sessionStorage.getItem(FLASH_KEY);
      if (t) {
        sessionStorage.removeItem(FLASH_KEY);
        setText(t);
      }
    } catch {
      /* ignore */
    }
  }, []);
  return text ? (
    <p className="alert ok" role="status">
      {text}
    </p>
  ) : null;
}


/** "← Orders": the way back from a detail or form page to its list. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link className="back-link" href={href}>
      <span aria-hidden>←</span> {label}
    </Link>
  );
}
