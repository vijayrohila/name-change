# Pre-launch security review (December 2026)

Four independent read-only reviews (access and sessions; payments; files, encryption and personal
data; website and server), followed by fixes with tests. Dependency audit: `npm audit` found 0
known vulnerabilities. No critical issue was found.

## Fixed

| Area | Finding | Fix |
|---|---|---|
| Login | OTP attempt counter could be raced: many guesses sent at once all saw "under 5 attempts" | The attempt is booked first in one atomic `UPDATE … RETURNING`; the code is compared only after |
| Login | No ceiling on login codes across the whole system (SMS bill) | `OTP_GLOBAL_HOURLY_MAX` (default 500 an hour) |
| Sessions | An access cookie kept working up to 15 minutes after logout, password change, switch-off or erasure | The guard checks the session and user status on every request (remembered 30 s) |
| Sessions | Two tabs refreshing together logged the person out everywhere | 10-second grace before a reused refresh token counts as theft |
| Server | API listened on all interfaces and trusted any `X-Forwarded-For` | Listens on `127.0.0.1`; only the local proxy is trusted |
| Lawyers | Closed tasks still showed the brief and case texts; drafts could carry a mobile or email | Brief and texts only while the task is open; drafts with a mobile number or email are refused |
| Uploads | The file could be swapped at S3 after the checks (server-side copy) | The exact checked bytes are written; nothing is copied |
| Uploads | An upload token could be used again to overwrite or delete a saved file | Conditional write (`If-None-Match: *`): a token works once, a saved file is never overwritten |
| Uploads | Virus scan off without anyone noticing | Startup warning in production and a line on the admin System page |
| Data | Documents of unpaid, abandoned orders were kept forever | Unpaid orders idle 30 days are closed; their documents get the 90-day deletion date |
| Data | Erasure left refund reasons and delivery logs | Both removed on erasure |
| Data | SMS / email provider error text (can contain an address) was stored | Only the error type and HTTP status are stored |
| Logs | Request logs carried the client IP and query strings | Logged: method, path without query, request id |
| Payments | The daily check could record a payment Razorpay had already refunded | Only clean captures are repaired; anything else is shown for a person to decide |
| Payments | Invoices printed today's GST rate, not the order's | The rate is stored on the order and printed from there |
| Payments | Refunds on older payments, and refunds stuck as pending, were never checked | The daily check lists Razorpay's refunds of the day and flags our refunds pending over 2 days |
| Payments | A processed refund could be turned back by a later "failed" event | Only a pending refund can fail |
| Payments | A second payment on the same Razorpay order was silently ignored | Flagged for refund (event + audit) at once |
| Payments | Advance + balance invoices could differ from the order by 1 paisa | The completing invoice takes the exact remainder |
| Payments | The webhook duplicate check relied on an unsigned header | Also matched by the signed body's hash |
| Invoices | Hindi names printed as garbage on invoices | Invoices use the Mukta font (Latin + Devanagari) |
| Admin | The refund reason (shown on the customer's credit note) was not labelled so | Labelled in the admin panel |
| Server | systemd keeps `# …` after a value as part of it: the API would not have started with `.env.example`'s inline comments | All comments on their own lines |
| Server | The website process received every backend secret | Own `web.env` with public settings only |
| Server | `deploy.sh` ran `npm ci` with all secrets in the environment, and ran `.env` as shell code | Install first with no secrets; single values read with `sed` |
| Server | One IAM identity for everything; backups deletable by the app | Two IAM users (app; write-only backups) + Object Lock on the backups bucket |
| Database | The app's database user owned the tables (could drop them, edit audit rows) | Owner role for migrations only; app role rows-only; audit log append-only for the app (tested on PostgreSQL 16) |
| Database | A migration needs a superuser-only extension | `roles.sql` creates it once as superuser |
| Database | Sessions in a non-UTC zone shifted stored times by hours (driver adapter has no offset) | Every connection set to UTC; the server config too |
| Web / infra | `www` served a second copy that could not call the API | `www` redirects to the main domain |
| Web / infra | Lawyer panel uploads were not allowed by the bucket's CORS | Lawyer origin added |
| Web / infra | The panels' CSP step could silently skip a page | The build fails if any page gets no CSP |
| Web / infra | Production allowed `http://` addresses | `https://` required in production |
| Server | Credentials could be committed from the server checkout; the user's home was the code folder | Separate home folder; `.aws/`, `.ssh/`, keys and histories in `.gitignore` |
| Server | The backup left its temp file after a failure; ran `.env` as shell code | Cleaned on exit; single values read |
| Login | Anyone who knew a staff email could keep that account locked (one wrong password every 15 minutes); the extra write for staff emails gave them away by timing | Failures counted by email and address: 5 lock that address for 15 minutes, only 50 an hour from all addresses lock the account; the same write for every failure, staff email or not |
| Data | A customer's email was used without confirming it (a typo sent invoices to a stranger) | A new email waits encrypted until the 6-digit code sent to it is entered; messages go only to the confirmed address |
| Encryption | The encryption context named the column, not the row | Customer name, mobile, email (and the pending email) and lawyer bank details are bound to their row: a value copied onto another row no longer decrypts |

## Open: needs the owner or an account

| Finding | Severity | What is needed |
|---|---|---|
| The data encryption key is plain text in `.env` (no AWS KMS envelope yet) | High | The AWS account: then the key is stored KMS-wrapped and unwrapped at start; production refuses a raw key |
| Upload tokens use the same key as personal data | Low | Done together with KMS (a separate derived key) |
| Virus scan is off by default (clamd needs about 1 GB RAM) | Medium | Decide: 4 GB server, or accept type checks only at launch |
| A refund on a running order leaves the price due again | Low | Product decision: a discount lowers the order total; a cancellation closes the order |
| Other columns are bound to their column, not their row (order form, documents, drafts …) | Low | Accepted: the identity and bank columns, where a swap does harm, are row-bound |
| Photo metadata: maker notes and thumbnails stay; PDF metadata untouched | Low | Accepted for launch |
| The affidavit address is visible to the notary | By design | Needed to notarise; documented exception to "no contact details for lawyers" |

## How to repeat

- API: `npm test -w @naamsaathi/api` and `npm run test:e2e -w @naamsaathi/api` (`test/security.e2e-spec.ts` holds the checks for these fixes).
- `npm audit --omit=dev` before each release.
