-- Migration 111: Create examination_marks_corrections audit table
CREATE TABLE examination_marks_corrections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  marks_id BIGINT UNSIGNED NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  old_marks DECIMAL(6,2),
  new_marks DECIMAL(6,2),
  old_attendance_status ENUM('present','absent'),
  new_attendance_status ENUM('present','absent'),
  reason VARCHAR(500) NOT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (marks_id) REFERENCES examination_marks(id),
  FOREIGN KEY (changed_by) REFERENCES users(id)
);
