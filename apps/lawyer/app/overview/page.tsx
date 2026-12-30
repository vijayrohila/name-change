'use client';

import Link from 'next/link';
import { BarChart, rupeesShort, Stat, Todo } from '@naamsaathi/ui/staff/overview';
import { PageHead } from '@naamsaathi/ui/staff/shell';
import { day, ErrorNote, Loading, Pill, rupees, when } from '@naamsaathi/ui/staff/widgets';
import { Cols, TableScroll } from '@naamsaathi/ui/staff/form';
import { useLoad } from '@/lib/api';

interface Overview {
  asOf: string;
  counts: { toAccept: number; inWork: number; returned: number; withTeam: number; approved: number };
  overdue: number;
  dueIn2Days: number;
  next: { id: string; caseNo: string; service: string; workType: string; status: string; dueAt: string; payoutPaise: number }[];
  days: { day: string; earnedPaise: number }[];
  earnings: { approvedNotInPayoutPaise: number; approvedNotInPayoutTasks: number; payoutPendingPaise: number; paidPaise: number };
}

export default function LawyerOverview() {
  const o = useLoad<Overview>('/lawyer/overview');
  const today = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());
  return (
    <>
      <PageHead title="Overview">
        <p className="mut small">
          {today} · India time{o.data ? ` · updated ${when(o.data.asOf)}` : ''}{' '}
          <button type="button" className="lnk small" onClick={() => void o.reload()}>
            Refresh
          </button>
        </p>
      </PageHead>
      {o.error ? <ErrorNote text={o.error} /> : null}
      {!o.data ? <Loading /> : <Body o={o.data} />}
    </>
  );
}

function Body({ o }: { o: Overview }) {
  const c = o.counts;
  const e = o.earnings;
  return (
    <>
      <section aria-label="My work" className="stat-row">
        <Stat label="New cases to accept" value={String(c.toAccept)} href="/tasks/" />
        <Stat label="In work" value={String(c.inWork + c.returned)} hint={c.returned ? `${c.returned} returned to fix` : undefined} href="/tasks/" />
        <Stat label="With the team for checking" value={String(c.withTeam)} href="/tasks/" />
        <Stat label="Next payout" value={rupees(e.approvedNotInPayoutPaise + e.payoutPendingPaise)} hint={`${rupees(e.paidPaise)} paid so far`} href="/earnings/" />
      </section>

      <div className="dash-grid">
        <section className="card dash-card" aria-labelledby="att-h">
          <h2 id="att-h">Needs attention</h2>
          <ul className="todo">
            <Todo n={o.overdue} text="cases past their due date" href="/tasks/" urgent />
            <Todo n={o.dueIn2Days} text="cases due in the next 2 days" href="/tasks/" />
            <Todo n={c.toAccept} text="new cases waiting for you to accept or decline" href="/tasks/" />
            <Todo n={c.returned} text="cases returned by the team: upload the work again" href="/tasks/" />
          </ul>
        </section>
        <BarChart
          title="Earned per day"
          note="Last 30 days, by the day the team approved your work."
          days={o.days}
          value={(x) => x.earnedPaise}
          format={rupees}
          axis={rupeesShort}
        />
      </div>

      <section className="card list-card dash-recent" aria-labelledby="next-h">
        <div className="list-tools">
          <h2 id="next-h">Due next</h2>
          <Link className="btn sm light" href="/tasks/">
            All my cases
          </Link>
        </div>
        <TableScroll minWidth={720}>
          <table className="stack fixed">
            <Cols widths={[null, 120, 140, 130, 120]} />
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Work</th>
                <th scope="col">Status</th>
                <th scope="col">Due</th>
                <th scope="col">Payout</th>
              </tr>
            </thead>
            <tbody>
              {o.next.map((t) => (
                <tr key={t.id}>
                  <td data-l="Case">
                    <Link href={`/task/?id=${t.id}`}>
                      <b>{t.caseNo}</b>
                    </Link>{' '}
                    <span className="small mut">{t.service}</span>
                  </td>
                  <td data-l="Work">{t.workType}</td>
                  <td data-l="Status">
                    <Pill v={t.status} />
                  </td>
                  <td data-l="Due" className={new Date(t.dueAt).getTime() < Date.now() && t.status !== 'SUBMITTED' ? 'late' : undefined}>
                    {day(t.dueAt)}
                  </td>
                  <td data-l="Payout">{rupees(t.payoutPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        {!o.next.length ? <p className="empty">No open cases right now.</p> : null}
      </section>
    </>
  );
}
