CREATE TABLE assessment_marks_corrections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  marks_id BIGINT UNSIGNED NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  old_marks DECIMAL(6,2) NULL,
  new_marks DECIMAL(6,2) NULL,
  old_status ENUM('absent','exempted','present') NULL,
  new_status ENUM('absent','exempted','present') NULL,
  reason VARCHAR(500) NOT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (marks_id) REFERENCES assessment_marks(id),
  FOREIGN KEY (changed_by) REFERENCES users(id)
);
