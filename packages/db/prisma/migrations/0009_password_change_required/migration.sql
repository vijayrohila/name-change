-- A lawyer added by the admin gets a password the admin chose: they must set their own first.
ALTER TABLE "users" ADD COLUMN "password_change_required" BOOLEAN NOT NULL DEFAULT false;

-- Existing lawyers who never changed the password the admin gave them
UPDATE "users" u SET "password_change_required" = true
WHERE u."role" = 'LAWYER'
  AND NOT EXISTS (SELECT 1 FROM "audit_logs" a WHERE a."action" = 'PASSWORD_CHANGED' AND a."actor_id" = u."id");
