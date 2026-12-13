-- Apply only with approval. Adds scholarship awards per admission application so Admission Reports can
-- show real scholarship figures. Existing tables and rows are unchanged. Not applied to any database yet.
CREATE TABLE admission_scholarships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  application_id BIGINT UNSIGNED NOT NULL,
  scheme_name VARCHAR(120) NOT NULL,
  amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  status ENUM('awarded','revoked') NOT NULL DEFAULT 'awarded',
  awarded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  awarded_by BIGINT UNSIGNED NULL,
  remarks VARCHAR(500) NULL,
  UNIQUE KEY uq_admission_scholarship_application (application_id),
  KEY idx_admission_scholarship_status (status, scheme_name),
  CONSTRAINT fk_admission_scholarship_application FOREIGN KEY (application_id) REFERENCES student_admission_requests(id),
  CONSTRAINT fk_admission_scholarship_user FOREIGN KEY (awarded_by) REFERENCES users(id),
  CONSTRAINT chk_admission_scholarship_amount CHECK (amount >= 0)
) ENGINE=InnoDB;
