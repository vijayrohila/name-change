# @naamsaathi/lawyer: lawyer panel

**Framework:** Next.js (App Router) with `output: 'export'` (static export). It builds to `out/` and is served by Caddy; there is no extra Node process.
**Domain:** `lawyer.naamsaathi.com`. Not indexed by search engines.

Contains: my cases (accept / decline, upload work), payouts, profile (work types: drafting, notary, e-stamp, newspaper ad).
Lawyers see only the details each case needs; customer phone and email are never sent to this app (DPDP data minimisation).

Talks only to `apps/api` under `/api/lawyer/*`. Accounts are created by the admin only.
