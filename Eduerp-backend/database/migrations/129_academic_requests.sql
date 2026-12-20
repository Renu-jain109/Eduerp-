-- Academic Requests (admin side): request types, student requests and a full event trail.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS / INSERT IGNORE). It does not change or read any existing table.

CREATE TABLE IF NOT EXISTS academic_request_types (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(300) NULL,
  icon VARCHAR(40) NOT NULL DEFAULT 'description',
  default_priority ENUM('low','normal','high') NOT NULL DEFAULT 'normal',
  sla_days TINYINT UNSIGNED NULL,
  status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_academic_request_type_name (name),
  CONSTRAINT fk_ar_type_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ar_type_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_ar_type_sla CHECK (sla_days IS NULL OR sla_days BETWEEN 1 AND 90)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academic_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  type_id BIGINT UNSIGNED NOT NULL,
  subject VARCHAR(150) NOT NULL,
  description VARCHAR(2000) NULL,
  priority ENUM('low','normal','high') NOT NULL DEFAULT 'normal',
  status ENUM('pending','under_review','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by BIGINT UNSIGNED NULL,
  decided_at TIMESTAMP NULL,
  decision_note VARCHAR(500) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ar_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ar_type FOREIGN KEY (type_id) REFERENCES academic_request_types(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ar_decided_by FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ar_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_ar_status_submitted (status, submitted_at),
  INDEX ix_ar_student (student_id, type_id, status),
  INDEX ix_ar_type (type_id),
  INDEX ix_ar_priority_status (priority, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academic_request_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id BIGINT UNSIGNED NOT NULL,
  action ENUM('submitted','under_review','approved','rejected','cancelled') NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NOT NULL,
  note VARCHAR(500) NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(200) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ar_event_request FOREIGN KEY (request_id) REFERENCES academic_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_ar_event_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_ar_event_request (request_id),
  INDEX ix_ar_event_created (created_at),
  INDEX ix_ar_event_action (action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Starting request types. These are settings, not sample records. Edit, add or switch them off in the Request Types tab.
INSERT IGNORE INTO academic_request_types (name, description, icon, default_priority, sla_days) VALUES
  ('Bonafide Certificate', 'Certificate confirming the student is enrolled.', 'description', 'normal', 3),
  ('Leave Request', 'Leave of absence from classes.', 'event_busy', 'normal', 2),
  ('Section Change', 'Move to a different section.', 'swap_horiz', 'normal', 5),
  ('Exam Recheck', 'Recheck of an examination answer sheet.', 'fact_check', 'high', 7),
  ('Other Institutional Service', 'Any other service the institution provides.', 'assignment', 'normal', 7);
