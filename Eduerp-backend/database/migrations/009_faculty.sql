CREATE TABLE IF NOT EXISTS faculty (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  identity_id BIGINT UNSIGNED NOT NULL UNIQUE,
  faculty_code VARCHAR(50) NOT NULL UNIQUE,
  department_id BIGINT UNSIGNED NOT NULL,
  designation VARCHAR(100) NOT NULL,
  qualification VARCHAR(150) NOT NULL,
  joining_date DATE NOT NULL,
  employment_status ENUM('active', 'on_leave', 'resigned', 'inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX ix_faculty_department (department_id),
  INDEX ix_faculty_status (employment_status),
  CONSTRAINT fk_faculty_identity FOREIGN KEY (identity_id) REFERENCES institutional_identities(id),
  CONSTRAINT fk_faculty_department FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB;

ALTER TABLE departments
  ADD CONSTRAINT fk_departments_hod FOREIGN KEY (hod_faculty_id) REFERENCES faculty(id) ON DELETE SET NULL;
