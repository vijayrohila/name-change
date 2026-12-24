# @naamsaathi/admin: admin panel

**Framework:** Next.js (App Router) with `output: 'export'` (static export). It builds to plain HTML/JS in `out/`, which Caddy serves on the same server, so no extra Node process and no extra cost. All data comes from the API in the browser.
**Domain:** `admin.naamsaathi.com`. Not indexed by search engines.

Contains: orders list and detail, document verification, status updates, assign a lawyer (by work type), lawyers (add / deactivate, Bar Council and notary numbers), payments and refunds, data-protection requests.

Talks only to `apps/api` under `/api/admin/*`. Login: email + password + 2-step OTP.
