-- AlterTable
ALTER TABLE "invoice_counters" DROP CONSTRAINT "invoice_counters_pkey",
ADD COLUMN     "series" VARCHAR(3) NOT NULL DEFAULT 'INV',
ADD CONSTRAINT "invoice_counters_pkey" PRIMARY KEY ("series", "financial_year");

-- CreateTable
CREATE TABLE "credit_notes" (
    "id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "credit_note_no" VARCHAR(16) NOT NULL,
    "financial_year" VARCHAR(7) NOT NULL,
    "seq" INTEGER NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "taxable_paise" INTEGER NOT NULL,
    "cgst_paise" INTEGER NOT NULL DEFAULT 0,
    "sgst_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_paise" INTEGER NOT NULL DEFAULT 0,
    "reimbursement_paise" INTEGER NOT NULL DEFAULT 0,
    "total_paise" INTEGER NOT NULL,
    "snapshot_enc" BYTEA NOT NULL,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_refund_id_key" ON "credit_notes"("refund_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_credit_note_no_key" ON "credit_notes"("credit_note_no");

-- CreateIndex
CREATE INDEX "credit_notes_order_id_idx" ON "credit_notes"("order_id");

-- CreateIndex
CREATE INDEX "credit_notes_invoice_id_idx" ON "credit_notes"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_financial_year_seq_key" ON "credit_notes"("financial_year", "seq");

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Same rules as invoices: the parts add up, IGST or CGST+SGST (never both), and a known series.
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_amounts_chk" CHECK (
  "taxable_paise" >= 0 AND "cgst_paise" >= 0 AND "sgst_paise" >= 0 AND "igst_paise" >= 0 AND "reimbursement_paise" >= 0
  AND "total_paise" > 0
  AND "total_paise" = "taxable_paise" + "cgst_paise" + "sgst_paise" + "igst_paise" + "reimbursement_paise"
  AND ("igst_paise" = 0 OR ("cgst_paise" = 0 AND "sgst_paise" = 0))
  AND "seq" > 0
);
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_series_chk" CHECK ("series" IN ('INV', 'CN'));
