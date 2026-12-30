-- Admin transactions page: payments and refunds newest first, by keyset (created_at, id).
CREATE INDEX "payments_created_at_id_idx" ON "payments"("created_at", "id");
CREATE INDEX "refunds_created_at_id_idx" ON "refunds"("created_at", "id");
