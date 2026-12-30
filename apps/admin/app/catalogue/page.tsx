'use client';

import Link from 'next/link';
import { ErrorNote, Loading, PageHead, Pill, rupees, TableSearch, useTableSearch, Cols, TableScroll } from '@/components/ui';
import { useLoad } from '@/lib/api';

interface Service {
  id: string;
  group: string;
  nameEn: string;
  basePricePaise: number;
  gstBps: number;
  isActive: boolean;
  updatedAt: string;
  plans: { code: string; pricePaise: number; isActive: boolean }[];
}

/** The lowest price a customer can see: the cheapest plan that is on, or the service price. */
const from = (s: Service) => {
  const on = s.plans.filter((p) => p.isActive).map((p) => p.pricePaise);
  return s.plans.length ? (on.length ? Math.min(...on) : null) : s.basePricePaise;
};

export default function Catalogue() {
  const list = useLoad<Service[]>('/admin/catalogue');
  const search = useTableSearch(list.data, (s) => [s.nameEn, s.id, s.group === 'NAME_CHANGE' ? 'name change' : 'legal documents', s.isActive ? 'active' : 'inactive']);
  return (
    <>
      <PageHead title="Catalogue">
        <p className="mut small">
          Names, prices, GST rate and which services and plans are on. The steps, form and document checklist of each service come from the code, so services
          are not added here.
        </p>
      </PageHead>
      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card list-card">
          <div className="list-tools">
            <TableSearch id="service-search" label="Search services" placeholder="Service name or kind" value={search.query} onChange={search.setQuery} shown={search.shown.length} total={search.total} note={undefined} />
          </div>
          <TableScroll minWidth={900}>
            <table className="stack fixed">
              <Cols widths={[null, 130, 150, 64, 110, 96, 84]} />
              <thead>
                <tr>
                  <th scope="col">Service</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Price before GST</th>
                  <th scope="col">GST</th>
                  <th scope="col">Plans</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {search.shown.map((s) => {
                  const price = from(s);
                  return (
                    <tr key={s.id}>
                      <td data-l="Service">
                        <Link href={`/catalogue/service/?id=${s.id}`}>{s.nameEn}</Link>
                      </td>
                      <td data-l="Kind">{s.group === 'NAME_CHANGE' ? 'Name change' : 'Legal documents'}</td>
                      <td data-l="Price before GST">{price === null ? '–' : `${s.plans.length ? 'from ' : ''}${rupees(price)}`}</td>
                      <td data-l="GST">{s.gstBps / 100}%</td>
                      <td data-l="Plans">{s.plans.length ? `${s.plans.filter((p) => p.isActive).length} of ${s.plans.length} on` : '–'}</td>
                      <td data-l="Status">
                        <Pill v={s.isActive ? 'ACTIVE' : 'INACTIVE'} />
                      </td>
                      <td>
                        <Link className="btn sm light" href={`/catalogue/service/?id=${s.id}`} aria-label={`Edit ${s.nameEn}`}>
                          Edit
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
          {search.searching && !search.shown.length ? <p className="empty">No service matches “{search.query.trim()}”.</p> : null}
        </div>
      )}
    </>
  );
}
