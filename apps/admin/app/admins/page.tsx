'use client';

import { newAdminSchema } from '@naamsaathi/shared';
import { useState } from 'react';
import { ActionButton, ErrorNote, Loading, Pill, Section, when } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface AdminRow { id: string; name: string | null; email: string | null; status: string; lastLoginAt: string | null; createdAt: string; passwordChangeRequired: boolean; isYou: boolean }

export default function Admins() {
  const { call } = useApi();
  const list = useLoad<AdminRow[]>('/admin/admins');
  const [form, setForm] = useState({ email: '', name: '', password: '' });
  const valid = newAdminSchema.safeParse(form);

  return (
    <>
      <h1>Admins</h1>
      <p className="mut small">
        People who can use this panel. A new admin gets a first password from you in person and must set their own at the first login; every login also needs
        a code sent to their email. You cannot switch yourself off, and there is always at least one active admin.
      </p>

      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card" style={{ padding: 8 }}>
          <table className="stack">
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
              {list.data.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.name} {a.isYou ? <span className="small mut">(you)</span> : null}
                  </td>
                  <td>{a.email}</td>
                  <td>
                    <Pill v={a.status} /> {a.passwordChangeRequired ? <span className="small mut">has not set own password yet</span> : null}
                  </td>
                  <td>{when(a.lastLoginAt)}</td>
                  <td>
                    {a.isYou ? null : a.status === 'ACTIVE' ? (
                      <ActionButton
                        label="Switch off"
                        className="btn sm light"
                        confirm={`Switch off ${a.name ?? 'this admin'}? They are signed out everywhere.`}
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
        </div>
      )}

      <Section title="Add an admin">
        <div className="inline-form">
          <div>
            <label htmlFor="a-name">Name</label>
            <input id="a-name" value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label htmlFor="a-email">Work email</label>
            <input id="a-email" type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label htmlFor="a-pw">First password (at least 12 characters)</label>
            <input id="a-pw" type="password" autoComplete="new-password" value={form.password} maxLength={128} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
          <ActionButton
            label="Add admin"
            disabled={!valid.success}
            run={async () => {
              const r = await call('/admin/admins', { method: 'POST', body: form });
              if (r.ok) {
                setForm({ email: '', name: '', password: '' });
                await list.reload();
              }
              return { ok: r.ok, message: r.ok ? 'Added. Give them the first password in person, not by email or chat.' : r.code === 'EMAIL_TAKEN' ? 'An account with this email already exists.' : r.message };
            }}
          />
        </div>
      </Section>
    </>
  );
}
