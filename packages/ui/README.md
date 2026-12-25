# @naamsaathi/ui

Shared by `web`, `admin` and `lawyer` (TypeScript source; the panels list it in `transpilePackages`).

| Import | What |
|---|---|
| `@naamsaathi/ui/theme.css` | Colour tokens (light and dark), Baloo 2 / Mukta via the `--font-head` / `--font-body` variables each app sets with `next/font`, buttons, cards, forms, tracker, tables |
| `@naamsaathi/ui/staff.css` | Extra layout for the staff panels |
| `@naamsaathi/ui/staff/api` | Staff panels ↔ API: httpOnly-cookie calls with one refresh + retry, `useLoad`, and `StaffGate` (password + email-code login, only for the panel's role) |
| `@naamsaathi/ui/staff/widgets` | `rupees`, dates, `Pill`, `ActionButton` (optional confirm click), `Section` |
| `scripts/postbuild-static.mjs` | Run after `next build` of a static panel: dotted copies of segment files (client navigation on any static server) and a strict hashed CSP `<meta>` in every page |

A panel says who may use it:

```tsx
const PANEL: PanelConfig = { role: 'LAWYER', title: 'Lawyer login', meEndpoint: '/lawyer/me', wrongRoleMessage: '…' };
<ApiProvider panel={PANEL}><StaffGate>{children}</StaffGate></ApiProvider>
```
