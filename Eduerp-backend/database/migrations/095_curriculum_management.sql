-- Apply only after approval. Requires the current academic catalog and users tables.
CREATE TABLE curriculum_versions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  course_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  version_number INT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  required_credits DECIMAL(8,1) NOT NULL,
  program_semester_count SMALLINT UNSIGNED NULL,
  status ENUM('draft','published','archived') NOT NULL DEFAULT 'draft',
  prior_version_id BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  published_by BIGINT UNSIGNED NULL,
  published_at DATETIME NULL,
  archived_at DATETIME NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_curriculum_version (course_id, academic_year_id, version_number),
  KEY ix_curriculum_status (status, course_id, academic_year_id),
  FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT,
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  FOREIGN KEY (prior_version_id) REFERENCES curriculum_versions(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK (required_credits > 0),
  CHECK (published_at IS NULL OR (program_semester_count IS NOT NULL AND program_semester_count > 0))
) ENGINE=InnoDB;

CREATE TABLE curriculum_elective_groups (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  curriculum_id BIGINT UNSIGNED NOT NULL,
  semester_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(30) NOT NULL,
  title VARCHAR(100) NOT NULL,
  min_choices SMALLINT UNSIGNED NOT NULL,
  max_choices SMALLINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_curriculum_group_code (curriculum_id, code),
  UNIQUE KEY uq_curriculum_group_ref (curriculum_id, id),
  FOREIGN KEY (curriculum_id) REFERENCES curriculum_versions(id) ON DELETE RESTRICT,
  FOREIGN KEY (semester_id) REFERENCES semesters(id) ON DELETE RESTRICT,
  CHECK (min_choices <= max_choices AND max_choices > 0)
) ENGINE=InnoDB;

-- The canonical mapping remains course_subjects. These rows are version membership and frozen
-- attributes, never alternate course/subject/semester identifiers for a catalog mapping.
CREATE TABLE curriculum_version_subjects (
  curriculum_id BIGINT UNSIGNED NOT NULL,
  mapping_id BIGINT UNSIGNED NOT NULL,
  elective_group_id BIGINT UNSIGNED NULL,
  classification ENUM('core','elective') NOT NULL,
  credits DECIMAL(6,1) NOT NULL,
  subject_type ENUM('theory','practical','theory_practical') NOT NULL,
  subject_code VARCHAR(30) NOT NULL,
  subject_name VARCHAR(150) NOT NULL,
  semester_name VARCHAR(50) NOT NULL,
  semester_number SMALLINT UNSIGNED NULL,
  syllabus JSON NOT NULL,
  PRIMARY KEY (curriculum_id, mapping_id),
  KEY ix_version_subject_mapping (mapping_id),
  FOREIGN KEY (curriculum_id) REFERENCES curriculum_versions(id) ON DELETE RESTRICT,
  FOREIGN KEY (mapping_id) REFERENCES course_subjects(id) ON DELETE RESTRICT,
  FOREIGN KEY (curriculum_id, elective_group_id)
    REFERENCES curriculum_elective_groups(curriculum_id, id) ON DELETE RESTRICT,
  CHECK (credits >= 0),
  CHECK ((classification = 'core' AND elective_group_id IS NULL)
    OR (classification = 'elective' AND elective_group_id IS NOT NULL))
) ENGINE=InnoDB;

CREATE TABLE curriculum_prerequisites (
  curriculum_id BIGINT UNSIGNED NOT NULL,
  mapping_id BIGINT UNSIGNED NOT NULL,
  prerequisite_mapping_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (curriculum_id, mapping_id, prerequisite_mapping_id),
  KEY ix_curriculum_prerequisite (curriculum_id, prerequisite_mapping_id),
  FOREIGN KEY (curriculum_id, mapping_id)
    REFERENCES curriculum_version_subjects(curriculum_id, mapping_id) ON DELETE RESTRICT,
  FOREIGN KEY (curriculum_id, prerequisite_mapping_id)
    REFERENCES curriculum_version_subjects(curriculum_id, mapping_id) ON DELETE RESTRICT,
  CHECK (mapping_id <> prerequisite_mapping_id)
) ENGINE=InnoDB;
