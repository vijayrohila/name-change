-- Only the current file of each checklist item is kept from now on. Files replaced before this
-- change are dated for deletion: the nightly retention run removes them from S3 and the table.
UPDATE "documents" AS d
SET "status" = 'SUPERSEDED', "delete_after" = now()
WHERE EXISTS (
  SELECT 1 FROM "documents" AS n
  WHERE n."order_id" = d."order_id" AND n."doc_type_key" = d."doc_type_key" AND n."revision" > d."revision"
);
