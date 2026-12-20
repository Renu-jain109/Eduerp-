-- Roles & Permissions, part 2.   NOT APPLIED. Needs explicit approval before running on the live database.
--
-- Run it when the system is quiet (it takes a few seconds). It is NOT safe to run twice: step 1 is a plain ALTER TABLE.
-- Before running, check with:
--   SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
--     AND table_name = 'access_role_permissions' AND column_name IN ('can_approve','can_publish','can_export');   -- must be 0
--
-- What it does
--  1. Adds three action flags: can_approve, can_publish, can_export.
--  2. Copies the CURRENT grants into them (approve = edit, publish = edit, export = view). That is exactly what the
--     middleware already derives today, so no role gains or loses anything.
--  3. Adds ten permission groups for modules that were unmapped: finance, assignments, study materials, mentoring,
--     academic requests, messages and admission reports.
--  4. Gives the Administrator role full access to those new groups, so the administrator is not locked out of them.
--     This is the ONLY permission assignment it creates. Faculty, Student and Parent get nothing, so their behaviour is unchanged.
--
-- Until this runs, the application treats the new groups as "not in the catalogue" and keeps the old role-only rules for
-- those modules, so deploying the code first is safe.
--
-- Rollback (loses only the three flags and the new groups):
--   DELETE FROM access_role_permissions WHERE group_id IN (SELECT id FROM access_permission_groups WHERE code IN (<the ten codes below>));
--   DELETE FROM access_permission_groups WHERE code IN (<the ten codes below>);
--   ALTER TABLE access_role_permissions DROP COLUMN can_approve, DROP COLUMN can_publish, DROP COLUMN can_export;

ALTER TABLE access_role_permissions
  ADD COLUMN can_approve BOOLEAN NOT NULL DEFAULT FALSE AFTER can_delete,
  ADD COLUMN can_publish BOOLEAN NOT NULL DEFAULT FALSE AFTER can_approve,
  ADD COLUMN can_export BOOLEAN NOT NULL DEFAULT FALSE AFTER can_publish;

UPDATE access_role_permissions SET can_approve = can_edit, can_publish = can_edit, can_export = can_view;

INSERT IGNORE INTO access_permission_groups (code, name, category, sort_order) VALUES
  ('assignments', 'Assignments', 'Academic Operations', 212),
  ('study_materials', 'Study Materials', 'Academic Operations', 214),
  ('mentoring', 'Mentoring', 'Student Services', 216),
  ('academic_requests', 'Academic Requests', 'Student Services', 218),
  ('messages', 'Messages', 'Communication', 225),
  ('fee_structure', 'Fee Structure', 'Fees & Finance', 270),
  ('fee_collection', 'Fee Collection', 'Fees & Finance', 280),
  ('payment_history', 'Payment History & Receipts', 'Fees & Finance', 290),
  ('fee_reports', 'Fee Reports', 'Analytics & Reports', 300),
  ('admission_reports', 'Admission Reports', 'Analytics & Reports', 310);

INSERT IGNORE INTO access_role_permissions
  (role_id, group_id, can_view, can_create, can_edit, can_delete, can_approve, can_publish, can_export)
SELECT r.id, g.id, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE
FROM access_roles r
JOIN roles ro ON ro.id = r.auth_role_id AND ro.name = 'admin'
JOIN access_permission_groups g ON g.code IN ('assignments','study_materials','mentoring','academic_requests','messages',
  'fee_structure','fee_collection','payment_history','fee_reports','admission_reports');
