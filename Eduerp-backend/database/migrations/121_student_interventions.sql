-- NOT APPLIED. Requires approval before running against the shared database.
-- Backward compatible: creates two new tables only. No existing table is altered.
CREATE TABLE student_interventions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  category ENUM('low_attendance','academic_performance','subject_difficulty','repeated_backlogs','improvement_monitoring','general_support') NOT NULL,
  context VARCHAR(200) NULL,
  remark TEXT NOT NULL,
  recommended_action TEXT NULL,
  assigned_to BIGINT UNSIGNED NULL,
  status ENUM('open','in_progress','follow_up_due','resolved','closed') NOT NULL DEFAULT 'open',
  follow_up_date DATE NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  updated_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_intervention_student (student_id),
  KEY ix_intervention_status (status, follow_up_date),
  KEY ix_intervention_assigned (assigned_to),
  CONSTRAINT fk_intervention_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_intervention_assignee FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_intervention_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_intervention_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE student_intervention_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  intervention_id BIGINT UNSIGNED NOT NULL,
  action ENUM('created','updated','status_changed') NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NULL,
  note TEXT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_history_intervention (intervention_id),
  CONSTRAINT fk_history_intervention FOREIGN KEY (intervention_id) REFERENCES student_interventions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_history_user FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
