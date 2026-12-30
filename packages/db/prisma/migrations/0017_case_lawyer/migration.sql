-- One lawyer handles a whole order: a lawyer_tasks row of this kind. The unique index
-- lawyer_tasks_one_open_per_type_idx (order_id, work_type) already allows one open row per order.
ALTER TYPE "lawyer_work_type" ADD VALUE 'CASE' BEFORE 'DRAFT';
