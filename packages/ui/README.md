# @naamsaathi/ui

Shared by `web`, `admin` and `lawyer` (TypeScript source; the panels list it in `transpilePackages`).

| Import | What |
|---|---|
| `@naamsaathi/ui/theme.css` | Colour tokens (light and dark), Baloo 2 / Mukta via the `--font-head` / `--font-body` variables each app sets with `next/font`, buttons, cards, forms, tracker, tables |
| `@naamsaathi/ui/staff.css` | Staff panel layout (left side menu, phone drawer) and one look for every field |
| `@naamsaathi/ui/staff/api` | Staff panels ↔ API: httpOnly-cookie calls with one refresh + retry, `useLoad`, `StaffGate` (password + email-code login with countdown and resend, only for the panel's role) and `ChangePasswordForm` |
| `@naamsaathi/ui/staff/shell` | `StaffShell`: dark side menu with the logo block (groups, icons, current page marked, also on its detail pages via `also`), a white top bar with an optional search (`search={{ to, label, placeholder }}`, sends `?q=`) and the person's name with a menu (Account, Log out); on phones the menu folds behind a button (Esc closes it); `PageHead` (title, back link, main action), `BackLink`, `flash()` + `<Flash />` (a message for the next page) |
| `@naamsaathi/ui/staff/confirm` | `useConfirm()`: the confirmation popup (SweetAlert-like, on the browser's modal `<dialog>`; Esc / backdrop cancel, focus kept inside and returned; `tone: 'danger'` starts on Cancel). `ActionButton confirm={{ title, text, confirmLabel, tone }}` uses it. `useAlert()`: a message in the same popup with one OK button (`tone: 'success' \| 'error' \| 'info' \| 'warning'`). The website uses both too (`ConfirmProvider` in its layout; styles in `theme.css`) |
| `@naamsaathi/ui/staff/form` | `useForm(zodSchema, initial)` and the fields `TextField`, `TextAreaField`, `SelectField`, `CheckField`, `CheckGroupField`, `PasswordField`, plus `FormError`, `SubmitButton`, `rupeeText`/`rupeesToPaise`, and `FilterSelect`/`FilterCheck`/`FilterTabs` for list filters, `TableSearch` + `useTableSearch` for the search box of every data table |
| `@naamsaathi/ui/staff/widgets` | `rupees`, dates, `Pill`, `ActionButton` (optional confirm click), `Section` |
| `scripts/postbuild-static.mjs` | Run after `next build` of a static panel: dotted copies of segment files (client navigation on any static server) and a strict hashed CSP `<meta>` in every page |

A panel says who may use it:

```tsx
const PANEL: PanelConfig = { role: 'LAWYER', title: 'Lawyer login', meEndpoint: '/lawyer/me', wrongRoleMessage: '…' };
<ApiProvider panel={PANEL}><StaffGate>{children}</StaffGate></ApiProvider>
```

## Forms

Every staff form uses `useForm` with a Zod schema, preferably the same one the API checks
(`@naamsaathi/shared`), so the browser and the server agree:

- a field is checked when it is left, and again as the person types once it has shown an error;
- on submit every field is checked and the first wrong one gets the focus;
- the message sits under its field in plain words (`aria-invalid`, `aria-describedby`, `role="alert"`);
- a server answer about one field goes there with `setError(name, message)`, anything else with `setError('_form', message)`.

```tsx
const f = useForm(rejectDocumentSchema, { reason: '' });
<form noValidate onSubmit={f.submit(async (v) => { const r = await call(...); if (!r.ok) f.setError('_form', r.message); })}>
  <TextField form={f} name="reason" label="Reason to reject" maxLength={300} />
  <FormError form={f} />
  <SubmitButton busy={f.busy}>Reject</SubmitButton>
</form>
```

Do not write raw `<input>`/`<select>` in a panel page: use these fields so every field looks and behaves the same.

## Lists and forms live on separate pages

A list page shows the table and filters only, with its main action at the top right
(`<PageHead title="Lawyers" action={{ href: '/lawyers/new/', label: 'Add lawyer' }} />`).
The form is its own page (`/lawyers/new/`, `/admins/new/`, `/payouts/new/`, `/catalogue/service/?id=…`)
with `back` to the list. After a save it calls `flash('… added.')` and goes back to the list,
which shows the message with `<Flash />`. Small actions inside a row (mark paid, switch off) stay in the row.

Every data table has a search box (`TableSearch`) as the first item of its `list-tools`: as-you-type over the loaded rows (`useTableSearch`, every word must match), or on Enter for a server search (`onSubmit`, e.g. Orders by case no. or a full mobile/email via blind index; encrypted personal data is never matched in part). When a list stops at the API's page size, its `note` says so.

A list page puts its filters and its table in one card: `<div className="card list-card"><div className="list-tools">…filters…</div><table>…</table></div>`.

## Asking before risky changes

Never a "click again" button: every risky action asks in the popup.

```tsx
const confirm = useConfirm();
if (!(await confirm({ title: 'Refund ₹999?', text: 'This cannot be undone.', confirmLabel: 'Yes, refund', tone: 'danger' }))) return;
```

## Data tables that never squeeze

Wrap every data table in `<TableScroll minWidth={…}>` and give it `<table className="stack fixed"><Cols widths={[…]} />`:
narrow columns (dates, amounts, switches, buttons) get a pixel width, `null` columns share the rest.
Columns then never move between tabs, searches or an empty result; button text never wraps; a
table fits its card from 1280px up (keep `minWidth` ≤ 900), scrolls sideways inside its card below
that, and becomes one card per row on phones (≤600px). Emails use `<EmailText>` so they wrap after the "@".
The browser tests load every panel page at 1920, 1440, 1366, 1280, 1024, 900, 768 and 390px and fail on a
sideways page, a wrapped button or a cut heading.
