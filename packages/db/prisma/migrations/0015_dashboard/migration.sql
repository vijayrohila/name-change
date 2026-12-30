-- Dashboard: "lawyer work waiting for a check" counts SUBMITTED tasks without scanning the table.
CREATE INDEX "lawyer_tasks_status_submitted_at_idx" ON "lawyer_tasks"("status", "submitted_at");
