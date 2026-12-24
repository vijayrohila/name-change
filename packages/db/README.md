# @naamsaathi/db: database

PostgreSQL 16+ with **Prisma 7** (`prisma` + `@prisma/client` + `@prisma/adapter-pg`). The only place where the schema and migrations live; `apps/api` imports `createPrismaClient()` from here.

> Prisma 8 exists, but it is a different, contract-based product that is still changing fast. We stay on Prisma 7 for stability. Prisma 8 has an official upgrade path from a Prisma 7 `schema.prisma` (`prisma orm init --from-prisma7-schema`).

## Files

| File | What |
|---|---|
| `prisma/schema.prisma` | Tables, enums, relations, indexes |
| `prisma.config.ts` | Connection URL (from the repo-root `.env`) and migrations path |
| `prisma/migrations/0001_init` | Tables and indexes (generated from the schema) |
| `prisma/migrations/0002_constraints_partial_indexes` | Hand-written SQL: partial indexes, CHECK constraints, case numbers from 1001, `pg_stat_statements` |
| `src/index.ts` | `createPrismaClient()`: one client per process, pool size and statement timeout from `.env` |
| `src/generated/prisma/` | Generated client (gitignored; run `npm run generate -w @naamsaathi/db`) |

## Commands (run from the repo root)

```bash
npm run generate -w @naamsaathi/db   # rebuild the typed client after editing the schema
npm run validate -w @naamsaathi/db   # check the schema
npm run migrate  -w @naamsaathi/db   # dev: create + apply a migration (needs a local Postgres)
npm run deploy   -w @naamsaathi/db   # server: apply pending migrations
npm run studio   -w @naamsaathi/db   # browse data in the browser
```

## Tables (19)

| Area | Tables |
|---|---|
| Users and login | `users`, `sessions`, `otp_challenges` |
| Catalogue | `services`, `service_plans` |
| Orders | `orders`, `order_events`, `documents`, `drafts` |
| Payments | `payments`, `refunds`, `webhook_events` |
| Lawyers | `lawyer_profiles`, `lawyer_tasks`, `lawyer_payouts` |
| DPDP | `consents`, `data_requests` |
| Audit and messages | `audit_logs`, `notification_logs` |

## Rules this schema follows (docs/STANDARDS.md)

- **Encrypted personal data:** columns ending `_enc` are `bytea` written by the API after AES-256-GCM encryption. The database never sees plaintext names, mobiles, emails, addresses, form answers or notes. Order form answers live in `orders.form_data_enc`.
- **Blind index:** `_bidx` columns (HMAC-SHA256 of the normalised value) allow exact-match login and lookup by mobile or email without decrypting. Unique where one person = one account.
- **No personal data in plain columns, keys or logs:** S3 object keys are random; `order_events.params`, `audit_logs.metadata` and notification logs hold IDs and template keys only.
- **Money** in integer paise with CHECK constraints (never negative; paid ≤ total; refunded ≤ paid). **Time** is `timestamptz`. **IDs** are UUID v7 (time-ordered, so inserts stay index-friendly).
- **Indexes for every query path:** customer "My orders", admin lists by state/service/manager, the delayed-orders filter (partial index on open orders only), the lawyer panel (`lawyer_id, status, due_at`), the document review queue, active consent, retention jobs (`documents.delete_after`, `otp_challenges.expires_at`), and a GIN index on lawyer work types.
- **Optimistic locking:** `orders.version` prevents two admins from overwriting each other.
- **Idempotency:** unique `payments.idempotency_key`, `razorpay_*` IDs and `(provider, event_id)` on webhooks mean a payment or webhook is never counted twice.
- **Retention (DPDP):** `documents.delete_after` and `users.erased_at` drive the clean-up jobs promised in the privacy notice.

## Checked

Both migrations were run on a real PostgreSQL engine (PGlite): 19 tables, 76 indexes, 12 CHECK constraints. The constraints rejected bad data (admin without password, overpayment, negative price, notary without registration number). The first case number is 1001.
