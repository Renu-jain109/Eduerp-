CREATE TABLE semester_results (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  semester_id BIGINT UNSIGNED NOT NULL,
  grading_scale_id BIGINT UNSIGNED NOT NULL,
  sgpa DECIMAL(4,2) NULL,
  total_credits_registered DECIMAL(6,2) NOT NULL DEFAULT 0,
  total_credits_earned DECIMAL(6,2) NOT NULL DEFAULT 0,
  status ENUM('draft','under_review','approved','published','locked') NOT NULL DEFAULT 'draft',
  generated_at DATETIME NULL,
  approved_by BIGINT UNSIGNED NULL,
  approved_at DATETIME NULL,
  published_at DATETIME NULL,
  locked_at DATETIME NULL,
  UNIQUE (student_id, academic_year_id, semester_id),
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  FOREIGN KEY (semester_id) REFERENCES semesters(id),
  FOREIGN KEY (grading_scale_id) REFERENCES grading_scales(id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
);

CREATE TABLE subject_grades (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  semester_result_id BIGINT UNSIGNED NOT NULL,
  course_subject_id BIGINT UNSIGNED NOT NULL,
  exam_marks DECIMAL(6,2) NULL,
  internal_marks DECIMAL(6,2) NULL,
  total_marks DECIMAL(6,2) NULL,
  max_total_marks DECIMAL(6,2) NULL,
  percentage DECIMAL(5,2) NULL,
  grade_letter VARCHAR(5) NULL,
  grade_points DECIMAL(4,2) NULL,
  credits DECIMAL(4,2) NULL,
  credits_earned DECIMAL(4,2) NULL,
  result_status ENUM('pass','fail','absent','incomplete','supplementary') NOT NULL DEFAULT 'incomplete',
  UNIQUE (semester_result_id, course_subject_id),
  FOREIGN KEY (semester_result_id) REFERENCES semester_results(id),
  FOREIGN KEY (course_subject_id) REFERENCES course_subjects(id)
);

CREATE TABLE cgpa_records (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  cgpa DECIMAL(4,2) NULL,
  total_credits_earned DECIMAL(6,2) NOT NULL DEFAULT 0,
  total_credits_registered DECIMAL(6,2) NOT NULL DEFAULT 0,
  calculated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (student_id, academic_year_id),
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (academic_year_id) REFERENCES academic_years(id)
);
