-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "invoice_no" VARCHAR(16) NOT NULL,
    "financial_year" VARCHAR(7) NOT NULL,
    "seq" INTEGER NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "place_of_supply" CHAR(2) NOT NULL,
    "taxable_paise" INTEGER NOT NULL,
    "cgst_paise" INTEGER NOT NULL DEFAULT 0,
    "sgst_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_paise" INTEGER NOT NULL DEFAULT 0,
    "reimbursement_paise" INTEGER NOT NULL DEFAULT 0,
    "total_paise" INTEGER NOT NULL,
    "snapshot_enc" BYTEA NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_counters" (
    "financial_year" VARCHAR(7) NOT NULL,
    "last_seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "invoice_counters_pkey" PRIMARY KEY ("financial_year")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_payment_id_key" ON "invoices"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_invoice_no_key" ON "invoices"("invoice_no");

-- CreateIndex
CREATE INDEX "invoices_order_id_idx" ON "invoices"("order_id");

-- CreateIndex
CREATE INDEX "invoices_issued_at_idx" ON "invoices"("issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_financial_year_seq_key" ON "invoices"("financial_year", "seq");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The parts must add up, and money is never negative.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amounts_chk" CHECK (
  "taxable_paise" >= 0 AND "cgst_paise" >= 0 AND "sgst_paise" >= 0 AND "igst_paise" >= 0 AND "reimbursement_paise" >= 0
  AND "total_paise" = "taxable_paise" + "cgst_paise" + "sgst_paise" + "igst_paise" + "reimbursement_paise"
  AND ("igst_paise" = 0 OR ("cgst_paise" = 0 AND "sgst_paise" = 0))
  AND "seq" > 0 AND "place_of_supply" ~ '^[0-9]{2}$'
);
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_chk" CHECK ("last_seq" >= 0 AND "financial_year" ~ '^[0-9]{4}-[0-9]{2}$');
