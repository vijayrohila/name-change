import { PRIVACY_NOTICE_VERSION } from '@naamsaathi/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/json-ld';
import { dictionary, isLang } from '@/lib/i18n';
import { breadcrumbs, pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const t = dictionary(lang);
  return pageMetadata({ lang, path: '/privacy', title: t.pnTitle, description: t.cnSum });
}

/** The privacy notice the consent box links to (DPDP Rules, Rule 3). English and Hindi. */
export default async function Privacy({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = dictionary(lang);
  return (
    <main id="main" className="band">
      <JsonLd items={[breadcrumbs([{ name: t.home, path: '/' }, { name: t.pnTitle, path: '/privacy' }], lang)]} />
      <div className="in prose">
        <h1>{t.pnTitle}</h1>
        <p className="pill warn">{t.pnDraft}</p>
        <p className="small mut">Version {PRIVACY_NOTICE_VERSION}</p>
        <p>{t.pnWho}</p>

        <h2>{t.thData}</h2>
        <div className="pnt">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.thData}</th>
                <th scope="col">{t.thWhy}</th>
              </tr>
            </thead>
            <tbody>
              {t.pnRows.map(([data, why]) => (
                <tr key={data}>
                  <td>{data}</td>
                  <td>{why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2>{t.pnShareH}</h2>
        <p>{t.pnShare}</p>
        <h2>{t.pnKeepH}</h2>
        <p>{t.pnKeep}</p>
        <h2>{t.pnRightsH}</h2>
        <ul>
          {t.pnRights.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <h2>{t.pnChildH}</h2>
        <p>{t.pnChild}</p>
        <h2>{t.pnGrvH}</h2>
        <p>{t.pnGrv}</p>
        <p>{t.pnBoard}</p>
      </div>
    </main>
  );
}
