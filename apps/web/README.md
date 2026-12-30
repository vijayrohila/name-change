# @naamsaathi/web: customer website + dashboard

**Next.js 16 (App Router, React 19)** · Domain `naamsaathi.com` · Design from `prototype/index.html`.

```bash
npm run dev -w @naamsaathi/web     # http://localhost:3000 (the API must run on API_URL)
npm run build -w @naamsaathi/web && npm run start -w @naamsaathi/web
```

Settings (root `.env`): `WEB_URL` (this site's public address: canonical URLs, sitemap),
`API_URL` (the API as browsers reach it), `API_INTERNAL_URL` (the API as this server reaches it,
e.g. `http://127.0.0.1:4000` on the server), `S3_UPLOAD_ORIGIN` (the documents bucket, for the CSP).

## Pages

| URL (English · Hindi under `/hi`) | Kind | What |
|---|---|---|
| `/` | public | Home: services, how it works, why us, Gazette plans, FAQ |
| `/services` | public | All services by group |
| `/services/[id]` | public | One service: plans, document checklist per case type, steps, price |
| `/privacy` | public | Privacy notice (DPDP), linked from the consent box |
| `/name-change` | public | Hub: every state and union territory |
| `/name-change/[state]` | public | Local page per state/UT (36): steps with the local newspaper language, live plans and documents, city links, FAQ (FAQPage JSON-LD), photo with its licence credit. Data: `lib/places.ts`, text: `lib/place-copy.ts` |
| `/name-change/[state]/[city]` | public | Local page per main city (~95). The order button carries `?state=XX` so the order form starts with the state chosen |
| `/guides`, `/guides/[slug]` | public | 9 guides (`lib/guides.ts`): one per Gazette case type with that case's live document checklist and a "Start" button that opens the order form with the case chosen (`?case=`), plus 2 general guides. Article + FAQPage JSON-LD |
| `/about` | public | Who we are, who does the work, promises, data (`lib/site-pages.ts`) |
| `/contact` | public | Email, phone, WhatsApp, office and grievance officer from the server settings `CONTACT_*` / `GRIEVANCE_OFFICER_*` (checked before use; empty = "coming soon"). ContactPage JSON-LD |
| `/track` | public | "Track my case": case number + mobile OTP login, then the customer's own case opens (`GET /api/customer/orders/by-case/:caseNo`; someone else's number looks missing) |
| `/terms`, `/refund-policy` | public | Terms of service and refund policy (`lib/legal.ts`, draft for legal review); linked in the footer and next to the order button |
| `/order/[id]` | noindex | Order wizard built from the service's catalogue config |
| `/login` | noindex | Mobile OTP login; new numbers give DPDP consent |
| `/my-orders`, `/my-orders/[id]` | noindex | Orders; tracker, payment (Razorpay), document upload, drafts, timeline |
| `/my-orders/privacy` | noindex | Consent, data download, DPDP requests |

## SEO (docs/STANDARDS.md 2)

- Every page is rendered on the server with a unique `<title>` and description, one `<h1>`, a
  canonical URL, `hreflang` en-IN / hi-IN / x-default, Open Graph, and JSON-LD (Organization +
  WebSite / ItemList / FAQPage on home, Service + Offer + BreadcrumbList on service pages).
- English has no prefix and Hindi lives under `/hi` (`proxy.ts` rewrites to `app/[lang]`);
  `/en/...` redirects (308) to the single English URL.
- `sitemap.xml` lists every public page in both languages with alternates; `robots.txt` allows
  crawling (private pages are `noindex` in their metadata, which crawlers must be able to read).
- Fonts are self-hosted with `next/font` (Devanagari included); no icon font or CDN.

## Security

- **Strict CSP with a fresh nonce per request** (`proxy.ts`): no inline script runs unless Next.js
  rendered it; `'strict-dynamic'` lets Razorpay Checkout load when the customer pays. In the
  browser Zod runs "jitless", so nothing needs `eval`. HSTS, `X-Frame-Options: DENY`, no
  `X-Powered-By`, a strict Permissions-Policy (`next.config.ts`).
- Login lives in the API's httpOnly cookies; page scripts never see a token. A 401 triggers one
  refresh, then the call is repeated once. The login check (`/customer/me`) runs only when the
  API's hint cookie `ns_web_in=1` is present (no token in it), so logged-out visitors make no call.
- Files go from the browser straight to private S3 with the pre-signed form; the API checks them.
- Forms use the same Zod rules as the API (`@naamsaathi/shared`), and the price shown is computed
  by the same `computePrice()` the API charges.

## Checked

On a real stack (PostgreSQL 16 + built API + built site): 30 HTTP checks (one `<h1>`, canonical,
hreflang, JSON-LD, a nonce on every script and a new one per request, `/en` redirect, Hindi pages,
404s, `noindex` on private pages, sitemap, CORS) and 17 checks in a real browser (headless Edge):
wizard validation, live price, Gazette preview, OTP login with unticked consent, order placed and
stored encrypted, payment failure message, My orders, privacy page, Hindi dashboard, logout, and
no console errors or CSP violations.

## Not done yet

- State and city pages (local SEO), blog, refund policy and terms pages (text from the client).
- WhatsApp chat link and the support number, once the business number exists.
