-- Apply only with approval, after 097_student_admission_personal_details.sql.
ALTER TABLE students ADD COLUMN guardian_email VARCHAR(254) NULL;
