-- SUPERSEDED by 136_academic_year_calendar.sql (two tables, working days computed from holiday events). Do not run this file.
-- Approval required before execution. No existing records are modified or inferred.
-- Session milestones are institution-wide and deliberately separate from course semesters.
CREATE TABLE academic_year_calendars (
  academic_year_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  description TEXT NULL,
  working_days_complete BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ay_calendar_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
CREATE TABLE academic_year_milestones (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  term ENUM('odd','even') NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  UNIQUE KEY uq_ay_milestone_term (academic_year_id, term),
  CONSTRAINT fk_ay_milestone_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT ck_ay_milestone_dates CHECK (end_date >= start_date)
) ENGINE=InnoDB;
-- Explicit institutional day classifications avoid assuming weekends or holidays.
-- Mark working_days_complete only after every date in the year has been classified.
CREATE TABLE academic_year_calendar_days (
  academic_year_id BIGINT UNSIGNED NOT NULL,
  calendar_date DATE NOT NULL,
  is_working BOOLEAN NOT NULL,
  description VARCHAR(255) NULL,
  PRIMARY KEY (academic_year_id, calendar_date),
  CONSTRAINT fk_ay_day_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
