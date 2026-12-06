-- Existing batches keep NULL metadata. The Add Batch form requires code and division for new submissions.
ALTER TABLE batches
  ADD COLUMN batch_code VARCHAR(40) NULL,
  ADD COLUMN division_type ENUM('theory', 'practical_lab', 'tutorial') NULL,
  ADD COLUMN coordinator_faculty_id BIGINT UNSIGNED NULL,
  ADD COLUMN max_capacity INT UNSIGNED NULL,
  ADD CONSTRAINT uq_batches_batch_code UNIQUE (batch_code),
  ADD CONSTRAINT fk_batches_coordinator FOREIGN KEY (coordinator_faculty_id)
    REFERENCES faculty (id) ON DELETE SET NULL;
