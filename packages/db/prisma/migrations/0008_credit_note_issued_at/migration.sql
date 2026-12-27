-- GSTR-1 export reads credit notes by issue date (range scan)
CREATE INDEX "credit_notes_issued_at_idx" ON "credit_notes"("issued_at");
