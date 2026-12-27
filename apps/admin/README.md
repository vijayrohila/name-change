# @naamsaathi/admin: admin panel

**Next.js 16 static export** (no server process): `npm run build -w @naamsaathi/admin` writes
`out/`, which Caddy serves at `admin.naamsaathi.com` with `noindex`. English only (internal team).

```bash
npm run dev -w @naamsaathi/admin    # http://localhost:3001 (API on API_URL; ADMIN_URL must allow it)
```

Log in with an admin account (`npm run admin:create -w @naamsaathi/api`): password + email code.

| Page | What |
|---|---|
| `/orders/` | All orders, filter by status, "no update for 5+ days" flag, keyset pages |
| `/order/?id=` | One case: customer, answers, documents (view / verify / reject), drafts, steps (advance / hold / resume / cancel), payments and refunds, lawyer tasks, timeline |
| `/documents/` | Documents waiting for review, oldest first |
| `/admins/` | The admin team: add an admin (own password at first login), switch off / on |
| `/system/` | Health checks (database, errors, messages, nightly jobs, backup, disk), job heartbeats and alerts |
| `/catalogue/` | Names, prices, GST rate, timelines and on/off of services and plans (the workflow stays in the code) |
| `/lawyers/`, `/lawyer/?id=` | Add lawyers, list by work type and city, bank details (audited), switch off / on |
| `/payouts/` | Create a payout for a period, mark it paid with the UTR |
| `/reconciliation/` | Daily payment check against Razorpay: results, findings with what to do, check a day now |
| `/gst-report/` | GSTR-1 figures for a month or quarter; CSV per section for the CA's GST Offline Tool |
| `/requests/`, `/request/?id=` | DPDP requests: read (audited), answer, erase a customer |
| `/account/` | Change password |

**Security.** Static files cannot get a per-request nonce, so after `next build` the script
`packages/ui/scripts/postbuild-static.mjs` hashes every inline script of every page and writes a strict
Content-Security-Policy `<meta>` (`script-src 'self' 'sha256-…'`, no `'unsafe-inline'`); Caddy
adds the header-only protections (frame-ancestors, HSTS, nosniff, noindex). Login is the API's
httpOnly cookies; every action is checked and audited by the API. The same script also writes
the segment files client-side navigation asks for under their dotted names, so any static server works.
