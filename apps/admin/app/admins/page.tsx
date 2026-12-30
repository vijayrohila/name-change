'use client';

import { ActionButton, EmailText, ErrorNote, Flash, Loading, PageHead, Pill, TableSearch, useTableSearch, when, Cols, TableScroll } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface AdminRow { id: string; name: string | null; email: string | null; status: string; lastLoginAt: string | null; createdAt: string; passwordChangeRequired: boolean; isYou: boolean }

export default function Admins() {
  const { call } = useApi();
  const list = useLoad<AdminRow[]>('/admin/admins');
  const search = useTableSearch(list.data, (a) => [a.name, a.email, a.status.toLowerCase()]);

  return (
    <>
      <PageHead title="Admins" action={{ href: '/admins/new/', label: 'Add admin' }} />
      <Flash />
      <p className="mut small">
        People who can use this panel. A new admin gets a first password from you in person and must set their own at the first login; every login also needs
        a code sent to their email. You cannot switch yourself off, and there is always at least one active admin.
      </p>

      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card list-card">
          <div className="list-tools">
            <TableSearch id="admin-search" label="Search admins" placeholder="Name or email" value={search.query} onChange={search.setQuery} shown={search.shown.length} total={search.total} note={undefined} />
          </div>
          <TableScroll minWidth={900}>
            <table className="stack fixed">
              <Cols widths={[null, null, 260, 190, 130]} />
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last login</th>
                  <th scope="col"></th>
                </tr>
              </thead>
              <tbody>
                {search.shown.map((a) => (
                  <tr key={a.id}>
                    <td>
                      {a.name} {a.isYou ? <span className="small mut">(you)</span> : null}
                    </td>
                    <td data-l="Email" className="email-cell">{a.email ? <EmailText email={a.email} /> : '–'}</td>
                    <td>
                      <Pill v={a.status} /> {a.passwordChangeRequired ? <span className="small mut">has not set own password yet</span> : null}
                    </td>
                    <td>{when(a.lastLoginAt)}</td>
                    <td>
                      {a.isYou ? null : a.status === 'ACTIVE' ? (
                        <ActionButton
                          label="Switch off"
                          className="btn sm light"
                          confirm={{ title: `Switch off ${a.name ?? 'this admin'}?`, text: 'They are signed out everywhere and cannot log in until you switch them on again.', confirmLabel: 'Yes, switch off', tone: 'danger' }}
                          run={async () => {
                            const r = await call(`/admin/admins/${a.id}/deactivate`, { method: 'POST' });
                            await list.reload();
                            return { ok: r.ok, message: r.ok ? undefined : r.message };
                          }}
                        />
                      ) : (
                        <ActionButton
                          label="Switch on"
                          className="btn sm light"
                          run={async () => {
                            const r = await call(`/admin/admins/${a.id}/activate`, { method: 'POST' });
                            await list.reload();
                            return { ok: r.ok, message: r.ok ? undefined : r.message };
                          }}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          {search.searching && !search.shown.length ? <p className="empty">No admin matches “{search.query.trim()}”.</p> : null}
        </div>
      )}

    </>
  );
}
