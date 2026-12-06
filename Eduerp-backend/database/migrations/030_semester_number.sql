-- Proposed migration: execute only after explicit schema-change approval and backup.
-- Existing rows retain NULL until their semester numbers are verified and populated.
ALTER TABLE semesters
  ADD COLUMN semester_number SMALLINT UNSIGNED NULL AFTER name;
