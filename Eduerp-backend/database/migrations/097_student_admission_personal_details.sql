-- Apply only after approval. Nullable columns preserve existing student records.
ALTER TABLE students
  ADD COLUMN date_of_birth DATE NULL,
  ADD COLUMN gender VARCHAR(32) NULL,
  ADD COLUMN guardian_name VARCHAR(150) NULL,
  ADD COLUMN guardian_relationship VARCHAR(64) NULL,
  ADD COLUMN guardian_mobile VARCHAR(32) NULL,
  ADD COLUMN emergency_contact_name VARCHAR(150) NULL,
  ADD COLUMN emergency_contact_mobile VARCHAR(32) NULL,
  ADD COLUMN current_address VARCHAR(500) NULL,
  ADD COLUMN permanent_address VARCHAR(500) NULL;
