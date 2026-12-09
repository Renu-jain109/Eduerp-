-- Apply after 095_curriculum_management.sql, with separate live approval.
CREATE TABLE academic_progression_policies (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  course_id BIGINT UNSIGNED NOT NULL,
  version_number INT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  status ENUM('draft','published','archived') NOT NULL DEFAULT 'draft',
  qualifying_exam_type ENUM('mid_semester','end_semester','practical') NOT NULL,
  result_resolution ENUM('latest','highest_percentage') NOT NULL,
  supplementary_mode ENUM('ignore','allow_passing') NOT NULL,
  max_promotion_backlogs SMALLINT UNSIGNED NOT NULL,
  max_graduation_backlogs SMALLINT UNSIGNED NOT NULL,
  rollover_after_semesters JSON NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  published_by BIGINT UNSIGNED NULL,
  published_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  active_course_id BIGINT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN status = 'published' THEN course_id ELSE NULL END) STORED,
  UNIQUE KEY uq_progression_policy_version (course_id, version_number),
  UNIQUE KEY uq_progression_active_policy (active_course_id),
  FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE student_enrollment_periods (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  curriculum_id BIGINT UNSIGNED NOT NULL,
  course_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  semester_id BIGINT UNSIGNED NOT NULL,
  section_id BIGINT UNSIGNED NULL,
  batch_id BIGINT UNSIGNED NULL,
  opened_by BIGINT UNSIGNED NOT NULL,
  opened_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at DATETIME NULL,
  open_student_id BIGINT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN closed_at IS NULL THEN student_id ELSE NULL END) STORED,
  UNIQUE KEY uq_student_open_enrollment (open_student_id),
  UNIQUE KEY uq_student_enrollment_ref (student_id, id),
  UNIQUE KEY uq_enrollment_curriculum_ref (id, curriculum_id),
  KEY ix_student_enrollment_context (student_id, academic_year_id, semester_id),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  FOREIGN KEY (curriculum_id) REFERENCES curriculum_versions(id) ON DELETE RESTRICT,
  FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT,
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  FOREIGN KEY (semester_id) REFERENCES semesters(id) ON DELETE RESTRICT,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE RESTRICT,
  FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE RESTRICT,
  FOREIGN KEY (opened_by) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK (batch_id IS NULL OR section_id IS NOT NULL),
  CHECK (closed_at IS NULL OR closed_at >= opened_at)
) ENGINE=InnoDB;

CREATE TABLE student_elective_selections (
  enrollment_id BIGINT UNSIGNED NOT NULL,
  curriculum_id BIGINT UNSIGNED NOT NULL,
  mapping_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (enrollment_id, mapping_id),
  KEY ix_elective_curriculum (curriculum_id, mapping_id),
  FOREIGN KEY (enrollment_id, curriculum_id) REFERENCES student_enrollment_periods(id, curriculum_id) ON DELETE RESTRICT,
  FOREIGN KEY (curriculum_id, mapping_id) REFERENCES curriculum_version_subjects(curriculum_id, mapping_id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE student_progression_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  source_period_id BIGINT UNSIGNED NULL,
  target_period_id BIGINT UNSIGNED NULL,
  policy_id BIGINT UNSIGNED NULL,
  operation_key CHAR(36) NOT NULL,
  action ENUM('bind','reassign','promote','graduate','select_electives') NOT NULL,
  evidence JSON NOT NULL,
  performed_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_source_id BIGINT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN action IN ('reassign','promote','graduate') THEN source_period_id ELSE NULL END) STORED,
  graduated_student_id BIGINT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN action = 'graduate' THEN student_id ELSE NULL END) STORED,
  UNIQUE KEY uq_progression_source (closed_source_id),
  UNIQUE KEY uq_progression_graduation (graduated_student_id),
  UNIQUE KEY uq_progression_operation_student (operation_key, student_id),
  KEY ix_progression_student_history (student_id, created_at, id),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id, source_period_id) REFERENCES student_enrollment_periods(student_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id, target_period_id) REFERENCES student_enrollment_periods(student_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (policy_id) REFERENCES academic_progression_policies(id) ON DELETE RESTRICT,
  FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK (action NOT IN ('promote','graduate') OR (source_period_id IS NOT NULL AND policy_id IS NOT NULL)),
  CHECK (action <> 'graduate' OR target_period_id IS NULL)
) ENGINE=InnoDB;
