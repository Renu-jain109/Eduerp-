-- Migration 110: Add marks entry lifecycle columns to examination_marks
ALTER TABLE examination_marks
  ADD COLUMN entered_by BIGINT UNSIGNED NULL,
  ADD COLUMN entered_at DATETIME NULL,
  ADD COLUMN approved_by BIGINT UNSIGNED NULL,
  ADD COLUMN approved_at DATETIME NULL,
  ADD COLUMN locked_at DATETIME NULL,
  ADD COLUMN is_absent TINYINT(1) NOT NULL DEFAULT 0,
  ADD CONSTRAINT fk_em_entered_by FOREIGN KEY (entered_by) REFERENCES faculty(id),
  ADD CONSTRAINT fk_em_approved_by FOREIGN KEY (approved_by) REFERENCES users(id);
