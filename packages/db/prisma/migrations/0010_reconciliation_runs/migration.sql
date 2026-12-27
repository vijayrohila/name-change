-- Daily check of our payments against Razorpay (one row per India day)
CREATE TABLE "reconciliation_runs" (
    "id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "checked" INTEGER NOT NULL DEFAULT 0,
    "repaired" INTEGER NOT NULL DEFAULT 0,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reconciliation_runs_status_chk" CHECK ("status" IN ('RUNNING', 'OK', 'ISSUES', 'FAILED')),
    CONSTRAINT "reconciliation_runs_trigger_chk" CHECK ("trigger" IN ('SCHEDULE', 'ADMIN')),
    CONSTRAINT "reconciliation_runs_counts_chk" CHECK ("checked" >= 0 AND "repaired" >= 0)
);
CREATE UNIQUE INDEX "reconciliation_runs_day_key" ON "reconciliation_runs"("day");
