-- Migration 113: Add supplementary/backlog linking columns to examinations
ALTER TABLE examinations
  ADD COLUMN parent_examination_id BIGINT UNSIGNED NULL,
  ADD COLUMN linked_schedules JSON NULL,
  ADD CONSTRAINT fk_exam_parent FOREIGN KEY (parent_examination_id) REFERENCES examinations(id);
