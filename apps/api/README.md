# @naamsaathi/api: one backend for all panels

**Node.js 24 · NestJS 12 (ESM) · Fastify 5 · Prisma 7 + PostgreSQL** · Domain: `api.naamsaathi.com`

All rules come from [`docs/STANDARDS.md`](../../docs/STANDARDS.md).

## Run

```bash
# once: copy .env.example to .env at the repo root and fill it (keys: see the comment there)
npm run dev -w @naamsaathi/api        # builds shared + db, then watches; http://localhost:4000/api
npm run test -w @naamsaathi/api       # unit tests (Vitest)
npm run test:e2e -w @naamsaathi/api   # full app on a real PostgreSQL engine (PGlite), no setup needed
npm run build -w @naamsaathi/api && npm run start -w @naamsaathi/api
```

### First admin account

Run once on the server after the migrations (`npm run deploy -w @naamsaathi/db`) and a build:

```bash
npm run admin:create -w @naamsaathi/api -- --email owner@example.com --name "Owner Name"
# asks for the password twice (hidden, min 8 chars); or set ADMIN_PASSWORD for automation
```

Email and name are stored encrypted, the password as Argon2id, and an `ADMIN_CREATED` audit row is written. Only the first admin is made this way. More admins (Admins page) and lawyers are added from the admin panel with the same `createStaffAccount` code; they must set their own password at their first login.

### Service catalogue

The 10 services (form fields, tracker stages, document checklist per case type, plans and prices) are
configuration in `src/catalogue/catalogue.data.ts`, checked by `serviceConfigSchema` from
`@naamsaathi/shared`. Load or update them (safe to repeat; runs on every deploy):

```bash
npm run catalogue:seed -w @naamsaathi/api
```

Prices there are the **sample prices** from `docs/FLOW.md`, used only when a service or plan is first created. Set the final prices in the admin panel (Catalogue); deploys never overwrite them.
The web wizard uses the same `computePrice()` from `@naamsaathi/shared`, so the price shown before
payment is exactly what the API charges.

## Orders and documents

- **Placing an order:** answers are checked against the service's own form (strict: unknown fields
  refused; names in Gazette format; new name ≠ old name). Price = plan or base price × quantity +
  18% GST on our fee + government fee (e.g. stamp value) without GST, all in integer paise. The
  answers and delivery address are stored encrypted. The customer needs an active privacy consent;
  a minor's case needs a separate parent/guardian consent, stored with the order. At most 10 unpaid
  orders per customer.
- **Upload (3 steps, the file never passes through the API server):**
  1. `upload-url` → the API checks the order, the checklist item and the type/size the browser
     claims, then returns a pre-signed S3 POST form (5 min, `incoming/<random>`, S3 itself enforces
     1 byte to 5 MB and the content type) and an encrypted upload token (15 min).
  2. The browser posts the file to S3.
  3. `documents` with the token → the API reads the file back, checks its **real type from its first
     bytes** (JPG / PNG / PDF only), scans it with ClamAV (when `CLAMAV_HOST` is set), removes
     personal metadata from photos, stores the SHA-256 of what it keeps, moves it to
     `docs/<order>/<random>` and saves the row. A wrong or infected file is deleted at once.
- **Photo metadata:** without re-encoding (quality untouched, no native library): in a JPEG the GPS
  block inside EXIF is zeroed (Orientation stays, so photos stay upright) and XMP, IPTC and comment
  segments are dropped; in a PNG the text, EXIF and time chunks are dropped. A file that does not
  parse cleanly is kept as it is. PDFs are not changed.
- **Virus scan (optional):** clamd `INSTREAM` over TCP, the file never touches the disk. Off when
  `CLAMAV_HOST` is empty (clamd needs about 1 GB RAM: a 4 GB server or a separate box). When it is
  on it **fails closed**: if clamd cannot be reached the upload is refused with 503
  `SCAN_UNAVAILABLE`; a match gives 400 `FILE_INFECTED`. The same applies to lawyers' result files.
- **Replace / delete:** only the current file of a checklist item is kept. After a new upload is
  saved, or when the customer deletes their file (`DELETE /api/customer/orders/:id/documents/:id`,
  not once it is verified), the old S3 object and its row are removed at once. If S3 does not
  answer, the row stays `SUPERSEDED` with `delete_after` = now and the nightly run finishes it.
  Deleting does not reset the limit of 5 uploads per item.
- **Review:** Verify/reject are
  audited; the rejection reason is stored encrypted and shown to the customer.
- **Tracker moves by itself:** when every required document is uploaded the order leaves the
  "documents" stage; when all are verified it leaves "verification"; a rejection sends it back.
  Each move is a `STAGE_CHANGED` event on the timeline.
- **Rate limits** count per logged-in user (per IP only before login), because many mobile users
  share one IP.

## Drafts, the team's steps, and customer updates

- **Drafts:** each approval stage in the catalogue lists its drafts (Gazette: affidavit + newspaper ad;
  rent: agreement; notice: legal notice ...). The team adds a text draft (stored encrypted); a new
  version replaces one still waiting. The customer approves or asks for changes (message stored
  encrypted). When every draft of the stage is approved, the case moves on by itself. An approved
  draft is **locked** (docs/FLOW.md 7).
- **Manual steps** (notarised, ad published, originals collected, submitted ...): the admin sends
  `fromStageKey`, the step the screen shows, so a stale screen or a double click cannot skip a step.
  Steps that wait for payment, documents, verification or approval cannot be skipped by hand.
  The last step completes the case, **only when fully paid** (`BALANCE_DUE` otherwise).
- **Hold / resume / cancel** use reason **codes** (no free text on the timeline). Cancel answers
  `refundablePaise`; the refund itself is a separate, deliberate admin action. Completing or
  cancelling starts the 90-day clock (`documents.delete_after`).
- **Customer updates** (payment received, document to re-upload, draft ready, next step, on hold,
  restarted, cancelled, refund processed, completed): queued after the change is saved, sent on WhatsApp (`WHATSAPP_UPDATE_TEMPLATE`),
  or by SMS when that is not set up (`SNS_UPDATE_TEMPLATE_ID`), and by email (English + Hindi, customer's language first). Messages hold
  the case number only; details stay behind login. A messaging problem never undoes the change.
- **GST documents by email:** the "payment received" email carries the GST invoice as a PDF, and
  the "refund processed" email (sent once per refund, by whichever path issued the credit note)
  carries the credit note. The queue holds only the document's ID; the worker renders the PDF from
  the encrypted snapshot just before sending (SES raw MIME, base64 parts, no header injection). If
  the document no longer exists the message is still sent, without the attachment.

## Catalogue editing (admin)

The admin panel's **Catalogue** page edits what belongs to the business; the workflow belongs to the
code:

| Admin edits (kept across deploys) | Code owns (refreshed by `catalogue:seed` on every deploy) |
|---|---|
| Service: names and descriptions (en/hi), base price, GST rate (0/5/12/18/28/40 %), position, on/off | Form fields, case types, stages, document checklist, pricing rules, delivery |
| Plan: names (en/hi), price, timeline (en/hi), on/off | Plan features, part-payment allowed |

- A new service or plan in the code is created with the code's values; after that the seed never
  overwrites the admin's values.
- New prices apply to new orders at once (the catalogue cache is emptied; the website shows them
  within a minute). An order keeps the price it was placed at.
- A service that is on keeps at least one plan on (`LAST_ACTIVE_PLAN`); switching a service off
  hides it from the website and stops new orders.
- Saves lock the service row, so two admins saving at once apply one after the other. Every change
  is audited with its before/after values (`CATALOGUE_SERVICE_UPDATED`, `CATALOGUE_PLAN_UPDATED`).

## Health watch and alerts

`src/monitoring/` (checks are pure and unit-tested in `checks.ts`): every 15 minutes (pg-boss
`health-watch`, singleton) the API checks the database (answer under 2 s), unexpected server errors
(20+ in 15 minutes, counted by the exception filter), failed SMS / email (10+ in an hour), the
nightly clean-up and the payment check (a success in the last 26 hours), the database backup (on the
server; `infra/backup-db.sh` writes a heartbeat row with psql) and free disk space (under 10%).

- A failing check emails every active admin, again every 6 hours while it lasts, and a "back to
  normal" email when it clears (`system_alerts` remembers what was sent). Emails carry a short
  technical detail only.
- Admin panel → **System** (`GET /api/admin/system`) shows the checks live, the job heartbeats and
  the alerts, without sending anything.
- A server that is down cannot email: see "Monitoring and alerts" in `infra/README.md` for the
  outside uptime check.

**Database time zone:** the Prisma driver adapter sends and reads timestamps without a zone offset,
so every connection is set to UTC (`packages/db`: startup option plus `SET TIME ZONE 'UTC'` on each
new connection). Without it, a server in another zone stored Prisma's times shifted and read times
written by the database itself (now(), defaults, the backup script) shifted the other way.

## Daily payment check against Razorpay

Every morning at 04:00 India time (pg-boss `reconcile` queue, singleton) yesterday's payments are
compared with Razorpay's list (`GET /v1/payments`, paged), in `src/payments/reconciliation.ts`
(pure, unit-tested) and `reconciliation.service.ts`:

- **Captured at Razorpay but not recorded here** (a missed webhook and a closed browser): recorded
  through the normal capture path (idempotent, invoice issued, order moves on).
- **Reported for the admin** (panel "Payment check", plus an email to every admin): a payment on an
  order we never created, amount / refunded amount / status that differ, money authorized but never
  captured, a second payment on an already paid order (refund it), and a payment we hold as paid
  that Razorpay does not have as captured (checked one by one).
- One row per India day in `reconciliation_runs` (a re-run replaces it); findings keep IDs, amounts
  and kinds only, never Razorpay's customer email or phone. Admin runs are audited.

## GSTR-1 export (for the CA)

Built from the invoices and credit notes issued in 1 to 3 whole months (India time), in
`src/invoices/gstr1.ts` (pure functions, unit-tested):

- **No B2B:** our buyers have no GSTIN.
- **B2CL (Table 5):** an inter-state invoice above ₹1,00,000; its credit notes go to **CDNUR (9B)**.
- **B2CS (Table 7):** everything else, one line per place of supply and rate, net of the credit
  notes issued in the period.
- **HSN/SAC (Table 12):** net of all credit notes; **Documents issued (Table 13):** number ranges per
  series and financial year.
- Rate and SAC are read from each invoice's snapshot (what was printed). Pure-agent reimbursements
  are left out. No personal data in the output. Two range scans on `issued_at` indexes.
- CSV columns follow the GST Offline Tool section templates; the CA checks them (and the template
  version) before filing.

## Draft PDFs (print-ready)

`src/orders/draft-pdf.ts` turns a draft's text into an A4 PDF for printing (on e-stamp paper or
plain paper), in English and Hindi:

- **Font:** Mukta, from `assets/fonts` (SIL Open Font License, `OFL.txt`; the website uses the same
  font). pdfkit shapes Devanagari conjuncts and vowel signs. Deploy the `assets` folder with the API.
- **Writing conventions for the admin:** a line starting with `# ` is a centred bold heading; a blank
  line starts a new paragraph.
- **Layout:** page numbers on every page. `topSpaceMm` (0 to 200) leaves the top of page 1 empty for
  the e-stamp certificate. A draft the customer has not approved carries a "DRAFT – NOT APPROVED"
  mark on every page.
- **Who can download:**
  - the customer: their own order, only the versions they were shown
  - the admin: any version (audited `DRAFT_PDF_VIEWED`)
  - a lawyer: any version on the case they are working on, audited
- The PDF is generated on request from the encrypted text and never stored.

## Lawyers, tasks and payouts

- **Only the admin adds lawyers.** Account (email + Argon2id password the lawyer must replace at the
  first login), profile (city, Bar Council no., notary no. required for NOTARY work, work types,
  usual fee per case) and bank details (encrypted; viewing them is audited) are written in **one
  transaction**. Switching a lawyer off ends their sessions.
- **The note** to the lawyer is encrypted and is **refused if it contains a mobile number or an email**
  (`containsContactDetails`, shared with the admin panel). Who has the case is not on the customer's
  timeline.
- **One lawyer per order.** The admin gives a paid, open order to a lawyer with a due date and a fee
  (`lawyer_tasks`, work type `CASE`, at most one open per order) and can take it back. The admin does
  no work on it: checking documents, drafts, steps, hold and cancel are the lawyer's
  (`orders/case-access.ts` is the ownership filter in every query).
- **What a lawyer sees:** before accepting, only service, state, due date, fee and the note. After
  accepting, the customer's answers, documents and drafts, never their email,
  payments or uploaded file names, and the delivery address and mobile only at a step that collects or sends
  papers (`ADDRESS_STAGES`; the customer is asked for it when the case gets there without one); numbers and emails typed into text are blanked. Access
  ends when the case is taken back or closes. Views and actions are audited.
- **Fee:** when the order completes or is cancelled the task becomes `SUBMITTED`; the admin approves
  the fee or pays none. Lawyers get an email for a new case, a case taken back, and when the customer
  has answered (documents in, draft approved or changes asked).
- **Payouts:** a payout takes the lawyer's APPROVED tasks of a period (Indian dates) not yet in a
  payout; each task joins exactly one payout (checked on real PostgreSQL with two overlapping
  payouts at once). Marking it paid records the UTR and emails the lawyer.

## Privacy (DPDP Act 2023 + Rules 2025) and retention

- **Consent** is as easy to withdraw as to give: one call each. Marketing is off unless given.
  Withdrawing **processing** consent stops the work at once: unpaid orders are cancelled (their
  documents queued for deletion), paid orders go on hold (`CONSENT_WITHDRAWN`), new orders are
  refused, and an erasure request is opened for the team.
- **Requests** (access, correction, erasure, nomination, grievance): details and answers stored
  encrypted, due in 30 days (the Rules allow up to 90 for grievances), at most 5 open per customer.
  The admin list is soonest-due first with an `overdue` flag; reading one is audited; answering
  emails the customer.
- **Access:** `GET /customer/privacy/export` gives the customer everything we hold, decrypted, as a
  JSON file (audited).
- **Erasure (admin):** refused while a paid order is open (finish or cancel/refund first). Removes
  name, mobile, email, blind indexes, form answers, addresses, draft texts, lawyer briefs, consent IP
  and device, request details, sessions; queues every file for deletion. **Payments stay** (tax
  law; they hold no personal data). The mobile number can sign up again as a new account.
- **Every response is `Cache-Control: no-store`** (except the public catalogue).
- **Retention job** (pg-boss, every night 02:30 India time; or `npm run retention:run`): deletes
  documents past `delete_after` (S3 object first, then the row; a failed S3 delete keeps the row for
  the next night), lawyers' files of orders closed 90+ days or of erased customers, spent login
  codes, old sessions, webhook records after 90 days and notification logs after 180 days.

## GST invoices

- **One tax invoice per captured payment** (an advance and its balance get one each), issued in
  the same database transaction that records the payment. The number comes from a row-locked
  counter per financial year (`invoice_counters`), so numbers are consecutive with no gaps
  (CGST Rule 46): `NS/26-27/000001` (15 characters; the limit is 16). Extra payments that are
  refunded get no invoice.
- **Tax:** place of supply = the customer's state (an NRI is billed at our state); same state as
  `SELLER_STATE_CODE` → CGST + SGST (half each), otherwise IGST. A part payment takes the order's
  parts in proportion; rounding goes to the taxable value so the parts always equal what was paid.
  Government fees (e.g. stamp value) are shown as a pure-agent reimbursement outside the taxable
  value. CHECK constraints keep the parts adding up.
- **What it said stays as it was:** seller and buyer details are stored with the invoice as an
  encrypted snapshot; invoices are kept even after erasure (tax law).
- **PDF on demand** (pdfkit, A4): seller with GSTIN, number and date, buyer and place of supply,
  SAC, taxable value, tax, total, amount in words, reverse charge "No", payment reference.
- **Credit notes** (CGST s.34, Rule 53) for refunds of invoiced payments, issued when the refund is
  processed (the direct Razorpay answer or the `refund.processed` webhook, under the order lock, so
  exactly one per refund). Own consecutive series `CN/26-27/000001` (`invoice_counters.series`),
  "against invoice … dated …", the refund reason, and the invoice's tax kind. Part refunds are in
  proportion; the refund that completes the invoice takes exactly what is left, so all credit notes
  add up to the invoice to the paisa. A refused refund gets none; an extra (never invoiced) payment
  gets none.
- **Settings:** `SELLER_LEGAL_NAME`, `SELLER_GSTIN` (checked against `SELLER_STATE_CODE`),
  `SELLER_ADDRESS`, `SELLER_STATE_CODE`, `INVOICE_SAC` (default 9982: confirm with the CA).
  Required in production; without them (development) no invoice is issued.

## Payments (Razorpay)

- **Amounts come from the order, never from the browser.** `paymentOptions()` (shared with the
  website) decides what can be paid: the full amount, a 50% advance (rounded up) on plans that
  allow it, or the balance after an advance. Order detail returns it as `payNow`.
- **Checkout:** `POST .../payments` with `{ kind, idempotencyKey }` creates a Razorpay order (auto-capture,
  receipt `NS-1001-xxxxxxxx`, notes hold IDs only) and returns what Razorpay Checkout needs. The same
  `idempotencyKey` (one per attempt, made by the browser) always returns the same checkout.
- **Verify:** Checkout's handler posts `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`.
  The API checks the HMAC with the key secret, then **asks Razorpay** that this payment belongs to that
  order, has that amount and is captured (it captures an "authorized" one).
- **Webhooks** (`payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`):
  HMAC of the **raw** body with the separate webhook secret; each event stored once in
  `webhook_events` (by `x-razorpay-event-id`); an error answers 500 so Razorpay retries.
- **Counted exactly once:** checkout verify and webhooks can arrive in any order and at the same time;
  the order row is locked, so the money is added once. The first payment moves the order to
  `IN_PROGRESS` and the tracker past "Payment received" (and past documents uploaded earlier).
- **Paid twice** (two tabs): the second payment is kept out of the order (`applied_to_order = false`),
  flagged `PAYMENT_NEEDS_REFUND` on the admin timeline and audited; an admin refunds it.
- **Refunds:** the amount is reserved in the database first, then Razorpay is asked; a refusal puts it
  back at once, no answer leaves it `PENDING` for the webhook. Reason stored encrypted; audited.
- Checked on real PostgreSQL 16: 5 parallel requests with one key → one checkout; one payment
  reported 3 times at once → counted once; two payments at once → one applied, one flagged.

## OTP sending (WhatsApp, SMS, email)

`POST /auth/customer/otp` and `/auth/staff/login` do not wait for the provider. The flow:

1. A `notification_logs` row is written (`QUEUED`, destination masked to the last 2 characters: `***10`).
2. A pg-boss job goes on the `otp-send` queue in the same PostgreSQL (schema `pgboss`). The job holds **only an encrypted payload** (AES-256-GCM, AAD `queue.payload`); no plain mobile/email/code is stored in the queue table.
3. A worker sends it: WhatsApp via **Meta WhatsApp Cloud API**, SMS via **AWS SNS**, email via **AWS SES v2** (English + Hindi). A customer's code goes on WhatsApp when it is set up, else by SMS; the login form offers the other way. If Meta refuses a message at once it goes by SMS. (A number without WhatsApp is only reported later by Meta's webhook, which we do not read yet: that customer uses "Send by SMS instead".)
4. The log row becomes `SENT` (with the provider message id) or `FAILED`. Failures retry 3 times with backoff; a code that has already expired is not retried. Jobs are deleted 60 s after completion.

Before going live: `SNS_OTP_TEXT` / `SNS_UPDATE_TEXT` must match the approved DLT templates word for word (operators drop anything else), SNS SMS must be out of its sandbox with a high enough monthly spend limit, the WhatsApp templates must be approved, and the SES domain verified and out of the sandbox. With `OTP_DEV_ECHO=true` codes are only printed, never sent.

## Endpoints so far

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/api/health` | public | App + database check |
| POST | `/api/auth/customer/otp` | public | Send a login code to a mobile (5 per 10 min per IP) |
| POST | `/api/auth/customer/verify` | public | Check the code; creates the account with DPDP consent the first time |
| POST | `/api/auth/staff/login` | public | Admin/lawyer email + password → sends an email code |
| POST | `/api/auth/staff/verify` | public | Check the email code → logged in |
| POST | `/api/auth/refresh` | refresh cookie | New tokens (rotation; reuse of an old token ends all sessions) |
| POST | `/api/auth/logout` | refresh cookie | Ends the session |
| GET | `/api/catalogue/services` | public | Active services with "from" price (cached 60 s) |
| GET | `/api/catalogue/services/:id` | public | One service: case types, form fields, stages, checklist, plans |
| GET | `/api/customer/me` | CUSTOMER | Own profile (decrypted) |
| GET | `/api/customer/orders` | CUSTOMER | Own orders, newest first, `?limit=&cursor=` (keyset) |
| POST | `/api/customer/orders` | CUSTOMER | Place an order; the price is computed on the server (30/hour) |
| GET | `/api/customer/orders/:id` | CUSTOMER | Own order: tracker, checklist with status, timeline |
| POST | `/api/customer/orders/:id/documents/upload-url` | CUSTOMER | Pre-signed S3 form for one checklist item |
| POST | `/api/customer/orders/:id/documents` | CUSTOMER | "Upload finished": file checked, then saved |
| GET | `/api/customer/orders/:id/documents/:docId/download` | CUSTOMER | 5-minute download link (own orders only) |
| POST | `/api/customer/orders/:id/cancel` | CUSTOMER | Cancel an order nothing has been paid for |
| POST | `/api/customer/orders/:id/drafts/:draftId/approve` | CUSTOMER | Approve a draft (the case moves on when all are approved) |
| POST | `/api/customer/orders/:id/drafts/:draftId/request-changes` | CUSTOMER | Ask for changes, with a message |
| GET | `/api/customer/orders/:id/drafts/:draftId/pdf` | CUSTOMER | The draft as a PDF (own order, shown versions; marked until approved) |
| GET | `/api/admin/orders/:id/drafts/:draftId/pdf?topSpaceMm=` | ADMIN | Print-ready PDF of any version, optional room for the e-stamp header (audited) |
| GET | `/api/lawyer/orders/:id` | LAWYER | The accepted case: answers, steps, documents, drafts; address and mobile only at a courier step, never email or payments (audited) |
| GET | `/api/lawyer/orders/:id/documents/:docId/download` | LAWYER | 5-minute link (audited) |
| POST | `/api/lawyer/orders/:id/documents/:docId/verify` · `/reject` | LAWYER | Check a document (reject with a reason for the customer) |
| POST | `/api/lawyer/orders/:id/drafts` · GET `/drafts/:draftId/pdf` | LAWYER | New draft version `{ kind, body }`; print-ready PDF |
| POST | `/api/lawyer/orders/:id/advance` | LAWYER | Finish the current manual step `{ fromStageKey }`; the last one completes the case |
| POST | `/api/lawyer/orders/:id/hold` · `/resume` · `/cancel` | LAWYER | Hold or cancel with a reason code / continue |
| POST | `/api/admin/orders/:id/cancel` | ADMIN | Only while no lawyer has the case; answers how much to refund |
| POST | `/api/admin/lawyers` · GET `/api/admin/lawyers?workType=&city=` | ADMIN | Add a lawyer (account + profile + bank, one transaction); list for "send case" |
| GET | `/api/admin/lawyers/:id` | ADMIN | Profile with bank details (audited) |
| POST | `/api/admin/lawyers/:id/deactivate` · `/activate` | ADMIN | Switch off (ends sessions) / on |
| POST | `/api/admin/orders/:id/tasks` · GET same | ADMIN | Give the order to a lawyer `{ lawyerId, dueAt, payoutPaise?, note? }` / who has had it |
| POST | `/api/admin/tasks/:taskId/approve` · `/cancel` | ADMIN | Approve the fee of a closed case / take the case back, or no fee |
| POST | `/api/admin/payouts` · GET `/api/admin/payouts` | ADMIN | Payout of a lawyer's approved, unpaid work in a period / list |
| POST | `/api/admin/payouts/:id/paid` | ADMIN | Mark transferred, with the bank reference (UTR) |
| GET | `/api/lawyer/tasks?scope=open\|closed` · `/api/lawyer/tasks/:id` | LAWYER | Own cases; detail = the offer (service, state, due date, fee, note) |
| POST | `/api/lawyer/tasks/:id/accept` · `/decline` | LAWYER | Take the work, or decline with a reason code |
| POST | `/api/lawyer/orders/:id/files/upload-url` · `/files` · DELETE `/files/:fileId` | LAWYER | Finished papers for the customer, one per kind (same checked S3 flow; a replaced or deleted one leaves S3 at once) |
| GET | `/api/{customer,lawyer,admin}/orders/:id/files/:fileId/download` | each | 5-minute link: own order / own case / any (staff audited) |
| POST | `/api/customer/orders/:id/delivery` | CUSTOMER | Give or change the address papers are collected from or sent to (encrypted) |
| POST | `/api/{customer,lawyer}/orders/:id/courier` · `/courier/:courierId/received` | CUSTOMER, LAWYER | Courier company and tracking number at the step that collects (customer or lawyer) or sends papers (lawyer); mark as received |
| GET | `/api/lawyer/payouts` · `/api/lawyer/earnings` | LAWYER | Own payouts and totals |
| POST | `/api/staff/password` | ADMIN, LAWYER | Change own password; every session ends and a fresh one is issued (open even before the first password is replaced) |
| GET | `/api/customer/privacy` | CUSTOMER | Consents (active / history) and own data requests with answers |
| POST | `/api/customer/privacy/consents/marketing` | CUSTOMER | Give or withdraw marketing consent `{ give }` |
| POST | `/api/customer/privacy/consents/processing` · `/withdraw` | CUSTOMER | Give again / withdraw processing consent (work stops) |
| POST | `/api/customer/privacy/requests` | CUSTOMER | Access, correction, erasure, nomination or grievance request |
| GET | `/api/customer/privacy/export` | CUSTOMER | Download all my data as JSON (audited) |
| GET | `/api/admin/data-requests?status=` · `/:id` | ADMIN | Requests, soonest due first / one with details (audited) |
| POST | `/api/admin/data-requests/:id/respond` | ADMIN | Answer `{ response, close }`; the customer gets an email |
| POST | `/api/admin/customers/:id/erase` | ADMIN | Erase a customer's personal data (audited) |
| GET | `/api/customer/orders/:id/invoices` · `/api/customer/invoices/:id/pdf` | CUSTOMER | Own GST invoices; the PDF |
| GET | `/api/admin/transactions?type=&from=&to=&q=` | ADMIN | Every payment and refund, newest first (keyset), with totals for the dates and search |
| GET | `/api/admin/transactions/export` | ADMIN | The same filters as a CSV (up to 20,000 rows; refunds negative, tax from invoices and credit notes; audited) |
| GET | `/api/admin/orders/:id/invoices` · `/api/admin/invoices/:id/pdf` | ADMIN | Invoices of an order; the PDF (audited) |
| GET | `/api/customer/orders/:id/credit-notes` · `/api/customer/credit-notes/:id/pdf` | CUSTOMER | Own credit notes; the PDF |
| GET | `/api/admin/orders/:id/credit-notes` · `/api/admin/credit-notes/:id/pdf` | ADMIN | Credit notes of an order; the PDF (audited) |
| GET | `/api/admin/admins` | ADMIN | The admin team (name, email, status, last login) |
| POST | `/api/admin/admins` | ADMIN | Add an admin (first password shared in person; replaced at the first login) |
| POST | `/api/admin/admins/:id/deactivate` · `/activate` | ADMIN | Switch an admin off (sessions end) / on. Never yourself; always one active admin; audited |
| GET | `/api/admin/catalogue` | ADMIN | Every service and plan, also the ones switched off |
| PATCH | `/api/admin/catalogue/services/:id` · `/api/admin/catalogue/services/:id/plans/:code` | ADMIN | Edit a service or a plan (audited with before/after) |
| GET | `/api/admin/system` | ADMIN | Health checks now, job heartbeats, alerts |
| GET | `/api/admin/reconciliation?limit=` | ADMIN | Latest daily payment checks with their findings |
| POST | `/api/admin/reconciliation/run` | ADMIN | Check one India day now (`{ day }`), audited |
| GET | `/api/admin/reports/gstr1?from=YYYY-MM&to=YYYY-MM` | ADMIN | GSTR-1 figures for 1 to 3 whole months (audited `GSTR1_VIEWED`) |
| GET | `/api/admin/reports/gstr1/:section?from&to` | ADMIN | One section as GST Offline Tool CSV: `b2cs`, `b2cl`, `cdnur`, `hsn`, `docs` (audited `GSTR1_EXPORTED`) |
| POST | `/api/customer/orders/:id/payments` | CUSTOMER | Start Razorpay Checkout: `FULL`, `ADVANCE` (50%) or `BALANCE` |
| POST | `/api/customer/orders/:id/payments/verify` | CUSTOMER | Checkout's success handler: signature + Razorpay check |
| POST | `/api/webhooks/razorpay` | webhook signature | Razorpay events (captured, failed, order paid, refunds) |
| POST | `/api/admin/payments/:paymentId/refund` | ADMIN | Full or part refund with a reason (audited) |
| GET | `/api/admin/me` | ADMIN | Who am I |
| GET | `/api/admin/orders` | ADMIN | All orders, newest first, `?state=&limit=&cursor=` |
| GET | `/api/admin/orders/:id` | ADMIN | Full case incl. customer contact (audited) |
| GET | `/api/admin/orders/:id/documents/:docId/download` | ADMIN | 5-minute download link (audited) |
| GET | `/api/lawyer/me` | LAWYER | Who am I + profile |

## Security in place

- **Encryption:** `CryptoService` = AES-256-GCM with a key-version byte (rotation) and per-column AAD. Blind indexes (HMAC-SHA256 with HKDF sub-keys) for mobile, email and IP. OTPs and refresh tokens are stored only as hashes.
- **Login:** customers use mobile OTP (6 digits, 5 min, 5 tries, 30 s resend, 3 per 10 min). Staff use Argon2id passwords + email OTP. Wrong passwords are counted by email and address: 5 lock that address for 15 minutes, 50 an hour from all addresses lock the account; every failure leaves the same trace, staff email or not, so answers reveal nothing. A customer's new email is used only after the code sent to it is entered (`PATCH /api/customer/me`, then `POST /api/customer/me/email/verify`). Customer name, mobile and email and lawyer bank details are encrypted with their row id in the context (`AAD_ROW`). A lawyer added by the admin must set their own password at the first login: until then the access token carries a `pwc` mark and every route except `me` and `/staff/password` answers 403 `PASSWORD_CHANGE_REQUIRED` (the panels show a "Set your own password" screen).
- **Sessions:** each app has its own cookies (`ns_web_*`, `ns_admin_*`, `ns_lawyer_*`), so one browser can be logged in to all three; the app is known by the `Origin` header, and a page of one app cannot use another app's login. 15-minute JWT access cookie + rotating refresh cookie, both `httpOnly`, `Secure` in production, `SameSite=Strict`; the refresh cookie is scoped to `/api/auth`. A customer session also sets `ns_web_in=1` (not `httpOnly`, no token, no personal data, same lifetime as the session, on the website's domain in production): the website asks `/customer/me` only when it is there, so logged-out visitors make no call and see no 401. Logout and a refused refresh clear it; staff sessions never set it.
- **Access control:** a global guard, **deny by default**: every route needs `@Public()` or `@Roles(...)`. Ownership filters live inside the queries.
- **Input:** Zod schemas from `@naamsaathi/shared` (strict: unknown fields → 400), 1 MB body limit.
- **HTTP:** Helmet (strict CSP `default-src 'none'`, HSTS preload, frame-ancestors none), a CORS allow-list of our three domains only, and rate limits (120/min default, stricter on auth).
- **Errors and logs:** unexpected errors return a generic 500 + request ID; logs carry no cookies, tokens or personal data; the request ID is generated by the server.

## Not done yet (next steps)

- AWS KMS unwrapping of the data key (today the key comes from `.env`); needs the AWS account.
- A WhatsApp OTP provider (today WhatsApp falls back to SMS).
- A digital signature (DSC) on the PDFs; the GSTR-1 JSON for direct upload to the GST portal (today: CSV for the Offline Tool).
- Nomination handling beyond the request itself (who may act for the customer).
