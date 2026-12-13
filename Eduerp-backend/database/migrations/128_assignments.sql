-- Assignments (admin side): assignments, student submissions with evaluation, and an audit trail.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS). It does not change or read any existing table.

CREATE TABLE IF NOT EXISTS assignments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  description VARCHAR(2000) NULL,
  subject_id BIGINT UNSIGNED NOT NULL,
  course_id BIGINT UNSIGNED NULL,
  semester_number SMALLINT UNSIGNED NULL,
  academic_year_id BIGINT UNSIGNED NULL,
  faculty_id BIGINT UNSIGNED NULL,
  due_at DATETIME NOT NULL,
  publish_at DATETIME NULL,
  max_marks DECIMAL(6,2) NOT NULL DEFAULT 100,
  -- Active, Scheduled and Overdue are not stored: they are derived from status, publish_at and due_at.
  status ENUM('draft','published','closed') NOT NULL DEFAULT 'draft',
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_asg_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT,
  CONSTRAINT fk_asg_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL,
  CONSTRAINT fk_asg_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE SET NULL,
  CONSTRAINT fk_asg_faculty FOREIGN KEY (faculty_id) REFERENCES faculty(id) ON DELETE SET NULL,
  CONSTRAINT fk_asg_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_asg_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_asg_marks CHECK (max_marks > 0 AND max_marks <= 1000),
  INDEX idx_asg_status_due (status, due_at),
  INDEX idx_asg_subject (subject_id),
  INDEX idx_asg_course_sem (course_id, semester_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS assignment_submissions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  assignment_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  submitted_at DATETIME NOT NULL,
  remarks VARCHAR(500) NULL,
  status ENUM('submitted','reviewed') NOT NULL DEFAULT 'submitted',
  marks DECIMAL(6,2) NULL,
  feedback VARCHAR(1000) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  recorded_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_asub_assignment FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_asub_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_asub_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_asub_recorded_by FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE KEY uq_asub_assignment_student (assignment_id, student_id),
  INDEX idx_asub_status (status, submitted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS assignment_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  assignment_id BIGINT UNSIGNED NULL,
  assignment_code VARCHAR(20) NOT NULL,
  assignment_title VARCHAR(200) NOT NULL,
  action VARCHAR(30) NOT NULL,
  detail VARCHAR(300) NULL,
  actor_id BIGINT UNSIGNED NULL,
  actor_name VARCHAR(150) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_aev_assignment FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE SET NULL,
  INDEX idx_aev_created (created_at),
  INDEX idx_aev_assignment (assignment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
