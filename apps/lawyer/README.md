# @naamsaathi/lawyer: lawyer panel

**Next.js 16 static export** (no server process): `npm run build -w @naamsaathi/lawyer` writes
`out/`, which Caddy serves at `lawyer.naamsaathi.com` with `noindex`. English for now.

```bash
npm run dev -w @naamsaathi/lawyer   # http://localhost:3002 (API on API_URL; LAWYER_URL must allow it)
```

Accounts are created by the admin only (admin panel → Lawyers). Login: password + email code.

| Page | What |
|---|---|
| `/tasks/` | My cases: to do (by due date, overdue flagged) and done |
| `/task/?id=` | The brief, the customer-approved text the work needs, accept / decline (reason), upload the work, see why it was returned |
| `/earnings/` | Approved but not yet paid, being transferred, paid so far; payouts with the bank reference |
| `/account/` | Profile and password change |

**Data minimisation (DPDP):** the API never sends a lawyer the customer's mobile, email, address
or uploaded documents, only the case number, service, state, case type, the brief (which the
admin panel refuses if it contains a phone number or email) and the approved draft text.

**Security:** the same as the admin panel. Shared code in `packages/ui` (`staff/api`,
`staff/widgets`, `scripts/postbuild-static.mjs`): strict hashed CSP in every page, httpOnly
cookie login, uploads straight to private S3 with the API checking the real file type.
