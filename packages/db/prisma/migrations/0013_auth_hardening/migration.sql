-- The system-wide hourly ceiling on login codes counts recent challenges
CREATE INDEX "otp_challenges_created_at_idx" ON "otp_challenges"("created_at");
