-- Lesson Planning details: teaching method, activities, teaching notes, timetable session link and linked study materials.
-- NOT APPLIED. Needs explicit approval before running on any database.
--
-- Why: migration 140 created lesson_plans with title, objectives, date, minutes and status only. The Lesson Planning page also
--      needs method, activities, notes, the timetable session a plan is for, and links to existing Study Materials.
--      Until this runs, the page works without those fields and the API answers 409 if they are sent.
--
-- Preflight (every result must match, run on the target database):
--   SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'lesson_plans'
--     AND column_name IN ('teaching_method','activities','teaching_notes','timetable_entry_id');        -- must be 0
--   SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'lesson_plan_materials'; -- must be 0
--   SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('lesson_plans','timetable_entries','study_materials'); -- must be 3
--
-- Dependencies: lesson_plans (140), timetable_entries (082), study_materials (133). No existing row is changed: the new columns are NULLable.
-- Step 1 is a plain ALTER TABLE and is NOT safe to run twice. Back up first: mysqldump --single-transaction eduerp_db lesson_plans.
--
-- Rollback (only if no plan has used the new fields, otherwise export them first):
--   DROP TABLE lesson_plan_materials;
--   ALTER TABLE lesson_plans DROP FOREIGN KEY fk_lp_timetable, DROP KEY ix_lp_timetable,
--     DROP COLUMN timetable_entry_id, DROP COLUMN teaching_notes, DROP COLUMN activities, DROP COLUMN teaching_method;

ALTER TABLE lesson_plans
  ADD COLUMN teaching_method VARCHAR(30) NULL AFTER objectives,
  ADD COLUMN activities TEXT NULL AFTER teaching_method,
  ADD COLUMN teaching_notes TEXT NULL AFTER activities,
  ADD COLUMN timetable_entry_id BIGINT UNSIGNED NULL AFTER teaching_notes,
  ADD KEY ix_lp_timetable (timetable_entry_id),
  ADD CONSTRAINT fk_lp_timetable FOREIGN KEY (timetable_entry_id) REFERENCES timetable_entries(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS lesson_plan_materials (
  plan_id     BIGINT UNSIGNED NOT NULL,
  material_id BIGINT UNSIGNED NOT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (plan_id, material_id),
  KEY ix_lpm_material (material_id),
  CONSTRAINT fk_lpm_plan FOREIGN KEY (plan_id) REFERENCES lesson_plans(id) ON DELETE CASCADE,
  CONSTRAINT fk_lpm_material FOREIGN KEY (material_id) REFERENCES study_materials(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
