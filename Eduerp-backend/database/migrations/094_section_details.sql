-- Existing sections retain NULL metadata until edited.
ALTER TABLE sections
  ADD COLUMN section_code VARCHAR(40) NULL,
  ADD COLUMN coordinator_faculty_id BIGINT UNSIGNED NULL,
  ADD COLUMN max_capacity INT UNSIGNED NULL,
  ADD CONSTRAINT uq_sections_section_code UNIQUE (section_code),
  ADD CONSTRAINT fk_sections_coordinator FOREIGN KEY (coordinator_faculty_id)
    REFERENCES faculty (id) ON DELETE SET NULL;
