# @naamsaathi/web: customer website + dashboard

**Framework:** Next.js (React). Pages are rendered on the server, so Google can index them (city/state SEO pages).
**Domain:** `naamsaathi.com`

Contains:
- Public site: home, services, pricing, FAQ, city/state pages, privacy notice (EN + HI)
- Order wizards (Gazette name change + other services)
- Customer login / sign-up (mobile OTP, DPDP consent)
- Customer dashboard: My orders, documents upload, draft approval, payments, privacy and consent

Talks only to `apps/api` under `/api/customer/*`. Reference design: `prototype/index.html`.
