CREATE TABLE assessment_component_submissions (
  component_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  status ENUM('draft', 'submitted', 'rejected', 'approved') NOT NULL DEFAULT 'draft',
  submitted_by BIGINT UNSIGNED NULL,
  submitted_at DATETIME NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  FOREIGN KEY (component_id) REFERENCES assessment_components(id),
  FOREIGN KEY (submitted_by) REFERENCES users(id),
  FOREIGN KEY (reviewed_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE assessment_submission_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  component_id BIGINT UNSIGNED NOT NULL,
  action ENUM('submitted', 'rejected', 'approved') NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_assessment_submission_history (component_id, id),
  FOREIGN KEY (component_id) REFERENCES assessment_components(id),
  FOREIGN KEY (actor_id) REFERENCES users(id)
) ENGINE=InnoDB;
