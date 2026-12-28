-- The GST rate in force when an order was placed (its invoices print this, not today's rate)
ALTER TABLE "orders" ADD COLUMN "gst_bps" INTEGER NOT NULL DEFAULT 1800;
UPDATE "orders" o SET "gst_bps" = s."gst_bps" FROM "services" s WHERE s."id" = o."service_id";
ALTER TABLE "orders" ADD CONSTRAINT "orders_gst_bps_chk" CHECK ("gst_bps" BETWEEN 0 AND 4000);

-- Webhook re-deliveries are also recognised by the (signed) payload, not only the event id header
CREATE INDEX "webhook_events_provider_payload_hash_idx" ON "webhook_events"("provider", "payload_hash");

-- The daily check looks for refunds still pending after 2 days
CREATE INDEX "refunds_status_created_at_idx" ON "refunds"("status", "created_at");
