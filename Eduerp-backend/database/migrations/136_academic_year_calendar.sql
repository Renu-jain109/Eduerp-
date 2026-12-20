-- 136: Academic year terms and working-day policy.
-- Supersedes the proposal in 090_academic_year_calendar_proposed.sql. Do NOT run 090 and 136 together; run 136 only.
--
-- Why two tables and not three:
--   * academic_year_milestones      institution-wide odd/even term windows. semesters are per course and cannot hold this.
--   * academic_year_calendars       one optional row per year: description and the weekly off days (the working-day policy).
--   * academic_year_calendar_days   NOT created. Classifying every date of every year would duplicate holidays that already
--                                   live in academic_calendar_events. Working days are computed from the weekly off days
--                                   and the published holiday events instead, so there is one source of truth.
--
-- Safe to run more than once. It only creates tables: no existing row is read, changed or deleted.
-- Approval and a fresh backup are required before running it on the main database.

CREATE TABLE IF NOT EXISTS academic_year_calendars (
  academic_year_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  description VARCHAR(500) NULL,
  -- An empty set is valid (a seven-day working week). No row at all means "not configured yet", so nothing is assumed.
  weekly_off SET('mon','tue','wed','thu','fri','sat','sun') NOT NULL DEFAULT '',
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ay_calendar_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ay_calendar_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academic_year_milestones (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  term ENUM('odd','even') NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ay_milestone_term (academic_year_id, term),
  KEY ix_ay_milestone_dates (academic_year_id, start_date, end_date),
  CONSTRAINT fk_ay_milestone_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ay_milestone_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_ay_milestone_dates CHECK (end_date > start_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- Overlap between the odd and even term of one year, and "term inside the year", cannot be a CHECK across rows or tables.
-- The API enforces both inside a transaction that locks the academic year row.
