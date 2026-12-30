-- Staff login failures by email and address (replaces the per-account counter for lockouts)
CREATE TABLE "staff_login_failures" (
    "id" BIGSERIAL NOT NULL,
    "email_bidx" BYTEA NOT NULL,
    "ip_bidx" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_login_failures_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "staff_login_failures_email_bidx_ip_bidx_created_at_idx" ON "staff_login_failures"("email_bidx", "ip_bidx", "created_at");
CREATE INDEX "staff_login_failures_email_bidx_created_at_idx" ON "staff_login_failures"("email_bidx", "created_at");
CREATE INDEX "staff_login_failures_created_at_idx" ON "staff_login_failures"("created_at");

-- A customer's new email is used only after its code is entered
ALTER TYPE "otp_purpose" ADD VALUE 'EMAIL_VERIFY';
ALTER TABLE "users" ADD COLUMN "pending_email_enc" BYTEA;
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMPTZ(6);
