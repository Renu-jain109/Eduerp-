-- Apply only with approval. Existing students and audit records are unchanged.
CREATE TABLE student_admission_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  application_number VARCHAR(40) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(254) NULL,
  mobile VARCHAR(32) NULL,
  course_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  placement JSON NOT NULL,
  status ENUM('pending_review','under_verification','documents_verified','approved','rejected') NOT NULL DEFAULT 'pending_review',
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  rejection_reason VARCHAR(500) NULL,
  student_id BIGINT UNSIGNED NULL UNIQUE,
  KEY idx_admission_request_status_date (status, submitted_at, id),
  KEY idx_admission_request_scope (academic_year_id, course_id),
  FOREIGN KEY (course_id) REFERENCES courses(id),
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  FOREIGN KEY (reviewed_by) REFERENCES users(id),
  FOREIGN KEY (student_id) REFERENCES students(id)
) ENGINE=InnoDB;

CREATE TABLE student_import_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  operation_id CHAR(36) CHARACTER SET ascii NOT NULL,
  request_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  imported_by BIGINT UNSIGNED NOT NULL,
  total_rows SMALLINT UNSIGNED NOT NULL,
  imported_rows SMALLINT UNSIGNED NOT NULL,
  failed_rows SMALLINT UNSIGNED NOT NULL,
  row_results JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_student_import_operation (imported_by, operation_id),
  KEY idx_student_import_date (created_at, id),
  FOREIGN KEY (imported_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE student_report_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  report_type ENUM('program_enrollment','academic_year_comparison') NOT NULL,
  generated_by BIGINT UNSIGNED NOT NULL,
  filters JSON NOT NULL,
  report_rows JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_student_report_date (created_at, id),
  FOREIGN KEY (generated_by) REFERENCES users(id)
) ENGINE=InnoDB;
