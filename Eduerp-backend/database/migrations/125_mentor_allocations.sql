-- Mentor Allocation: faculty mentors assigned to students, with a full change history.
-- Safe to run more than once. Run it with a MySQL user that has CREATE rights.

CREATE TABLE IF NOT EXISTS mentor_allocations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  faculty_id BIGINT UNSIGNED NOT NULL,
  status ENUM('pending','active','ended') NOT NULL DEFAULT 'active',
  allocated_on DATE NOT NULL,
  ended_on DATE NULL,
  notes VARCHAR(500) NULL,
  -- A student may have only one open (pending or active) mentor. Ended rows set this to NULL, so history is kept.
  open_student_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'ended', NULL, student_id)) STORED,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_mentor_alloc_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mentor_alloc_faculty FOREIGN KEY (faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mentor_alloc_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_mentor_alloc_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_mentor_alloc_dates CHECK (ended_on IS NULL OR ended_on >= allocated_on),
  UNIQUE KEY uq_mentor_alloc_open_student (open_student_id),
  INDEX ix_mentor_alloc_faculty_status (faculty_id, status),
  INDEX ix_mentor_alloc_status_date (status, allocated_on),
  INDEX ix_mentor_alloc_student (student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mentor_allocation_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  allocation_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  faculty_id BIGINT UNSIGNED NOT NULL,
  previous_faculty_id BIGINT UNSIGNED NULL,
  action ENUM('allocated','reassigned','activated','ended') NOT NULL,
  note VARCHAR(500) NULL,
  performed_by BIGINT UNSIGNED NULL,
  performer_name VARCHAR(200) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mentor_event_alloc FOREIGN KEY (allocation_id) REFERENCES mentor_allocations(id) ON DELETE CASCADE,
  CONSTRAINT fk_mentor_event_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mentor_event_faculty FOREIGN KEY (faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mentor_event_prev_faculty FOREIGN KEY (previous_faculty_id) REFERENCES faculty(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mentor_event_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX ix_mentor_event_alloc (allocation_id),
  INDEX ix_mentor_event_created (created_at),
  INDEX ix_mentor_event_student (student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
