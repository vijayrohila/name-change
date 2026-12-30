-- Finished papers for the customer, uploaded by the case's lawyer. They replace the single
-- "result" file of a lawyer task, which only the team could open.
CREATE TABLE "order_files" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "s3_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" BYTEA NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "delete_after" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_files_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_files_s3_key_key" ON "order_files"("s3_key");
CREATE INDEX "order_files_order_id_idx" ON "order_files"("order_id");
CREATE INDEX "order_files_delete_after_idx" ON "order_files"("delete_after");
ALTER TABLE "order_files" ADD CONSTRAINT "order_files_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Files of the old kind (none exist outside development) keep their row until the next clean-up.
INSERT INTO "order_files" ("id", "order_id", "kind", "s3_key", "mime_type", "size_bytes", "sha256", "uploaded_by_id", "delete_after")
SELECT gen_random_uuid(), "order_id", 'OTHER', "result_s3_key", "result_mime_type", COALESCE("result_size_bytes", 0), COALESCE("result_sha256", '\x'::bytea), "lawyer_id", now()
FROM "lawyer_tasks" WHERE "result_s3_key" IS NOT NULL AND "result_mime_type" IS NOT NULL;

ALTER TABLE "lawyer_tasks" DROP COLUMN "result_s3_key", DROP COLUMN "result_mime_type", DROP COLUMN "result_sha256", DROP COLUMN "result_size_bytes";
