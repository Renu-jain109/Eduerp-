CREATE TABLE attendance_corrections (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  previous_status ENUM('present','absent','late','excused') NULL,
  new_status ENUM('present','absent','late','excused') NOT NULL,
  reason VARCHAR(500) NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_attendance_corrections_session (session_id, id),
  CONSTRAINT fk_correction_session FOREIGN KEY (session_id) REFERENCES attendance_sessions(id),
  CONSTRAINT fk_correction_student FOREIGN KEY (student_id) REFERENCES students(id),
  CONSTRAINT fk_correction_user FOREIGN KEY (changed_by) REFERENCES users(id)
) ENGINE=InnoDB;
