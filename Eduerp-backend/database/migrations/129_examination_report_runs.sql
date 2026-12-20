-- Examination Reports: a log of every report that was generated or exported.
-- NOT executed automatically. Run it only after approval, with a MySQL user that has CREATE rights.
-- Safe to run more than once (IF NOT EXISTS). It does not change or read any existing table.
-- The reports themselves are worked out from existing exam tables (examinations, examination_schedules,
-- examination_results, examination_marks); only this log is new.
-- Depends on: academic_years, examinations, users (all already exist).

CREATE TABLE IF NOT EXISTS examination_report_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  report_type ENUM('overview','subject','program','performers') NOT NULL,
  format ENUM('csv','pdf') NOT NULL,
  academic_year_id BIGINT UNSIGNED NULL,
  examination_id BIGINT UNSIGNED NULL,
  filters JSON NULL,
  label VARCHAR(255) NOT NULL,
  row_count INT UNSIGNED NOT NULL DEFAULT 0,
  generated_by BIGINT UNSIGNED NULL,
  generated_by_name VARCHAR(150) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_err_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE SET NULL,
  CONSTRAINT fk_err_exam FOREIGN KEY (examination_id) REFERENCES examinations(id) ON DELETE SET NULL,
  CONSTRAINT fk_err_user FOREIGN KEY (generated_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_err_year_created (academic_year_id, created_at),
  INDEX ix_err_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
