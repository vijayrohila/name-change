/** End-to-end: the admin team — list, add (own password at first login), switch off / on. */
import { adminLogin, cookiesOf, customerLogin, jar, staffLogin, startHarness, type Harness } from './harness.js';

let h: Harness;
let first = { cookie: '', id: '' };
const SECOND = { email: 'ops2@naamsaathi.com', name: 'Second Admin', password: 'given in person 2026' };
let second = { id: '', cookie: '', refresh: '' };

beforeAll(async () => {
  h = await startHarness(54_339);
  first = await adminLogin(h);
});

afterAll(async () => {
  await h?.close();
});

describe('the admin team', () => {
  it('admin only; the list shows who is who, and never a password', async () => {
    const priya = await customerLogin(h, '9876543210');
    expect((await h.call('GET', '/api/admin/admins', { cookie: priya })).statusCode).toBe(403);
    const list = (await h.call('GET', '/api/admin/admins', { cookie: first.cookie })).json();
    expect(list).toEqual([expect.objectContaining({ id: first.id, status: 'ACTIVE', isYou: true, passwordChangeRequired: false })]);
    expect(JSON.stringify(list)).not.toMatch(/argon|passwordHash/i);
  });

  it('adds an admin who must set their own password first; duplicates and weak passwords are refused', async () => {
    const res = await h.call('POST', '/api/admin/admins', { cookie: first.cookie, body: SECOND });
    expect(res.statusCode).toBe(201);
    second.id = res.json().id;
    expect((await h.call('POST', '/api/admin/admins', { cookie: first.cookie, body: SECOND })).json().code).toBe('EMAIL_TAKEN');
    expect((await h.call('POST', '/api/admin/admins', { cookie: first.cookie, body: { ...SECOND, email: 'x@naamsaathi.com', password: 'short' } })).statusCode).toBe(400);
    // the minimum is 8 characters: 7 is refused, 8 is accepted
    expect((await h.call('POST', '/api/admin/admins', { cookie: first.cookie, body: { ...SECOND, email: 'x@naamsaathi.com', password: 'abc1234' } })).statusCode).toBe(400);
    const eight = await h.call('POST', '/api/admin/admins', { cookie: first.cookie, body: { ...SECOND, email: 'eight@naamsaathi.com', name: 'Eight Chars', password: 'abcd1234' } });
    expect(eight.statusCode).toBe(201);
    await h.db.user.update({ where: { id: eight.json().id }, data: { status: 'INACTIVE' } });
    expect(await h.db.auditLog.count({ where: { action: 'ADMIN_CREATED', entityId: second.id, actorId: first.id } })).toBe(1);

    const login = await staffLogin(h, SECOND.email, SECOND.password);
    expect((await h.call('GET', '/api/admin/orders', { cookie: login.cookie })).json().code).toBe('PASSWORD_CHANGE_REQUIRED');
    const changed = await h.call('POST', '/api/staff/password', { cookie: login.cookie, body: { currentPassword: SECOND.password, newPassword: 'second admin own secret' } });
    second.cookie = jar({ ns_at: cookiesOf(changed).ns_at! });
    second.refresh = jar({ ns_rt: cookiesOf(changed).ns_rt! });
    expect((await h.call('GET', '/api/admin/admins', { cookie: second.cookie })).statusCode).toBe(200);
  });

  it('nobody switches themselves off', async () => {
    expect((await h.call('POST', `/api/admin/admins/${first.id}/deactivate`, { cookie: first.cookie })).json().code).toBe('CANNOT_DEACTIVATE_SELF');
  });

  it('switching an admin off ends their sessions; their leftover cookie cannot change the team; on again works', async () => {
    const firstRefresh = (await staffLogin(h, 'ops@naamsaathi.com', 'correct horse battery staple')).refresh;
    const off = await h.call('POST', `/api/admin/admins/${first.id}/deactivate`, { cookie: second.cookie });
    expect(off.json()).toEqual({ id: first.id, status: 'INACTIVE' });
    expect((await h.call('POST', '/api/auth/refresh', { cookie: firstRefresh })).statusCode).toBe(401);
    expect((await staffLogin(h, 'ops@naamsaathi.com', 'correct horse battery staple')).status).toBe(401);
    // the old access cookie still works for a few minutes, but not for team changes
    expect((await h.call('POST', `/api/admin/admins/${second.id}/deactivate`, { cookie: first.cookie })).json().code).toBe('ACCOUNT_INACTIVE');
    expect((await h.call('POST', '/api/admin/admins', { cookie: first.cookie, body: { ...SECOND, email: 'third@naamsaathi.com' } })).json().code).toBe('ACCOUNT_INACTIVE');

    expect((await h.call('POST', `/api/admin/admins/${first.id}/activate`, { cookie: second.cookie })).json()).toEqual({ id: first.id, status: 'ACTIVE' });
    expect((await staffLogin(h, 'ops@naamsaathi.com', 'correct horse battery staple')).status).toBe(200);
    expect(await h.db.auditLog.count({ where: { action: { in: ['ADMIN_DEACTIVATED', 'ADMIN_ACTIVATED'] }, entityId: first.id } })).toBe(2);
  });

  it('two admins switching each other off at once: one stays, there is always an active admin', async () => {
    first.cookie = (await staffLogin(h, 'ops@naamsaathi.com', 'correct horse battery staple')).cookie;
    const [a, b] = await Promise.all([
      h.call('POST', `/api/admin/admins/${second.id}/deactivate`, { cookie: first.cookie }),
      h.call('POST', `/api/admin/admins/${first.id}/deactivate`, { cookie: second.cookie }),
    ]);
    // the loser is refused: 401 when its session was already closed, 403 when it got in just before
    expect([a.statusCode, b.statusCode].sort()[0]).toBe(200);
    expect([401, 403]).toContain([a.statusCode, b.statusCode].sort()[1]);
    expect(await h.db.user.count({ where: { role: 'ADMIN', status: 'ACTIVE' } })).toBe(1);
  });
});
