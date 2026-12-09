-- Migration 112: Create examination_eligibility table
CREATE TABLE examination_eligibility (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  examination_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  schedule_id BIGINT UNSIGNED NOT NULL,
  eligible TINYINT(1) NOT NULL DEFAULT 1,
  reason VARCHAR(255) NULL,
  overridden_by BIGINT UNSIGNED NULL,
  overridden_at DATETIME NULL,
  UNIQUE (examination_id, student_id, schedule_id),
  FOREIGN KEY (examination_id) REFERENCES examinations(id),
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (schedule_id) REFERENCES examination_schedules(id),
  FOREIGN KEY (overridden_by) REFERENCES users(id)
);
