-- Faculty My Subjects & Syllabus: topics, lesson plans and lecture history.   NOT APPLIED. Needs explicit approval before running on a database.
--
-- Step 1 is a plain ALTER TABLE and is NOT safe to run twice. Check first:
--   SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
--     AND table_name = 'syllabus_units' AND column_name = 'master_unit_no';   -- must be 0
--
-- Reuses: syllabus_units, course_outcomes, subject_allocations, attendance_sessions, users.
-- Adds:   syllabus_topics, lesson_plans, lecture_logs (all scoped to one subject_allocation = one faculty).

-- 1. Mark units copied from the approved (published) curriculum syllabus. NULL = unit added by the faculty member.
--    Units with master_unit_no set are read-only copies of the master syllabus: title/hours cannot change or be deleted.
ALTER TABLE syllabus_units ADD COLUMN master_unit_no SMALLINT UNSIGNED NULL AFTER allocation_id,
  ADD UNIQUE KEY uq_su_master (allocation_id, master_unit_no);

-- 2. Topics inside a unit, with their own completion state.
CREATE TABLE IF NOT EXISTS syllabus_topics (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id       BIGINT UNSIGNED NOT NULL,
  title         VARCHAR(300) NOT NULL,
  sort_order    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_completed  TINYINT(1) NOT NULL DEFAULT 0,
  completed_at  DATETIME NULL,
  completed_by  BIGINT UNSIGNED NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_st_unit (unit_id),
  CONSTRAINT fk_st_unit FOREIGN KEY (unit_id) REFERENCES syllabus_units(id) ON DELETE CASCADE,
  CONSTRAINT fk_st_completed_by FOREIGN KEY (completed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Lesson plans (planned lectures).
CREATE TABLE IF NOT EXISTS lesson_plans (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  allocation_id  BIGINT UNSIGNED NOT NULL,
  unit_id        BIGINT UNSIGNED NULL,
  topic_id       BIGINT UNSIGNED NULL,
  title          VARCHAR(300) NOT NULL,
  objectives     TEXT NULL,
  planned_date   DATE NOT NULL,
  planned_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  status         ENUM('planned','taught','cancelled') NOT NULL DEFAULT 'planned',
  created_by     BIGINT UNSIGNED NOT NULL,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_lp_allocation_date (allocation_id, planned_date),
  CONSTRAINT fk_lp_allocation FOREIGN KEY (allocation_id) REFERENCES subject_allocations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_lp_unit FOREIGN KEY (unit_id) REFERENCES syllabus_units(id) ON DELETE SET NULL,
  CONSTRAINT fk_lp_topic FOREIGN KEY (topic_id) REFERENCES syllabus_topics(id) ON DELETE SET NULL,
  CONSTRAINT fk_lp_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Lecture history (delivered lectures).
CREATE TABLE IF NOT EXISTS lecture_logs (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  allocation_id   BIGINT UNSIGNED NOT NULL,
  lesson_plan_id  BIGINT UNSIGNED NULL,
  unit_id         BIGINT UNSIGNED NULL,
  topic_id        BIGINT UNSIGNED NULL,
  lecture_date    DATE NOT NULL,
  duration_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  summary         TEXT NULL,
  created_by      BIGINT UNSIGNED NOT NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_ll_allocation_date (allocation_id, lecture_date),
  CONSTRAINT fk_ll_allocation FOREIGN KEY (allocation_id) REFERENCES subject_allocations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ll_plan FOREIGN KEY (lesson_plan_id) REFERENCES lesson_plans(id) ON DELETE SET NULL,
  CONSTRAINT fk_ll_unit FOREIGN KEY (unit_id) REFERENCES syllabus_units(id) ON DELETE SET NULL,
  CONSTRAINT fk_ll_topic FOREIGN KEY (topic_id) REFERENCES syllabus_topics(id) ON DELETE SET NULL,
  CONSTRAINT fk_ll_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
