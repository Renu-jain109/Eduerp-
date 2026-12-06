-- Non-destructive: adds optional contacts and an HOD reference; existing rows remain unchanged.
ALTER TABLE departments
  ADD COLUMN hod_faculty_id BIGINT UNSIGNED NULL,
  ADD COLUMN department_email VARCHAR(254) NULL,
  ADD COLUMN department_phone VARCHAR(30) NULL,
  ADD CONSTRAINT fk_departments_hod_faculty FOREIGN KEY (hod_faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT;
