# NaamSaathi: Product Flow (Phase 1, Full Core)

Brand: **NaamSaathi** ("your name-change companion"). Domains: **naamsaathi.com** + **naamsaathi.in** (both looked free on 21 Dec 2026; still to be bought; trademark check in class 45 still to be done).
Write it as "NaamSaathi" (camel case) everywhere: logo, WhatsApp, emails, SMS sender name.

Stack (decided 24 Dec 2026): **Next.js for all three frontends (customer site server-rendered for SEO; admin and lawyer panels as static exports) + one Node.js API (NestJS) + PostgreSQL with Prisma, hosted on AWS Lightsail (Mumbai)**. Repo layout: see [README.md](../README.md); deployment and costs: see [infra/README.md](../infra/README.md).
Status: flow only. Do not write code yet.

---

## 1. What makes us different (keep these in every screen)

| Competitor problem | Our answer |
|---|---|
| No status updates after payment | Live case tracker + automatic SMS/WhatsApp at every step |
| "Starting price", final price only on a call | Fixed final price shown before payment (state + case type) |
| Documents collected manually on WhatsApp | Document upload portal with a checklist for each case type |
| Rejections caused by spelling or format errors | Name validator + draft preview that the customer approves |
| Refund disputes | Written refund and re-filing guarantee, shown at checkout |
| No single point of contact | Named case manager shown on the dashboard |
| Customer has to courier the originals | Doorstep pickup + tracking link (Phase 2 API; manual in Phase 1) |

---

## 2. Roles (only three)

- **Customer**: places the order, uploads documents, approves drafts, tracks the case.
- **Admin** (the NaamSaathi team): verifies documents, books the newspaper ad, arranges the notary, submits to the Gazette, updates status, sets prices, handles refunds and reports. **Only the admin adds lawyers.**
- **Lawyer**: does the case work the admin sends. Works in the **Lawyer panel**. Each lawyer's profile has the **work types** they handle:
  - **Drafting and legal review**: affidavits, legal notices, Gazette objection replies (any advocate).
  - **Notary attestation**: only lawyers who are **appointed notaries** under the Notaries Act, 1952. Their **notary registration no.** is required.
  - **e-Stamp purchase**: buying e-stamp paper (from SHCIL centres, banks or authorised vendors) for the client.
  - **Newspaper ad booking**: booking the name change ad with a newspaper or ad agency.

Courier work is arranged by the case's lawyer (or the customer sends the originals); the company and tracking number are entered by hand and shown to the customer, lawyer and admin. A courier API (automatic status) is Phase 2.

### 2a. Logins and panels

| Panel | Who | How they log in | What they see |
|---|---|---|---|
| Customer dashboard (`/my-orders`) | Customers | Mobile OTP. Sign-up = name + email + DPDP consent + OTP | Only their own orders |
| Admin panel (`/admin`) | NaamSaathi team | Work email + password + 2-step OTP | All orders, all lawyers, payments |
| Lawyer panel (`/lawyer`) | Lawyers added by the admin | Email + password + 2-step OTP | Only cases assigned to them. Customer phone and email are hidden (DPDP data minimisation) |

The header has one **Team login** page with two tabs: **Admin** and **Lawyer**. There is no public sign-up for lawyers.

**How a lawyer is added and gets work:**
1. Admin checks the lawyer's Bar Council enrolment number with the State Bar Council.
2. Admin → **Lawyers → Add lawyer** (name, city, mobile, Bar Council no., payout per case). The lawyer gets login details by SMS and email.
3. On an order: choose the **Work type** → the list shows only active lawyers who handle it → **Send case**. The task appears in that lawyer's panel.
4. Lawyer: **Accept / Decline** → **Upload work** → admin reviews and approves → the payout is added (sample schedule: 1st and 15th of each month).
5. Admin can **Deactivate** a lawyer at any time; they lose access immediately.

Extra tables: `lawyers` (city, bar_council_no, notary_reg_no, work_types[], verified_by, status, payout rate), `lawyer_tasks` (order_id, lawyer_id, task type, due, payout, status, file), `lawyer_payouts`.

---

## 3. Customer journey (the main flow)

```
Landing / City page
   │  CTA: "Start Name Change"
   ▼
[Step 1] Case type ──► [Step 2] State ──► [Step 3] Old name / New name (live validation)
   ▼
[Step 4] Choose plan (final price shown: service + GST + govt fee, separately)
   ▼
[Step 5] Mobile OTP login (no password) + Name + Email
   ▼
[Step 6] Payment: full OR 50% advance (Razorpay: UPI / card / netbanking)
   ▼
Order created ──► Case Manager assigned ──► SMS/WhatsApp/email: "Upload your documents"
   ▼
Dashboard ──► Upload documents (checklist) ──► Ops verifies (✓ / ✗ with reason → re-upload)
   ▼
Ops prepares drafts (affidavit + newspaper ad text) ──► Customer previews & APPROVES
   ▼
Affidavit printed on stamp paper + notarised
   (customer signs: by courier, or at a partner notary)
   ▼
Newspaper ad published ──► clipping uploaded to dashboard
   ▼
Originals collected (courier pickup or customer sends) ──► 50% balance payment (if any)
   ▼
Gazette application submitted (Premium) / documents sent to customer (Basic)
   ▼
Under Gazette review ──► (Objection? → Ops replies → resubmit)
   ▼
PUBLISHED ──► Gazette PDF on dashboard + hard copy courier
   ▼
"Next steps" guide: Aadhaar / PAN / Passport / Bank update
```

Target: the 6-step wizard is done in **under 2 minutes**, with one question per screen, mobile-first.

---

## 4. Case status (the tracker)

Every status change sends an SMS + email automatically (WhatsApp in Phase 2) and is written to the case timeline.

| # | Status | Who moves it | Customer sees |
|---|---|---|---|
| 1 | `PAYMENT_PENDING` | system | "Complete payment" |
| 2 | `DOCS_PENDING` | system (after payment) | Upload checklist |
| 3 | `DOCS_UNDER_REVIEW` | system (all required docs uploaded) | "We are checking your documents" |
| 4 | `DOCS_REJECTED` | Ops | Which document was rejected + reason + re-upload button |
| 5 | `DRAFT_READY` | Ops | Affidavit + ad preview + **Approve / Request change** |
| 6 | `AFFIDAVIT_IN_PROGRESS` | system (after approval) | Stamp paper + notary in progress |
| 7 | `NEWSPAPER_PUBLISHED` | Ops (uploads clipping) | Newspaper cutting (view/download) |
| 8 | `ORIGINALS_AWAITED` | Ops | Pickup address / courier details + balance payment if any |
| 9 | `GAZETTE_SUBMITTED` | Ops (enters submission date / ref) | Submitted date + expected timeline |
| 10 | `GAZETTE_OBJECTION` | Ops | What the objection is + what we are doing |
| 11 | `PUBLISHED` | Ops (uploads Gazette PDF) | Download Gazette + hard-copy tracking |
| 12 | `COMPLETED` | system | "Update your documents" guide + review request |
| – | `ON_HOLD` / `CANCELLED` / `REFUNDED` | Admin | Reason |

For the Basic plan, step 9 becomes `DOCS_DISPATCHED_TO_CUSTOMER`: the customer submits the documents themselves, and we show them exact instructions.

---

## 5. Case types and their document checklists

Common to all: **ID proof with the old name** (Aadhaar / PAN / Passport / Voter ID, self-attested), **2 passport photos**, **address proof**.

| Case type | Extra documents |
|---|---|
| Individual (adult) name change | none |
| After marriage | Marriage certificate (or wedding card + photo), spouse ID |
| After divorce | Divorce decree |
| Minor | Birth certificate, both parents' IDs, parents sign the affidavit |
| Spelling correction | A document with the correct spelling + one with the wrong spelling |
| Government employee | NOC / letter from the department |
| Religious conversion | Conversion certificate / declaration |
| Change of gender | Medical certificate (as per rules) |

Upload rules: JPG / PNG / PDF, max 5 MB. Mobile camera capture is allowed. Each document's status is `pending | verified | rejected(reason)`.

---

## 6. Plans (to be finalised; prices will be fixed, not "starting from")

| | Basic | Standard | Premium |
|---|---|---|---|
| Affidavit (drafted + notarised) | ✓ | ✓ | ✓ |
| Newspaper ad (1 paper) | ✓ | ✓ | ✓ |
| Gazette documents + CD prepared | ✓ | ✓ | ✓ |
| Submission to the Gazette office | ✗ (customer submits) | ✓ | ✓ priority |
| Tracking + objection reply | ✗ | ✓ | ✓ |
| Doorstep pickup of originals | ✗ | ✓ | ✓ |
| Payment | 100% | 100% or 50/50 | 100% or 50/50 |

Competitor reference prices (Dec 2026): eDrafter ₹4,500 / ₹7,200 / ₹9,576 + GST; MakeMyGazette ₹3,999 / ₹7,999 / ₹11,999; NameChangePoint ₹5,500 to ₹6,500.
The govt gazette fee is paid on Bharatkosh. Decide whether it is included in our price or shown separately.

### 6a. All services (catalogue in the prototype; sample prices + GST)

Every service has the same pattern: order form → OTP login → payment → documents (if needed) → draft approval (if needed) → its own tracker in "My orders" → ops panel.

| Service | Group | Sample price | Tracker stages |
|---|---|---|---|
| Gazette name change (main) | Name change | ₹3,999 / ₹6,999 / ₹9,499 | 9 stages (section 4) |
| Name change affidavit only | Name change | ₹999 | Paid → Details checked → Draft approved → Printed and notarised → Dispatched → Delivered |
| Newspaper publication only | Name change | ₹1,499 per paper | Paid → Ad text approved → Booked → Published → Clipping sent |
| Gazette file making (DIY) | Name change | ₹2,999 | Paid → Docs uploaded → Verified → Draft approved → File and CD prepared → Dispatched |
| DOB / parent name correction | Name change | ₹2,499 | Paid → Docs uploaded → Verified → Affidavit approved → Application filed → Corrected |
| ID update after name change (Aadhaar, PAN, Passport, Voter ID, DL, Bank) | Name change | ₹799 per document | Paid → Docs uploaded → Applications filed → Updated |
| e-Stamp paper | Legal documents | ₹149 fee + stamp value | Paid → Generated → Printed → Dispatched → Delivered |
| Rental agreement | Legal documents | ₹999 + stamp duty at actuals | Paid → Docs uploaded → Draft approved → e-Stamped → Signed → Delivered |
| Other affidavits (address, income, gap year, lost document, one and same person) | Legal documents | ₹699 | Paid → Draft approved → Notarised → Dispatched → Delivered |
| Legal notice | Legal documents | ₹1,999 | Paid → Advocate drafting → Draft approved → Sent → Delivery confirmed |

Data model impact: `cases` becomes `orders` with a `service_id`. Each service stores its own form fields (JSON), stage list and document checklist in a `services` table, so a new service can be added without code changes.

---

## 7. Validations (to prevent rejections)

- New name: letters and spaces only. No digits, `.`, `-`, `@` or emojis. Block obscene words.
- Old name must match the uploaded ID proof (Ops checks this manually in Phase 1).
- If the customer has more than one old name, ask for all of them plus proof for each.
- Show "How it will appear in the Gazette" in CAPITALS before payment.
- The customer must approve the draft before printing. Lock the order after approval.

---

## 8. Admin and lawyer panels

**Decided 30 Dec 2026:** the admin does not work on orders. The admin gives each paid order to one lawyer (due date + fee), can take it back and give it to another, makes refunds, and approves the lawyer's fee when the order closes. The lawyer accepts, then verifies / rejects documents, writes drafts, marks steps done, holds, resumes or cancels. An order nobody has can be cancelled by the admin. Where this document says "Ops" for work on a case, read "the case's lawyer".

- **Case list**: filter by status, plan, state, case manager, delay (no status change for X days → flag in red).
- **Case detail**: customer info, documents (view / verify / reject with reason), drafts (upload / edit), status changer, internal notes, timeline, payments.
- **Auto-assign** the case manager (round robin) and allow reassigning.
- **Payments**: view, refund (Razorpay refund API), balance payment link.
- **Leads**: people who started the wizard but did not pay → follow-up list (abandoned-cart recovery).
- **Settings**: plans and prices, case types and checklists, notification templates.
- **Reports**: orders/day, revenue, average days per status, rejection count.

---

## 9. Customer dashboard (pages)

1. My Case: tracker (stepper), next action button, case manager name + WhatsApp
2. Documents: checklist, upload, status of each
3. Drafts: preview, approve / request change
4. Payments & invoice (GST invoice PDF)
5. Downloads: newspaper clipping, Gazette PDF
6. Help: raise a ticket, FAQs, call / WhatsApp

---

## 10. Third-party services

| Need | Phase 1 | Phase 2 |
|---|---|---|
| Payment | Razorpay (orders, payment links, refunds, webhooks) | — |
| OTP + SMS | WhatsApp (Meta Cloud API), SMS by AWS SNS (DLT-registered templates) | — |
| Email | Amazon SES / Brevo / SMTP | — |
| WhatsApp | click-to-chat link | WhatsApp Business API (Interakt / AiSensy / Gupshup) for automatic updates |
| File storage | S3-compatible (AWS S3 / Cloudflare R2), private, signed URLs | — |
| Courier | manual entry of the tracking number | Shiprocket / Delhivery API (pickup + tracking) |
| Analytics | GA4 + Meta Pixel + Microsoft Clarity | — |
| Reviews | Google review link after `COMPLETED` | — |

---

## 11. Data model (outline)

**Database: PostgreSQL 16+** (decided 24 Dec 2026). Why: JSONB for each service's form fields (services stay config, not code), arrays for lawyer work types, real ENUM/CHECK constraints for order and payment status, strict transactions for payments and refunds, full-text + `pg_trgm` search for the admin panel, and triggers/JSONB for the DPDP consent and audit log.
- ORM: **Prisma** (schema in `packages/db/prisma/schema.prisma`).
- Hosting: **AWS**. At launch Postgres runs directly on the same Lightsail instance (no Docker; apps run as systemd services), with daily backups to S3. It moves to managed RDS/Lightsail DB when traffic grows (only `DATABASE_URL` changes). Customer documents go in a private S3 bucket.
- Local development: PostgreSQL 16 Windows installer. XAMPP's MariaDB is **not** used. Docker is not used anywhere.
- Encoding: UTF-8 (Hindi text). Store money as integer paise, not floats. Store times as `timestamptz`.


- `users`: id, name, mobile, email, role (customer / ops / admin)
- `plans`: id, name, price, gst_percent, features, allows_partial
- `case_types`: id, name, required_documents[]
- `cases`: id, case_no, user_id, case_type_id, state, old_name, new_name, plan_id, status, assigned_to, amount, paid_amount, created_at
- `case_documents`: id, case_id, doc_type, file_url, status, reject_reason
- `case_drafts`: id, case_id, type (affidavit / ad), file_url, version, approved_at
- `case_timeline`: id, case_id, status, note, by_user, created_at
- `payments`: id, case_id, razorpay_order_id, payment_id, amount, type (full / advance / balance), status
- `notifications`: id, case_id, channel, template, sent_at
- `leads`: id, mobile, step_reached, data, created_at

---

## 12. Website pages (marketing + SEO)

Home · Packages / Pricing · How it works · Each case type (marriage, minor, correction …) · State & city pages (with real local content: office address, newspaper names, timelines) · Track my case · FAQs · Blog · About · Contact · Privacy / Terms / Refund policy.

---

## 12a. Privacy and consent (DPDP Act, 2023 + DPDP Rules, 2025)

The DPDP Rules were notified in November 2025. The notice and consent obligations (Rule 3 and most others) apply from **13 May 2027**. We build for them from day one. Have a lawyer review the final text.

- **When we ask:** on the login step, before the OTP is sent. Before that, form data stays only in the browser: no lead or abandoned-cart record is saved without consent.
- **Checkboxes (all unticked by default, separate, not bundled with the terms):**
  1. Required: consent to process personal data for this order, with a link to the full notice.
  2. Optional: offers and reminders on WhatsApp/SMS/email.
  3. Minor cases only: "I am the parent or lawful guardian" (verifiable parental consent). The guardian's ID proof is collected and checked.
- **Privacy notice (English + Hindi):** an itemised list of the data and the purpose of each item, who it is shared with (notary, newspaper, Gazette office, courier, payment gateway, SMS/WhatsApp/email providers), retention (documents deleted 90 days after the order closes; invoices kept as tax law requires), rights (access, correction, erasure, withdraw consent, nominate a person, grievance), the grievance officer's contact, and how to complain to the Data Protection Board of India.
- **Withdrawal:** My orders → Privacy and consent. It must be as easy as giving consent. On withdrawal, pending work pauses and data is deleted as per the notice.
- **Store a consent record** in a `consents` table: user_id, purpose (processing / marketing / guardian), notice version, language, given_at, withdrawn_at, IP/device. This is the proof if a complaint is made.
- **Ops panel:** handle data requests (summary, correction, erasure) and log each request and its response.

---

## 13. Phase plan

- **Phase 1 (this one):** website + wizard + OTP login + Razorpay + document upload + tracker + admin panel + SMS/email notifications.
- **Phase 2:** WhatsApp API automation, courier API, Hindi language, AI help bot ("Is my case eligible?"), affiliate / partner programme.

## Open decisions
1. Final plan prices, and whether the govt fee is included.
2. Who does notary and newspaper work: in-house, or partners in each state?
3. ~~Stack~~ → decided: **Next.js (web, admin, lawyer) + Node.js API (NestJS) + Prisma + PostgreSQL on AWS Lightsail**.
4. ~~Brand name and domain~~ → decided: **NaamSaathi** (naamsaathi.com + naamsaathi.in). Still to do: buy both domains and run the trademark check.
5. Client feedback on the HTML prototype ([prototype/index.html](../prototype/index.html)).
