-- AlterTable
ALTER TABLE "lawyer_tasks" ADD COLUMN     "result_mime_type" TEXT,
ADD COLUMN     "result_sha256" BYTEA,
ADD COLUMN     "result_size_bytes" INTEGER,
ADD COLUMN     "return_reason" TEXT;

-- Payouts: approved tasks not yet in a payout, per lawyer, by approval time (stays small).
CREATE INDEX "lawyer_tasks_unpaid_idx"
  ON "lawyer_tasks" ("lawyer_id", "approved_at")
  WHERE "status" = 'APPROVED' AND "payout_id" IS NULL;

-- One open task per order and work type (a second one would mean paying twice for the same work).
CREATE UNIQUE INDEX "lawyer_tasks_one_open_per_type_idx"
  ON "lawyer_tasks" ("order_id", "work_type")
  WHERE "status" IN ('NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED');

-- A returned task (REJECTED) is open work for the lawyer too: widen the panel's partial index.
DROP INDEX "lawyer_tasks_open_idx";
CREATE INDEX "lawyer_tasks_open_idx"
  ON "lawyer_tasks" ("lawyer_id", "due_at")
  WHERE "status" IN ('NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED');
