-- Courier tracking: papers from and to the customer, entered by hand.
CREATE TYPE "courier_direction" AS ENUM ('FROM_CUSTOMER', 'TO_CUSTOMER');
CREATE TABLE "order_couriers" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "direction" "courier_direction" NOT NULL,
    "carrier" TEXT NOT NULL,
    "carrier_name" TEXT,
    "tracking_no" TEXT NOT NULL,
    "sent_on" DATE NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_by_role" "role" NOT NULL,
    "received_at" TIMESTAMPTZ(6),
    "received_by_role" "role",
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "order_couriers_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "order_couriers_order_id_idx" ON "order_couriers"("order_id");
-- one parcel on its way per direction
CREATE UNIQUE INDEX "order_couriers_one_open_idx" ON "order_couriers"("order_id", "direction") WHERE "received_at" IS NULL;
ALTER TABLE "order_couriers" ADD CONSTRAINT "order_couriers_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
