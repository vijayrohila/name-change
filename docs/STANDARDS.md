# Engineering standards (mandatory)

These rules apply to **every** change in this repo. A feature is not done until it meets them.
Owner's requirement (24 Dec 2026): full security, customer data encrypted, every public page SEO-ready, a secure and fast API, every query optimised.

---

## 1. Security

### 1.1 Customer data is encrypted
| Layer | Rule |
|---|---|
| In transit | HTTPS only (Caddy, TLS 1.2+), HSTS on all domains. The API refuses plain HTTP. |
| Field level (database) | Personal data is encrypted **in the app before it reaches PostgreSQL**, with AES-256-GCM: customer name, old/new names, mobile, email, address, date of birth, ID numbers, free-text notes, consent IP/device. Envelope encryption: a data key protected by **AWS KMS** (or SSM SecureString at launch). Each ciphertext stores a key-version prefix so keys can be rotated. |
| Lookup without decrypting | For fields we search by (mobile, email), store a **blind index** = HMAC-SHA256(normalised value, separate secret) in its own indexed column. Exact match only; no `LIKE` on personal data. Admin search uses case number, mobile, email or blind-indexed name tokens. |
| Files | Customer documents go to a **private S3 bucket** with SSE (KMS), Block Public Access ON, versioning ON. They are opened only through pre-signed URLs that expire in ≤ 5 minutes, issued after an ownership check. Never on the server disk, never in git. |
| Backups | Encrypted (S3 SSE), 30-day lifecycle, restore tested monthly. |
| Aadhaar | Never store a full Aadhaar number. Ask customers to upload a **masked Aadhaar**; store at most the last 4 digits (encrypted). |
| Secrets | Only in `.env` on the server / AWS SSM. Never in git, never in logs, never sent to the browser. |

### 1.2 Login and sessions
- Login and signup bodies (mobile, email, password, codes) are **encrypted by the app** before they are sent, on top of HTTPS (`packages/shared/src/sealed.ts`); the API refuses them in plain text. A new route that takes a password or a code goes into `SEALED_PATHS`.
- Customers: mobile OTP. The OTP is 6 digits, **stored hashed**, expires in 5 minutes, allows max 5 tries, has a 30-second resend cooldown, and is rate-limited per phone and per IP.
- Admin and lawyers: email + password hashed with **Argon2id** + 2-step OTP. The account locks after repeated failures.
- Tokens: short-lived access token (15 min) + rotating refresh token (stored hashed, revocable). Both go in **httpOnly, Secure, SameSite cookies**. No tokens in `localStorage`.
- Logout and "log out everywhere" revoke refresh tokens.

### 1.3 Authorisation (checked on every request)
- A role guard on each route group: `/api/customer`, `/api/admin`, `/api/lawyer`.
- **Ownership is enforced in the query itself**: customer queries always include `customerId = currentUser`; lawyer queries always include `lawyerId = currentUser`. Never trust an ID sent by the client.
- The admin gives a paid order to **one lawyer**, who does all the work on it (check documents, drafts, steps, hold, cancel). The admin only assigns, takes back, refunds and approves the lawyer's fee.
- A lawyer opens a case's answers and documents only **while it is theirs and accepted**; every view is audited. Access ends when the case is taken back or closes.
- Lawyer responses use a separate DTO that **never** contains customer email or payments (DPDP data minimisation); the delivery address and mobile number (a courier needs both; owner's decision, 30 Dec 2026) only while the case is at a step that collects or sends papers (`ADDRESS_STAGES`); numbers and emails typed into text fields are blanked. (An uploaded ID can itself show an address: that is part of checking it.)

### 1.4 Input, output, headers
- Every request body is a DTO validated with `class-validator` (`whitelist`, `forbidNonWhitelisted`, max lengths). Body size limits are set.
- File uploads: allow-list of types checked by **magic bytes** (not the extension), max 5 MB. Strip metadata from images. Scan with ClamAV when enabled.
- Helmet headers, a strict **Content-Security-Policy**, `X-Frame-Options: DENY`, and a CORS allow-list of only our three domains.
- Rate limiting (`@nestjs/throttler`) everywhere, with strict limits on OTP, login and payment routes.
- Payments: amounts are always computed on the server. Verify the Razorpay signature and the webhook signature, and use idempotency keys so a payment is never counted twice.

### 1.5 Logging, audit, DPDP
- **No personal data in logs**: a redaction filter masks mobile, email, names and tokens. Web access logs keep the client IP for 180 days (CERT-In), never query strings or headers.
- An `audit_log` row is written for every admin or lawyer action (who, what, when, before/after IDs).
- Retention jobs delete documents and personal data as the privacy notice promises (documents: 90 days after the order closes).
- Data breach runbook: contain → assess → notify the Data Protection Board and affected users as the DPDP Rules require.
- Dependencies: committed lockfile, `npm audit` in CI, Dependabot alerts, no abandoned packages.

---

## 2. SEO (every public page of `apps/web`)

### 2.1 Every page must have
- Server-rendered HTML (Next.js App Router; static/ISR for marketing pages). Content is present without JavaScript.
- A unique `<title>` (≈ 50–60 chars) and meta description (≈ 140–160 chars) via the `generateMetadata` API.
- A canonical URL, Open Graph and Twitter tags, and a share image.
- **Exactly one `<h1>`**, logical `h2`/`h3` order, semantic HTML (`header`, `nav`, `main`, `article`, `footer`).
- Descriptive `alt` text on every image, and breadcrumbs (visible + JSON-LD) on inner pages.
- Internal links to related services and cities.

### 2.2 Languages
- English and Hindi get **separate URLs** (`/…` and `/hi/…`) with `hreflang="en-IN"`, `hreflang="hi-IN"` and `x-default`. The prototype's client-side language switch is **not** SEO-friendly and must not be copied as is.

### 2.3 Structured data (JSON-LD)
- `Organization` (site-wide), `Service` + `Offer` (service and pricing pages), `FAQPage` (FAQ blocks), `BreadcrumbList`.
- Reviews and ratings markup **only** with real, verifiable reviews.

### 2.4 Site-level
- A dynamic `sitemap.xml` (all services, cities, blog, both languages) and `robots.txt`.
- **noindex** on login, dashboard, checkout and the admin and lawyer apps (also blocked in `robots.txt` and by the `X-Robots-Tag` header).
- Clean, stable URLs: `/services/rental-agreement`, `/name-change/delhi`, `/hi/name-change/delhi`. Use 301 redirects when a URL changes. Have a helpful 404 page.
- City/state pages must have **genuinely local, useful content** (office process, newspapers, timelines). Near-duplicate "doorway" pages hurt rankings.
- Register in Google Search Console and Bing Webmaster Tools, and submit the sitemap.

### 2.5 Speed (Core Web Vitals, measured on mobile)
- LCP < 2.5 s, INP < 200 ms, CLS < 0.1. Target a Lighthouse score of ≥ 90 for Performance, SEO, Accessibility and Best Practices on every public template.
- `next/image` (AVIF/WebP, sized, lazy-loaded below the fold), `next/font` (self-hosted, `display: swap`), minimal client JavaScript (server components by default), no layout shift from banners or fonts.

---

## 3. API: secure and fast

- NestJS on the **Fastify adapter**. Compression at Caddy (gzip/zstd).
- Performance budget: **p95 < 200 ms** for reads and < 500 ms for writes (excluding third-party calls).
- Slow work (SMS, WhatsApp, email, PDF generation, S3 clean-up) runs in a **background queue**, not in the request. Use `pg-boss`, which runs on the existing PostgreSQL with no extra server.
- Cache rarely-changing data (services catalogue, prices, city content) in memory with a short TTL; add Redis only when we run more than one API instance.
- Every list endpoint is paginated (cursor-based) and has a max page size.
- Timeouts on all outgoing calls (Razorpay, SMS, S3) with retries and back-off.
- A health endpoint, request IDs, structured logs (without personal data), and slow-request logging.

---

## 4. Database queries: optimised and safe

- **Select only the needed columns** (Prisma `select`); never fetch whole rows "just in case".
- **No N+1 queries**: load relations with `include`/`select` or batch them.
- **Index every foreign key and every column used in `WHERE` / `ORDER BY`**. Planned indexes:
  `orders(customer_id, created_at DESC)`, `orders(status, updated_at)`, `orders(case_no) UNIQUE`, `documents(order_id)`, `lawyer_tasks(lawyer_id, status, due_at)`, `payments(order_id)`, `consents(user_id, purpose)`, blind-index columns for mobile and email (UNIQUE where needed), and partial indexes for open orders (`WHERE status <> 'COMPLETED'`).
- **Keyset (cursor) pagination**, not large `OFFSET`s.
- Use **transactions** for multi-step writes (payment → order status → event row). Prevent race conditions with row locks or a `version` column.
- **Never build SQL from strings.** Raw SQL only through Prisma's tagged `$queryRaw` (parameterised).
- Check every new or changed query with `EXPLAIN (ANALYZE, BUFFERS)` on realistic data before merging. Enable `pg_stat_statements` and log queries slower than 200 ms (`log_min_duration_statement`).
- Avoid `COUNT(*)` on big tables in hot paths; use cached counters or estimates.
- Data types: money as **integer paise**, time as `timestamptz`, statuses as enums, UUID primary keys, UTF-8.
- Connection pool sized for the server (Prisma `connection_limit`); add PgBouncer when scaling out.

---

## 5. Definition of done (checklist for every pull request)

- [ ] Personal data fields encrypted; nothing sensitive in logs, URLs or error messages
- [ ] Route has a role guard and the query has an ownership filter; DTO validated
- [ ] Rate limit set for sensitive routes
- [ ] New or changed queries: needed columns only, indexes exist, `EXPLAIN` checked, no N+1
- [ ] Public pages: unique title and description, canonical, one `h1`, JSON-LD, `hreflang`, in the sitemap, Lighthouse ≥ 90
- [ ] Private pages: `noindex`
- [ ] Tests pass (unit + API); `npm audit` has no high or critical issues
- [ ] Hindi and English text added
