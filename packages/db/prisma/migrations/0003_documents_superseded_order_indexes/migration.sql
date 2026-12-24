-- AlterEnum
ALTER TYPE "document_status" ADD VALUE 'SUPERSEDED';

-- CreateIndex
CREATE INDEX "orders_created_at_id_idx" ON "orders"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "orders_state_created_at_id_idx" ON "orders"("state", "created_at" DESC, "id" DESC);
