'use client';

import Link from 'next/link';
import { BarChart, rupeesShort, Stat, Todo } from '@naamsaathi/ui/staff/overview';
import { ErrorNote, Loading, PageHead, Pill, rupees, when, Cols, TableScroll } from '@/components/ui';
import { useLoad } from '@/lib/api';

interface Dashboard {
  asOf: string;
  today: { newOrders: number; billedPaise: number; inProgress: number; onHold: number; paymentPending: number };
  attention: {
    ordersWithoutLawyer: number;
    refundsDue: number;
    noUpdate5Days: number;
    lawyerFeesToApprove: number;
    privacyDueIn7Days: number;
    privacyOverdue: number;
    payoutsToPay: number;
    payoutsToPayPaise: number;
  };
  days: { day: string; orders: number; billedPaise: number }[];
  recent: { id: string; caseNo: string; serviceId: string; serviceName: string; planName: string | null; stageLabel: string; state: string; totalPaise: number; createdAt: string }[];
}
interface SystemStatus {
  checks: { key: string; label: string; status: 'OK' | 'FAIL' | 'SKIPPED' }[];
}


export default function Overview() {
  const d = useLoad<Dashboard>('/admin/dashboard');
  const sys = useLoad<SystemStatus>('/admin/system');
  const today = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());

  return (
    <>
      <PageHead title="Overview">
        <p className="mut small">
          {today} · India time{d.data ? ` · updated ${when(d.data.asOf)}` : ''}{' '}
          <button type="button" className="lnk small" onClick={() => void Promise.all([d.reload(), sys.reload()])}>
            Refresh
          </button>
        </p>
      </PageHead>
      {d.error ? <ErrorNote text={d.error} /> : null}
      {!d.data ? <Loading /> : <Body data={d.data} sys={sys.data} />}
    </>
  );
}

function Body({ data, sys }: { data: Dashboard; sys: SystemStatus | null }) {
  const t = data.today;
  const a = data.attention;
  const failing = sys?.checks.filter((c) => c.status === 'FAIL') ?? [];
  return (
    <>
      <section aria-label="Today" className="stat-row">
        <Stat label="New orders today" value={String(t.newOrders)} href="/orders/" />
        <Stat label="Billed today" value={rupees(t.billedPaise)} hint="GST invoices minus credit notes" href="/gst-report/" />
        <Stat label="In progress" value={String(t.inProgress)} href="/orders/?state=IN_PROGRESS" />
        <Stat label="On hold" value={String(t.onHold)} hint={`${t.paymentPending} waiting for payment`} href="/orders/?state=ON_HOLD" />
      </section>

      <div className="dash-grid">
        <section className="card dash-card" aria-labelledby="att-h">
          <h2 id="att-h">Needs attention</h2>
          <ul className="todo">
            <Todo n={a.ordersWithoutLawyer} text="paid orders waiting for a lawyer" href="/orders/?needs=lawyer" urgent />
            <Todo n={a.refundsDue} text="cancelled orders with money to refund" href="/orders/?needs=refund" urgent />
            <Todo n={a.noUpdate5Days} text="open orders with no update for 5+ days" href="/orders/?late=1" />
            <Todo n={a.lawyerFeesToApprove} text="closed cases: lawyer fees to approve" href="/orders/?needs=fee" />
            <Todo n={a.privacyOverdue} text="privacy requests overdue" href="/requests/" urgent />
            <Todo n={a.privacyDueIn7Days} text="privacy requests due in the next 7 days" href="/requests/" />
            <Todo n={a.payoutsToPay} text={`lawyer payouts to pay${a.payoutsToPay ? ` (${rupees(a.payoutsToPayPaise)})` : ''}`} href="/payouts/" />
          </ul>
        </section>

        <section className="card dash-card" aria-labelledby="sys-h">
          <h2 id="sys-h">System</h2>
          {!sys ? (
            <Loading />
          ) : failing.length ? (
            <p className="status-line bad">
              <span aria-hidden>✕</span> {failing.length} check{failing.length > 1 ? 's' : ''} failing: {failing.map((c) => c.label).join(', ')}
            </p>
          ) : (
            <p className="status-line ok">
              <span aria-hidden>✓</span> All checks are passing
            </p>
          )}
          <p className="small mut">Database, server errors, messages, backups, clean-up, payment check and disk, every 15 minutes.</p>
          <Link className="btn sm light" href="/system/">
            Open System
          </Link>
        </section>
      </div>

      <div className="dash-grid">
        <BarChart
          title="Orders per day"
          note="Last 30 days, by the day the order was placed."
          days={data.days}
          value={(x) => x.orders}
          format={(v) => `${v} order${v === 1 ? '' : 's'}`}
          axis={(v) => String(v)}
          integer
        />
        <BarChart
          title="Billed per day"
          note="Last 30 days, GST invoices minus credit notes, in rupees."
          days={data.days}
          value={(x) => x.billedPaise}
          format={rupees}
          axis={rupeesShort}
        />
      </div>

      <section className="card list-card dash-recent" aria-labelledby="rec-h">
        <div className="list-tools">
          <h2 id="rec-h">Latest orders</h2>
          <Link className="btn sm light" href="/orders/">
            All orders
          </Link>
        </div>
        <TableScroll minWidth={760}>
          <table className="stack fixed">
            <Cols widths={[110, null, 150, 130, 190]} />
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Service</th>
                <th scope="col">Status</th>
                <th scope="col">Total</th>
                <th scope="col">Placed</th>
              </tr>
            </thead>
            <tbody>
              {data.recent.map((o) => (
                <tr key={o.id}>
                  <td data-l="Case">
                    <Link href={`/order/?id=${o.id}`}>
                      <b>{o.caseNo}</b>
                    </Link>
                  </td>
                  <td data-l="Service">
                    {o.serviceName}
                    {o.planName ? <span className="small mut"> · {o.planName}</span> : null}
                  </td>
                  <td data-l="Status">
                    <Pill v={o.state} />
                  </td>
                  <td data-l="Total">{rupees(o.totalPaise)}</td>
                  <td data-l="Placed">{when(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        {!data.recent.length ? <p className="empty">No orders yet.</p> : null}
      </section>
    </>
  );
}
