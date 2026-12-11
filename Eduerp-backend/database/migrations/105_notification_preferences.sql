-- Backward-compatible migration for per-user notification preferences
CREATE TABLE IF NOT EXISTS notification_preferences (
  identity_id VARCHAR(64) NOT NULL PRIMARY KEY,
  email_notifications TINYINT(1) NOT NULL DEFAULT 1,
  in_app_notifications TINYINT(1) NOT NULL DEFAULT 1,
  notice_alerts TINYINT(1) NOT NULL DEFAULT 1,
  academic_alerts TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
