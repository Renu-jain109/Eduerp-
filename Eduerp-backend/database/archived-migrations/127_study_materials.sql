-- Study Materials: library of notes, slides, question banks and syllabi, with an approval queue,
-- stored files and an access log for analytics.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS). It does not change or read any existing table.

CREATE TABLE IF NOT EXISTS study_materials (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  description VARCHAR(1000) NULL,
  material_type ENUM('notes','presentation','question_bank','syllabus','assignment','reference','other') NOT NULL DEFAULT 'notes',
  subject_id BIGINT UNSIGNED NOT NULL,
  course_id BIGINT UNSIGNED NULL,
  semester_number SMALLINT UNSIGNED NULL,
  academic_year_id BIGINT UNSIGNED NULL,
  status ENUM('pending','published','rejected','archived') NOT NULL DEFAULT 'pending',
  review_note VARCHAR(500) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  published_at DATETIME NULL,
  uploaded_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_sm_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT,
  CONSTRAINT fk_sm_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL,
  CONSTRAINT fk_sm_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE SET NULL,
  CONSTRAINT fk_sm_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_sm_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_sm_status_created (status, created_at),
  INDEX idx_sm_subject (subject_id),
  INDEX idx_sm_course_sem (course_id, semester_number),
  INDEX idx_sm_uploaded_by (uploaded_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS study_material_files (
  material_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  sha256 CHAR(64) NOT NULL,
  contents LONGBLOB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_smf_material FOREIGN KEY (material_id) REFERENCES study_materials(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS study_material_access (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  material_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  action ENUM('view','download') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sma_material FOREIGN KEY (material_id) REFERENCES study_materials(id) ON DELETE CASCADE,
  CONSTRAINT fk_sma_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_sma_material (material_id, created_at),
  INDEX idx_sma_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
