import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Fa, Tile } from '@/components/fa';
import { dictionary, isLang } from '@/lib/i18n';
import { pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const t = dictionary(lang);
  return pageMetadata({ lang, path: '/team', title: t.tlH, description: t.tlP, noindex: true });
}

/** Team login: the way to the two staff panels (they have their own password + email-code login). */
export default async function Page({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = dictionary(lang);
  const admin = (process.env['ADMIN_URL'] || 'http://localhost:3001').replace(/\/$/, '');
  const lawyer = (process.env['LAWYER_URL'] || 'http://localhost:3002').replace(/\/$/, '');
  const cards = [
    { href: `${admin}/`, title: t.tlAdmin, text: t.tlAdminP, icon: 'user-shield', g: ['#7c6cff', '#3d38a8'] },
    { href: `${lawyer}/`, title: t.tlLawyer, text: t.tlLawyerP, icon: 'scale-balanced', g: ['#ff8a5c', '#e2401f'] },
  ] as const;
  return (
    <main id="main" className="appv band">
      <div className="in team">
        <span className="kick">
          <Fa name="lock" /> {t.teamLogin}
        </span>
        <h1>{t.tlH}</h1>
        <p className="mut">{t.tlP}</p>
        <div className="team-cards">
          {cards.map((c) => (
            <a key={c.title} className="svc" href={c.href} rel="nofollow">
              <Tile icon={c.icon} g={c.g} />
              <b>{c.title}</b>
              <span className="ds">{c.text}</span>
              <div className="ft">
                <em />
                <span className="go">
                  {t.tlGo} <Fa name="arrow-right" />
                </span>
              </div>
            </a>
          ))}
        </div>
      </div>
    </main>
  );
}
