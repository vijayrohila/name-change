-- Whether a case's outside costs are inside the lawyer's fee or paid separately, as agreed when it was given.
ALTER TABLE "lawyer_tasks" ADD COLUMN "costs" TEXT;
ALTER TABLE "lawyer_tasks" ADD CONSTRAINT "lawyer_tasks_costs_chk" CHECK ("costs" IN ('INCLUDED', 'SEPARATE'));
