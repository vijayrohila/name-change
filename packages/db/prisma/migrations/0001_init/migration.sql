-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "role" AS ENUM ('CUSTOMER', 'ADMIN', 'LAWYER');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('ACTIVE', 'INACTIVE', 'LOCKED');

-- CreateEnum
CREATE TYPE "language" AS ENUM ('EN', 'HI');

-- CreateEnum
CREATE TYPE "otp_purpose" AS ENUM ('CUSTOMER_LOGIN', 'STAFF_2FA');

-- CreateEnum
CREATE TYPE "otp_channel" AS ENUM ('SMS', 'WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "service_group" AS ENUM ('NAME_CHANGE', 'LEGAL_DOCUMENTS');

-- CreateEnum
CREATE TYPE "order_state" AS ENUM ('PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "delivery_mode" AS ENUM ('COURIER', 'EMAIL_ONLY');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('UNDER_REVIEW', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "draft_status" AS ENUM ('AWAITING_APPROVAL', 'APPROVED', 'CHANGES_REQUESTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "payment_kind" AS ENUM ('FULL', 'ADVANCE', 'BALANCE');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('CREATED', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "refund_status" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "lawyer_work_type" AS ENUM ('DRAFT', 'NOTARY', 'STAMP', 'NEWS');

-- CreateEnum
CREATE TYPE "task_status" AS ENUM ('NEW', 'ACCEPTED', 'DECLINED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "payout_status" AS ENUM ('PENDING', 'PAID');

-- CreateEnum
CREATE TYPE "consent_purpose" AS ENUM ('PROCESSING', 'MARKETING', 'GUARDIAN');

-- CreateEnum
CREATE TYPE "data_request_type" AS ENUM ('ACCESS', 'CORRECTION', 'ERASURE', 'NOMINATION', 'GRIEVANCE');

-- CreateEnum
CREATE TYPE "data_request_status" AS ENUM ('OPEN', 'IN_PROGRESS', 'CLOSED');

-- CreateEnum
CREATE TYPE "notification_status" AS ENUM ('QUEUED', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "role" "role" NOT NULL,
    "status" "user_status" NOT NULL DEFAULT 'ACTIVE',
    "name_enc" BYTEA,
    "mobile_enc" BYTEA,
    "mobile_bidx" BYTEA,
    "email_enc" BYTEA,
    "email_bidx" BYTEA,
    "password_hash" TEXT,
    "failed_logins" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "language" "language" NOT NULL DEFAULT 'EN',
    "last_login_at" TIMESTAMPTZ(6),
    "erased_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "user_agent_enc" BYTEA,
    "ip_enc" BYTEA,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" UUID NOT NULL,
    "target_bidx" BYTEA NOT NULL,
    "purpose" "otp_purpose" NOT NULL,
    "channel" "otp_channel" NOT NULL,
    "code_hash" BYTEA NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "ip_bidx" BYTEA,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "services" (
    "id" TEXT NOT NULL,
    "group" "service_group" NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_hi" TEXT NOT NULL,
    "description_en" TEXT NOT NULL,
    "description_hi" TEXT NOT NULL,
    "base_price_paise" INTEGER NOT NULL,
    "gst_bps" INTEGER NOT NULL DEFAULT 1800,
    "pricing_rules" JSONB,
    "form_schema" JSONB NOT NULL,
    "stages" JSONB NOT NULL,
    "documents" JSONB NOT NULL,
    "needs_delivery" BOOLEAN NOT NULL DEFAULT false,
    "allows_partial_payment" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_plans" (
    "id" UUID NOT NULL,
    "service_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_hi" TEXT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "allows_partial_payment" BOOLEAN NOT NULL DEFAULT false,
    "features" JSONB NOT NULL,
    "timeline" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "service_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "case_number" SERIAL NOT NULL,
    "customer_id" UUID NOT NULL,
    "service_id" TEXT NOT NULL,
    "plan_id" UUID,
    "manager_id" UUID,
    "state" "order_state" NOT NULL DEFAULT 'PAYMENT_PENDING',
    "stage_key" TEXT NOT NULL,
    "stage_index" INTEGER NOT NULL DEFAULT 0,
    "case_type" TEXT,
    "state_code" VARCHAR(4) NOT NULL,
    "form_data_enc" BYTEA NOT NULL,
    "delivery_mode" "delivery_mode",
    "delivery_address_enc" BYTEA,
    "total_paise" INTEGER NOT NULL,
    "gst_paise" INTEGER NOT NULL,
    "govt_fee_paise" INTEGER,
    "paid_paise" INTEGER NOT NULL DEFAULT 0,
    "last_activity_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" BIGSERIAL NOT NULL,
    "order_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "from_stage" TEXT,
    "to_stage" TEXT,
    "actor_id" UUID,
    "actor_role" "role",
    "params" JSONB,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "doc_type_key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" "document_status" NOT NULL DEFAULT 'UNDER_REVIEW',
    "s3_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" BYTEA NOT NULL,
    "original_name_enc" BYTEA NOT NULL,
    "reject_reason_enc" BYTEA,
    "uploaded_by_id" UUID NOT NULL,
    "verified_by_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "delete_after" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drafts" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "draft_status" NOT NULL DEFAULT 'AWAITING_APPROVAL',
    "body_enc" BYTEA,
    "s3_key" TEXT,
    "change_request_enc" BYTEA,
    "created_by_id" UUID NOT NULL,
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "kind" "payment_kind" NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'CREATED',
    "amount_paise" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "razorpay_order_id" TEXT NOT NULL,
    "razorpay_payment_id" TEXT,
    "method" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "signature_verified_at" TIMESTAMPTZ(6),
    "refunded_paise" INTEGER NOT NULL DEFAULT 0,
    "invoice_no" TEXT,
    "failure_code" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "status" "refund_status" NOT NULL DEFAULT 'PENDING',
    "razorpay_refund_id" TEXT,
    "reason_enc" BYTEA,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload_hash" BYTEA NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "error" TEXT,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lawyer_profiles" (
    "user_id" UUID NOT NULL,
    "city" TEXT NOT NULL,
    "bar_council_no" TEXT NOT NULL,
    "notary_reg_no" TEXT,
    "work_types" "lawyer_work_type"[],
    "payout_per_task_paise" INTEGER NOT NULL,
    "bank_details_enc" BYTEA,
    "verified_by_id" UUID NOT NULL,
    "verified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "lawyer_profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "lawyer_tasks" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "lawyer_id" UUID NOT NULL,
    "work_type" "lawyer_work_type" NOT NULL,
    "status" "task_status" NOT NULL DEFAULT 'NEW',
    "brief_enc" BYTEA NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "payout_paise" INTEGER NOT NULL,
    "result_s3_key" TEXT,
    "decline_reason" TEXT,
    "assigned_by_id" UUID NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "submitted_at" TIMESTAMPTZ(6),
    "approved_at" TIMESTAMPTZ(6),
    "payout_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "lawyer_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lawyer_payouts" (
    "id" UUID NOT NULL,
    "lawyer_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "status" "payout_status" NOT NULL DEFAULT 'PENDING',
    "reference_no" TEXT,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lawyer_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consents" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" "consent_purpose" NOT NULL,
    "notice_version" TEXT NOT NULL,
    "language" "language" NOT NULL,
    "order_id" UUID,
    "ip_enc" BYTEA,
    "user_agent_enc" BYTEA,
    "given_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMPTZ(6),

    CONSTRAINT "consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "data_request_type" NOT NULL,
    "status" "data_request_status" NOT NULL DEFAULT 'OPEN',
    "details_enc" BYTEA,
    "response_enc" BYTEA,
    "handled_by_id" UUID,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actor_id" UUID,
    "actor_role" "role",
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "metadata" JSONB,
    "ip_bidx" BYTEA,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "order_id" UUID,
    "channel" "otp_channel" NOT NULL,
    "template" TEXT NOT NULL,
    "status" "notification_status" NOT NULL DEFAULT 'QUEUED',
    "provider_msg_id" TEXT,
    "error" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_mobile_bidx_key" ON "users"("mobile_bidx");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_bidx_key" ON "users"("email_bidx");

-- CreateIndex
CREATE INDEX "users_role_status_idx" ON "users"("role", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_expires_at_idx" ON "sessions"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "otp_challenges_target_bidx_purpose_created_at_idx" ON "otp_challenges"("target_bidx", "purpose", "created_at" DESC);

-- CreateIndex
CREATE INDEX "otp_challenges_ip_bidx_created_at_idx" ON "otp_challenges"("ip_bidx", "created_at");

-- CreateIndex
CREATE INDEX "otp_challenges_expires_at_idx" ON "otp_challenges"("expires_at");

-- CreateIndex
CREATE INDEX "services_is_active_group_sort_order_idx" ON "services"("is_active", "group", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "service_plans_service_id_code_key" ON "service_plans"("service_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "orders_case_number_key" ON "orders"("case_number");

-- CreateIndex
CREATE INDEX "orders_customer_id_created_at_idx" ON "orders"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_state_last_activity_at_idx" ON "orders"("state", "last_activity_at");

-- CreateIndex
CREATE INDEX "orders_service_id_state_created_at_idx" ON "orders"("service_id", "state", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_manager_id_state_idx" ON "orders"("manager_id", "state");

-- CreateIndex
CREATE INDEX "orders_plan_id_idx" ON "orders"("plan_id");

-- CreateIndex
CREATE INDEX "order_events_order_id_created_at_idx" ON "order_events"("order_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "documents_s3_key_key" ON "documents"("s3_key");

-- CreateIndex
CREATE INDEX "documents_status_created_at_idx" ON "documents"("status", "created_at");

-- CreateIndex
CREATE INDEX "documents_delete_after_idx" ON "documents"("delete_after");

-- CreateIndex
CREATE UNIQUE INDEX "documents_order_id_doc_type_key_revision_key" ON "documents"("order_id", "doc_type_key", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "drafts_s3_key_key" ON "drafts"("s3_key");

-- CreateIndex
CREATE INDEX "drafts_order_id_status_idx" ON "drafts"("order_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "drafts_order_id_kind_version_key" ON "drafts"("order_id", "kind", "version");

-- CreateIndex
CREATE UNIQUE INDEX "payments_razorpay_order_id_key" ON "payments"("razorpay_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_razorpay_payment_id_key" ON "payments"("razorpay_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payments_invoice_no_key" ON "payments"("invoice_no");

-- CreateIndex
CREATE INDEX "payments_order_id_created_at_idx" ON "payments"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_status_created_at_idx" ON "payments"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_razorpay_refund_id_key" ON "refunds"("razorpay_refund_id");

-- CreateIndex
CREATE INDEX "refunds_payment_id_idx" ON "refunds"("payment_id");

-- CreateIndex
CREATE INDEX "webhook_events_processed_at_idx" ON "webhook_events"("processed_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_event_id_key" ON "webhook_events"("provider", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "lawyer_profiles_bar_council_no_key" ON "lawyer_profiles"("bar_council_no");

-- CreateIndex
CREATE UNIQUE INDEX "lawyer_profiles_notary_reg_no_key" ON "lawyer_profiles"("notary_reg_no");

-- CreateIndex
CREATE INDEX "lawyer_profiles_work_types_idx" ON "lawyer_profiles" USING GIN ("work_types");

-- CreateIndex
CREATE INDEX "lawyer_profiles_city_idx" ON "lawyer_profiles"("city");

-- CreateIndex
CREATE UNIQUE INDEX "lawyer_tasks_result_s3_key_key" ON "lawyer_tasks"("result_s3_key");

-- CreateIndex
CREATE INDEX "lawyer_tasks_lawyer_id_status_due_at_idx" ON "lawyer_tasks"("lawyer_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "lawyer_tasks_order_id_idx" ON "lawyer_tasks"("order_id");

-- CreateIndex
CREATE INDEX "lawyer_tasks_payout_id_idx" ON "lawyer_tasks"("payout_id");

-- CreateIndex
CREATE INDEX "lawyer_payouts_status_period_end_idx" ON "lawyer_payouts"("status", "period_end");

-- CreateIndex
CREATE UNIQUE INDEX "lawyer_payouts_lawyer_id_period_start_key" ON "lawyer_payouts"("lawyer_id", "period_start");

-- CreateIndex
CREATE INDEX "consents_user_id_purpose_given_at_idx" ON "consents"("user_id", "purpose", "given_at" DESC);

-- CreateIndex
CREATE INDEX "consents_order_id_idx" ON "consents"("order_id");

-- CreateIndex
CREATE INDEX "data_requests_status_due_at_idx" ON "data_requests"("status", "due_at");

-- CreateIndex
CREATE INDEX "data_requests_user_id_idx" ON "data_requests"("user_id");

-- CreateIndex
CREATE INDEX "audit_logs_entity_entity_id_created_at_idx" ON "audit_logs"("entity", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_logs_order_id_created_at_idx" ON "notification_logs"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_logs_user_id_created_at_idx" ON "notification_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_logs_status_created_at_idx" ON "notification_logs"("status", "created_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_plans" ADD CONSTRAINT "service_plans_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "service_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lawyer_profiles" ADD CONSTRAINT "lawyer_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lawyer_tasks" ADD CONSTRAINT "lawyer_tasks_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lawyer_tasks" ADD CONSTRAINT "lawyer_tasks_lawyer_id_fkey" FOREIGN KEY ("lawyer_id") REFERENCES "lawyer_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lawyer_tasks" ADD CONSTRAINT "lawyer_tasks_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "lawyer_payouts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lawyer_payouts" ADD CONSTRAINT "lawyer_payouts_lawyer_id_fkey" FOREIGN KEY ("lawyer_id") REFERENCES "lawyer_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

