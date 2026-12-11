-- System Settings: grouped institution settings, institution logo and backup run history.
-- Safe to run more than once.
CREATE TABLE IF NOT EXISTS system_settings (
  setting_group VARCHAR(40) NOT NULL PRIMARY KEY,
  setting_value JSON NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_system_settings_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_system_settings_group CHECK (setting_group IN ('institution','security','notifications','academic','email','integrations','backup'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_institution_logo (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  mime_type VARCHAR(30) NOT NULL,
  image MEDIUMBLOB NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_system_logo_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_system_logo_single CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_backup_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  status ENUM('running','completed','failed') NOT NULL DEFAULT 'running',
  trigger_type ENUM('manual','scheduled') NOT NULL DEFAULT 'manual',
  file_name VARCHAR(120) NULL,
  size_bytes BIGINT UNSIGNED NULL,
  error_message VARCHAR(400) NULL,
  triggered_by BIGINT UNSIGNED NULL,
  started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TIMESTAMP NULL,
  CONSTRAINT fk_system_backup_user FOREIGN KEY (triggered_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_system_backup_status (status, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
