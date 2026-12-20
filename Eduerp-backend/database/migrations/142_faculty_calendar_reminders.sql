-- Faculty Academic Calendar: private personal reminders.   NOT APPLIED. Needs explicit approval before running.
-- Safe to run more than once (IF NOT EXISTS). Reads and changes no existing table.
-- Every institutional event, class, exam, assignment, lesson plan and mentoring entry shown in the Faculty Calendar
-- comes from its existing source table; only the faculty member's own reminders are stored here.

CREATE TABLE IF NOT EXISTS faculty_calendar_reminders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  description VARCHAR(500) NULL,
  remind_date DATE NOT NULL,
  remind_time TIME NULL,
  is_completed TINYINT(1) NOT NULL DEFAULT 0,
  completed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fcr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX ix_fcr_user_date (user_id, remind_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
