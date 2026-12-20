-- Internal Assessments: the date an assessment (component) is held.
-- NOT APPLIED. Needs explicit approval before running on any database.
--
-- Why: assessment_components (migration 114) has a name, type, marks and weightage but no date, so Faculty cannot schedule an
--      assessment or see a calendar of them. Until this runs, the page works without dates (the API answers 409 if a date is sent).
--
-- Preflight (run on the target database):
--   SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
--     AND table_name = 'assessment_components' AND column_name = 'scheduled_date';   -- must be 0
--   SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'assessment_components'; -- must be 1
--
-- Dependencies: assessment_components only. The column is NULLable, so no existing component, mark or submission changes,
--   and the Admin Internal Assessments module keeps working unchanged. There is no foreign key.
-- Step 1 is a plain ALTER TABLE and is NOT safe to run twice. Back up first: mysqldump --single-transaction eduerp_db assessment_components.
--
-- Rollback (loses only the dates):
--   ALTER TABLE assessment_components DROP KEY ix_ac_scheduled_date, DROP COLUMN scheduled_date;

ALTER TABLE assessment_components
  ADD COLUMN scheduled_date DATE NULL AFTER sequence,
  ADD KEY ix_ac_scheduled_date (scheduled_date);
