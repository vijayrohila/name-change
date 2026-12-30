-- Papers handed over in person have no tracking number.
ALTER TABLE "order_couriers" ALTER COLUMN "tracking_no" DROP NOT NULL;
ALTER TABLE "order_couriers" ADD CONSTRAINT "order_couriers_tracking_chk" CHECK ("carrier" = 'HAND' OR "tracking_no" IS NOT NULL);
