'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Dictionary } from '@/lib/dictionaries';
import { useHref } from './api-context';
import { EmailConfirm } from './email-confirm';
import { LoginForm } from './login-form';
import { MyOrders } from './my-orders';
import { OrderView } from './order-view';
import { PrivacyCenter } from './privacy-center';
import { LogoutButton, RequireLogin } from './require-login';

/** Thin client shells for the private pages (the server pages around them set noindex). */

export function LoginPage({ t }: { t: Dictionary }) {
  const router = useRouter();
  const to = useHref();
  return (
    <div className="auth">
      <div className="side">
        <h2>{t.lgSideH}</h2>
        <p>{t.lgSideP}</p>
        <ul>
          {[t.lgSide1, t.lgSide2, t.lgSide3, t.lgSide4].map((x) => (
            <li key={x}>✓ {x}</li>
          ))}
        </ul>
      </div>
      <div className="main">
        <h1 style={{ fontSize: 32 }}>{t.loginH1}</h1>
        <LoginForm t={t} onDone={() => router.push(to('/my-orders'))} />
      </div>
    </div>
  );
}

export function MyOrdersPage({ t }: { t: Dictionary }) {
  const to = useHref();
  return (
    <RequireLogin t={t}>
      {(me, reload) => (
        <>
          <div className="vhead" style={{ justifyContent: 'space-between' }}>
            <div>
              <h1 style={{ marginBottom: 4 }}>{t.myOrdersH1}</h1>
              <span className="mut">{me.name ?? me.mobile}</span>
            </div>
            <div className="acts">
              <Link className="btn sm" href={to('/services')}>
                {t.newOrder}
              </Link>
              <Link className="btn light sm" href={to('/my-orders/privacy')}>
                {t.pvH}
              </Link>
              <LogoutButton t={t} />
            </div>
          </div>
          <EmailConfirm t={t} me={me} onDone={reload} />
          <MyOrders t={t} />
        </>
      )}
    </RequireLogin>
  );
}

export function OrderPage({ t, id }: { t: Dictionary; id: string }) {
  return <RequireLogin t={t}>{(me) => <OrderView id={id} t={t} me={me} />}</RequireLogin>;
}

export function PrivacyPage({ t }: { t: Dictionary }) {
  const to = useHref();
  return (
    <RequireLogin t={t}>
      {() => (
        <>
          <nav className="crumb" aria-label="Breadcrumb">
            <Link href={to('/my-orders')}>← {t.myOrders}</Link>
          </nav>
          <h1>{t.privacyH1}</h1>
          <PrivacyCenter t={t} />
        </>
      )}
    </RequireLogin>
  );
}
