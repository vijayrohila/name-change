'use client';

import Link from 'next/link';
import { ErrorNote, Loading, PageHead, TableSearch, useTableSearch, when, Cols, TableScroll } from '@/components/ui';
import { useLoad } from '@/lib/api';

interface Item {
  id: string;
  orderId: string;
  caseNo: string;
  serviceId: string;
  serviceName: string;
  docLabel: string | null;
  docTypeKey: string;
  revision: number;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

/** "address_proof" → "Address proof" */
const humanKey = (k: string) => k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ');

/** Oldest first: the queue the team works through. Review happens on the order page. */
export default function DocumentQueue() {
  const { data, error } = useLoad<{ items: Item[] }>('/admin/documents/review-queue?limit=50');
  const search = useTableSearch(data?.items, (d) => [d.caseNo, d.serviceName, d.docLabel ?? humanKey(d.docTypeKey), d.mimeType]);
  return (
    <>
      <PageHead title="Documents waiting for review">
        <p className="mut small">Oldest first. Open the case to verify or reject.</p>
      </PageHead>
      {error ? <ErrorNote text={error} /> : null}
      {!data ? (
        <Loading />
      ) : !data.items.length ? (
        <p className="empty">Nothing to review.</p>
      ) : (
        <div className="card list-card">
          <div className="list-tools">
            <TableSearch id="doc-search" label="Search documents" placeholder="Case no., service or document" value={search.query} onChange={search.setQuery} shown={search.shown.length} total={search.total} note={data.items.length >= 50 ? 'oldest 50' : undefined} />
          </div>
          <TableScroll minWidth={800}>
            <table className="stack fixed">
              <Cols widths={[190, null, null, 200]} />
              <thead>
                <tr>
                  <th scope="col">Uploaded</th>
                  <th scope="col">Case</th>
                  <th scope="col">Document</th>
                  <th scope="col">File</th>
                </tr>
              </thead>
              <tbody>
                {search.shown.map((d) => (
                  <tr key={d.id}>
                    <td data-l="Uploaded">{when(d.uploadedAt)}</td>
                    <td data-l="Case">
                      <Link href={`/order/?id=${d.orderId}#documents`}>
                        <b>{d.caseNo}</b>
                      </Link>{' '}
                      <span className="mut small">{d.serviceName}</span>
                    </td>
                    <td data-l="Document">
                      {d.docLabel ?? humanKey(d.docTypeKey)}
                      {d.revision > 1 ? <span className="small mut"> · upload {d.revision}</span> : null}
                    </td>
                    <td data-l="File">
                      {d.mimeType} · {Math.ceil(d.sizeBytes / 1024)} KB
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          {search.searching && !search.shown.length ? <p className="empty">No document matches “{search.query.trim()}”.</p> : null}
        </div>
      )}
    </>
  );
}
