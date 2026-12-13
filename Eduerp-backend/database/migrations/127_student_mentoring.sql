-- Student Mentoring: mentoring cases, session records, action plans and an activity log.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS). It does not change or read any existing table.
-- Depends on: students, faculty, academic_years, users (all already exist).

CREATE TABLE IF NOT EXISTS mentoring_cases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  mentor_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  category ENUM('academic','attendance','personal','career','financial','other') NOT NULL DEFAULT 'academic',
  title VARCHAR(150) NOT NULL,
  description VARCHAR(1000) NULL,
  -- "Follow-up due" is not stored: it is an active case whose next_follow_up date has arrived.
  status ENUM('active','resolved','closed') NOT NULL DEFAULT 'active',
  opened_on DATE NOT NULL,
  next_follow_up DATE NULL,
  resolved_on DATE NULL,
  resolution_note VARCHAR(500) NULL,
  -- A student may have only one open case at a time. Resolved and closed rows set this to NULL, so history is kept.
  open_student_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'active', student_id, NULL)) STORED,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_mc_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mc_mentor FOREIGN KEY (mentor_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mc_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mc_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_mc_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_mc_resolved CHECK (resolved_on IS NULL OR resolved_on >= opened_on),
  UNIQUE KEY uq_mc_open_student (open_student_id),
  INDEX ix_mc_mentor_status (mentor_id, status),
  INDEX ix_mc_year_status (academic_year_id, status),
  INDEX ix_mc_status_followup (status, next_follow_up),
  INDEX ix_mc_student (student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mentoring_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  case_id BIGINT UNSIGNED NOT NULL,
  session_date DATE NOT NULL,
  session_time TIME NULL,
  mode ENUM('in_person','online','phone') NOT NULL DEFAULT 'in_person',
  duration_minutes SMALLINT UNSIGNED NULL,
  summary VARCHAR(1000) NULL,
  status ENUM('scheduled','completed','cancelled') NOT NULL DEFAULT 'completed',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ms_case FOREIGN KEY (case_id) REFERENCES mentoring_cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ms_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_ms_duration CHECK (duration_minutes IS NULL OR (duration_minutes > 0 AND duration_minutes <= 600)),
  INDEX ix_ms_case_date (case_id, session_date),
  INDEX ix_ms_date_status (session_date, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mentoring_action_plans (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  case_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(200) NOT NULL,
  details VARCHAR(500) NULL,
  due_date DATE NULL,
  status ENUM('open','done','cancelled') NOT NULL DEFAULT 'open',
  completed_at DATETIME NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_map_case FOREIGN KEY (case_id) REFERENCES mentoring_cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_map_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_map_case_status (case_id, status),
  INDEX ix_map_status_due (status, due_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mentoring_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  case_id BIGINT UNSIGNED NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  action ENUM('case_opened','case_updated','resolved','reopened','closed','session_logged','session_updated','plan_added','plan_updated') NOT NULL,
  description VARCHAR(255) NOT NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(150) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_me_case FOREIGN KEY (case_id) REFERENCES mentoring_cases(id) ON DELETE SET NULL,
  CONSTRAINT fk_me_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_me_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_me_created (created_at),
  INDEX ix_me_case (case_id),
  INDEX ix_me_student (student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
