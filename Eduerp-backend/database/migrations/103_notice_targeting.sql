-- Apply after 071 and 001. Existing notices continue to reach their configured audience.
ALTER TABLE notices ADD COLUMN expires_at DATETIME NULL;

CREATE TABLE notice_targets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  notice_id BIGINT UNSIGNED NOT NULL,
  department_id BIGINT UNSIGNED NULL,
  course_id BIGINT UNSIGNED NULL,
  identity_id BIGINT UNSIGNED NULL,
  CHECK ((department_id IS NOT NULL) + (course_id IS NOT NULL) + (identity_id IS NOT NULL) = 1),
  UNIQUE KEY uq_notice_department (notice_id, department_id),
  UNIQUE KEY uq_notice_course (notice_id, course_id),
  UNIQUE KEY uq_notice_identity (notice_id, identity_id),
  FOREIGN KEY (notice_id) REFERENCES notices(id) ON DELETE CASCADE,
  FOREIGN KEY (department_id) REFERENCES departments(id),
  FOREIGN KEY (course_id) REFERENCES courses(id),
  FOREIGN KEY (identity_id) REFERENCES institutional_identities(id)
) ENGINE=InnoDB;

CREATE TABLE notice_reads (
  notice_id BIGINT UNSIGNED NOT NULL,
  identity_id BIGINT UNSIGNED NOT NULL,
  read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notice_id, identity_id),
  FOREIGN KEY (notice_id) REFERENCES notices(id) ON DELETE CASCADE,
  FOREIGN KEY (identity_id) REFERENCES institutional_identities(id)
) ENGINE=InnoDB;
