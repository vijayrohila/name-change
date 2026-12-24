-- Things Prisma's schema language cannot express: partial indexes, CHECK constraints,
-- sequence start and extensions. Keep this file in step with docs/STANDARDS.md.

-- ── Monitoring: find slow queries (needs shared_preload_libraries=pg_stat_statements on the server) ──
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- ── Case numbers look like NS-1001, NS-1002 ... ──
ALTER SEQUENCE "orders_case_number_seq" RESTART WITH 1001;

-- ── Partial indexes: stay small and fast as completed rows pile up ──
-- Admin lists and the "no update for 5+ days" filter only look at open orders.
CREATE INDEX "orders_open_last_activity_idx"
  ON "orders" ("last_activity_at")
  WHERE "state" IN ('PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD');

-- Admin queue of documents waiting for verification.
CREATE INDEX "documents_under_review_idx"
  ON "documents" ("created_at")
  WHERE "status" = 'UNDER_REVIEW';

-- "Does this user currently have consent for X?"
CREATE INDEX "consents_active_idx"
  ON "consents" ("user_id", "purpose")
  WHERE "withdrawn_at" IS NULL;

-- Lawyer tasks still to do (lawyer panel and admin follow-up).
CREATE INDEX "lawyer_tasks_open_idx"
  ON "lawyer_tasks" ("lawyer_id", "due_at")
  WHERE "status" IN ('NEW', 'ACCEPTED', 'SUBMITTED');

-- ── Money is never negative and never more than it should be ──
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_chk" CHECK (
  "total_paise" >= 0 AND "gst_paise" >= 0 AND "paid_paise" >= 0
  AND "paid_paise" <= "total_paise"
  AND ("govt_fee_paise" IS NULL OR "govt_fee_paise" >= 0)
);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amounts_chk" CHECK (
  "amount_paise" > 0 AND "refunded_paise" >= 0 AND "refunded_paise" <= "amount_paise"
);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_chk" CHECK ("amount_paise" > 0);
ALTER TABLE "services" ADD CONSTRAINT "services_price_chk" CHECK (
  "base_price_paise" >= 0 AND "gst_bps" BETWEEN 0 AND 10000
);
ALTER TABLE "service_plans" ADD CONSTRAINT "service_plans_price_chk" CHECK ("price_paise" >= 0);
ALTER TABLE "lawyer_tasks" ADD CONSTRAINT "lawyer_tasks_payout_chk" CHECK ("payout_paise" >= 0);
ALTER TABLE "lawyer_payouts" ADD CONSTRAINT "lawyer_payouts_chk" CHECK (
  "amount_paise" >= 0 AND "period_end" >= "period_start"
);

-- ── Orders ──
ALTER TABLE "orders" ADD CONSTRAINT "orders_stage_chk" CHECK (
  "stage_index" >= 0 AND "state_code" ~ '^[A-Z]{2,4}$'
);

-- ── Lawyers: at least one work type; notary work needs a notary registration number ──
ALTER TABLE "lawyer_profiles" ADD CONSTRAINT "lawyer_profiles_work_types_chk" CHECK (
  cardinality("work_types") >= 1
);
ALTER TABLE "lawyer_profiles" ADD CONSTRAINT "lawyer_profiles_notary_chk" CHECK (
  NOT ('NOTARY'::"lawyer_work_type" = ANY ("work_types")) OR "notary_reg_no" IS NOT NULL
);

-- ── Login data: customers have a mobile; admins and lawyers have email + password (unless erased) ──
ALTER TABLE "users" ADD CONSTRAINT "users_login_chk" CHECK (
  "erased_at" IS NOT NULL
  OR ("role" = 'CUSTOMER' AND "mobile_bidx" IS NOT NULL)
  OR ("role" <> 'CUSTOMER' AND "email_bidx" IS NOT NULL AND "password_hash" IS NOT NULL)
);

-- ── OTP ──
ALTER TABLE "otp_challenges" ADD CONSTRAINT "otp_attempts_chk" CHECK ("attempts" BETWEEN 0 AND 10);
