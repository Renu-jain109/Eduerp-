-- Migration 086: Syllabus Units, Course Outcomes, and Study Materials
-- For the Faculty Portal My Subjects module.
-- References: subject_allocations, course_subjects, faculty

-- ─────────────────────────────────────────────
-- 1. Course Outcomes  (CO1-CO4 etc per course_subject)
--    Not hardcoded – admin-defined per mapping.
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS course_outcomes (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  course_subject_id BIGINT UNSIGNED NOT NULL,
  code          VARCHAR(20) NOT NULL COMMENT 'e.g. CO1, CO2',
  description   TEXT NOT NULL,
  status        ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_co_course_subject_code (course_subject_id, code),
  CONSTRAINT fk_co_course_subject FOREIGN KEY (course_subject_id)
    REFERENCES course_subjects(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─────────────────────────────────────────────
-- 2. Syllabus Units  (per allocation — faculty-specific progress)
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS syllabus_units (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  allocation_id    BIGINT UNSIGNED NOT NULL COMMENT 'subject_allocations.id',
  course_outcome_id BIGINT UNSIGNED NULL COMMENT 'optional outcome tag',
  title            VARCHAR(300) NOT NULL,
  lecture_hours    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  sort_order       SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_completed     TINYINT(1) NOT NULL DEFAULT 0,
  completed_at     DATETIME NULL,
  completed_by     BIGINT UNSIGNED NULL COMMENT 'users.id',
  created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_su_allocation (allocation_id),
  KEY ix_su_outcome    (course_outcome_id),
  CONSTRAINT fk_su_allocation     FOREIGN KEY (allocation_id)     REFERENCES subject_allocations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_su_course_outcome FOREIGN KEY (course_outcome_id) REFERENCES course_outcomes(id)     ON DELETE SET NULL,
  CONSTRAINT fk_su_completed_by   FOREIGN KEY (completed_by)      REFERENCES users(id)               ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─────────────────────────────────────────────
-- 3. Study Materials  (per allocation, optionally linked to a unit)
--    Stores filename/reference only – no binary blobs in DB.
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS study_materials (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  allocation_id BIGINT UNSIGNED NOT NULL,
  unit_id       BIGINT UNSIGNED NULL COMMENT 'link to syllabus_units.id or NULL for subject-level material',
  filename      VARCHAR(255) NOT NULL COMMENT 'original filename displayed to students',
  material_type ENUM('course_note','lecture_note','reference','assignment') NOT NULL DEFAULT 'course_note',
  uploaded_by   BIGINT UNSIGNED NOT NULL COMMENT 'users.id',
  status        ENUM('active','removed') NOT NULL DEFAULT 'active',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_sm_allocation (allocation_id),
  KEY ix_sm_unit       (unit_id),
  CONSTRAINT fk_sm_allocation  FOREIGN KEY (allocation_id) REFERENCES subject_allocations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_sm_unit        FOREIGN KEY (unit_id)       REFERENCES syllabus_units(id)       ON DELETE SET NULL,
  CONSTRAINT fk_sm_uploaded_by FOREIGN KEY (uploaded_by)   REFERENCES users(id)               ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
