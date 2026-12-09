CREATE TABLE timetable_periods (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  academic_year_id BIGINT UNSIGNED NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_break BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT fk_timetable_period_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
  CONSTRAINT chk_timetable_period_weekday CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT chk_timetable_period_time CHECK (end_time > start_time),
  UNIQUE KEY uq_timetable_period_start (academic_year_id, weekday, start_time)
) ENGINE=InnoDB;
