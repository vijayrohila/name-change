'use client';

import Link from 'next/link';
import { ErrorNote, Loading, when } from '@/components/ui';
import { useLoad } from '@/lib/api';

interface Item {
  id: string;
  orderId: string;
  caseNo: string;
  serviceId: string;
  docTypeKey: string;
  revision: number;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

/** Oldest first: the queue the team works through. Review happens on the order page. */
export default function DocumentQueue() {
  const { data, error } = useLoad<{ items: Item[] }>('/admin/documents/review-queue?limit=50');
  return (
    <>
      <h1>Documents waiting for review</h1>
      {error ? <ErrorNote text={error} /> : null}
      {!data ? (
        <Loading />
      ) : !data.items.length ? (
        <p className="empty">Nothing to review.</p>
      ) : (
        <div className="card" style={{ padding: 8 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Uploaded</th>
                <th scope="col">Case</th>
                <th scope="col">Document</th>
                <th scope="col">File</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((d) => (
                <tr key={d.id}>
                  <td data-l="Uploaded">{when(d.uploadedAt)}</td>
                  <td data-l="Case">
                    <Link href={`/order/?id=${d.orderId}#documents`}>
                      <b>{d.caseNo}</b>
                    </Link>{' '}
                    <span className="mut small">{d.serviceId}</span>
                  </td>
                  <td data-l="Document" className="mono">
                    {d.docTypeKey} (upload {d.revision})
                  </td>
                  <td data-l="File">
                    {d.mimeType} · {Math.ceil(d.sizeBytes / 1024)} KB
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
