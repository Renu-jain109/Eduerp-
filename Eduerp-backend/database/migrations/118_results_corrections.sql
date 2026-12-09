CREATE TABLE result_corrections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  subject_grade_id BIGINT UNSIGNED NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  field_changed VARCHAR(50) NOT NULL,
  old_value VARCHAR(100) NULL,
  new_value VARCHAR(100) NULL,
  reason VARCHAR(500) NOT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (subject_grade_id) REFERENCES subject_grades(id),
  FOREIGN KEY (changed_by) REFERENCES users(id)
);
