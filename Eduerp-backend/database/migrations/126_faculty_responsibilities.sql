-- Faculty Responsibilities: assignments of academic, administrative and institutional duties to faculty,
-- their duty schedules, and a full change history.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS). It does not change or read any existing table.

CREATE TABLE IF NOT EXISTS faculty_responsibilities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  faculty_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  responsibility_type ENUM('academic','administrative','institutional') NOT NULL,
  department_id BIGINT UNSIGNED NOT NULL,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  hours_per_week DECIMAL(4,1) NULL,
  description VARCHAR(1000) NULL,
  -- "Overdue" is not stored: it is an active responsibility whose end_date has passed.
  status ENUM('active','completed','cancelled') NOT NULL DEFAULT 'active',
  completed_at DATETIME NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fr_faculty FOREIGN KEY (faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fr_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fr_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fr_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fr_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_fr_dates CHECK (end_date >= start_date),
  CONSTRAINT ck_fr_hours CHECK (hours_per_week IS NULL OR (hours_per_week >= 0 AND hours_per_week <= 80)),
  INDEX ix_fr_faculty_status (faculty_id, status),
  INDEX ix_fr_year_department (academic_year_id, department_id),
  INDEX ix_fr_status_end (status, end_date),
  INDEX ix_fr_type (responsibility_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faculty_duty_schedules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  responsibility_id BIGINT UNSIGNED NOT NULL,
  faculty_id BIGINT UNSIGNED NOT NULL,
  duty_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  location VARCHAR(150) NULL,
  notes VARCHAR(500) NULL,
  status ENUM('scheduled','completed','cancelled') NOT NULL DEFAULT 'scheduled',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fds_responsibility FOREIGN KEY (responsibility_id) REFERENCES faculty_responsibilities(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fds_faculty FOREIGN KEY (faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fds_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_fds_times CHECK (end_time > start_time),
  INDEX ix_fds_faculty_date (faculty_id, duty_date),
  INDEX ix_fds_responsibility (responsibility_id),
  INDEX ix_fds_date_status (duty_date, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faculty_responsibility_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  responsibility_id BIGINT UNSIGNED NULL,
  faculty_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  action ENUM('assigned','updated','completed','reopened','cancelled','duty_scheduled','duty_updated') NOT NULL,
  description VARCHAR(255) NOT NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(150) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_fre_responsibility FOREIGN KEY (responsibility_id) REFERENCES faculty_responsibilities(id) ON DELETE SET NULL,
  CONSTRAINT fk_fre_faculty FOREIGN KEY (faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fre_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_fre_created (created_at),
  INDEX ix_fre_faculty (faculty_id),
  INDEX ix_fre_responsibility (responsibility_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
