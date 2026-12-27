'use client';

import { ErrorNote, Loading, Pill, Section, when } from '@/components/ui';
import { useLoad } from '@/lib/api';

interface Check { key: string; label: string; status: 'OK' | 'FAIL' | 'SKIPPED'; detail: string }
interface Status {
  checkedAt: string;
  checks: Check[];
  heartbeats: Record<string, { lastOkAt: string | null; lastFailAt: string | null; detail: string | null }>;
  alerts: { key: string; firing: boolean; since: string; lastSentAt: string | null; detail: string | null }[];
}

const JOB: Record<string, string> = { retention: 'Nightly clean-up (02:30)', backup: 'Database backup (03:30)' };

export default function System() {
  const s = useLoad<Status>('/admin/system');
  const d = s.data;
  return (
    <>
      <h1>System</h1>
      <p className="mut small">
        These checks run every 15 minutes. When one fails, every admin gets an email (again every 6 hours while it lasts) and another when it is back to normal.
        If the whole server is down it cannot send email: the outside uptime check set up on the server covers that.
      </p>
      <p>
        <button type="button" className="btn sm light" onClick={() => void s.reload()}>
          Check again
        </button>{' '}
        {d ? <span className="small mut">checked {when(d.checkedAt)}</span> : null}
      </p>
      {s.error ? <ErrorNote text={s.error} /> : null}
      {!d ? (
        <Loading />
      ) : (
        <>
          <div className="card" style={{ padding: 8 }}>
            <table className="stack">
              <thead>
                <tr>
                  <th scope="col">Check</th>
                  <th scope="col">Status</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {d.checks.map((c) => (
                  <tr key={c.key}>
                    <td>{c.label}</td>
                    <td>
                      <Pill v={c.status === 'OK' ? 'OK' : c.status === 'FAIL' ? 'FAILED' : 'SKIPPED'} />
                    </td>
                    <td className="small">{c.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Section title="Background jobs">
            <ul>
              {Object.entries(JOB).map(([k, label]) => {
                const h = d.heartbeats[k];
                return (
                  <li key={k}>
                    <b>{label}</b>: last success {when(h?.lastOkAt)}
                    {h?.lastFailAt ? `, last failure ${when(h.lastFailAt)}` : ''}
                    {h?.detail ? <span className="small mut"> ({h.detail})</span> : null}
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section title="Alerts">
            {d.alerts.length === 0 ? (
              <p className="mut">No alerts so far.</p>
            ) : (
              <ul>
                {d.alerts.map((a) => (
                  <li key={a.key}>
                    <Pill v={a.firing ? 'FAILED' : 'OK'} /> {a.detail} <span className="small mut">since {when(a.since)}, last email {when(a.lastSentAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </>
  );
}
